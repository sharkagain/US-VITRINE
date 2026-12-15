// Runs the actual importer and photo queue against Saby, in an isolated Store.
import { existsSync } from 'node:fs';
import { Store } from '../server/database';
import { SabyClient } from '../server/saby/client';
import { SabyService } from '../server/saby/service';
import {
  cataloguePrice,
  defaultConfig,
  digest,
  SabyError,
  type SourceItem,
} from '../server/saby/contracts';
import { NO_SIZE } from '../shared/types';
const store = new Store('/verification/data');
const service = new SabyService(
  store,
  new SabyClient('/etc/vitrina/saby.json'),
);
let run = '';
let code = 2;
const deadline = Date.now() + 3600000;
try {
  const resumed = process.env.VITRINA_VERIFY_RESUME === '1';
  if (resumed) {
    const config = service.config();
    if (
      config.companyId !== 259 ||
      config.warehouseId !== 291 ||
      config.enabled ||
      config.autoPublish ||
      config.autoAI ||
      config.paused
    )
      throw new SabyError('verification_resume_configuration');
    const active = store.db
      .prepare(
        "SELECT m.id FROM saby_meta m JOIN saby_runs r ON r.id=m.id WHERE m.intent='full' AND r.scope='saby-data' AND r.status IN ('running','paused') ORDER BY m.created DESC",
      )
      .all() as { id: string }[];
    if (active.length !== 1)
      throw new SabyError('verification_resume_run_required');
    run = active[0].id;
    service.retryRun(run);
  } else {
    service.saveConfig({
      ...defaultConfig(),
      companyId: 259,
      warehouseId: 291,
      imageAuth: 'sbis-token',
      importZeroStockDrafts: true,
      autoPublish: false,
      autoAI: false,
      enabled: false,
    });
    run = service.begin('full', true);
  }
  const previouslyCompletedPages = (
    store.db
      .prepare(
        'SELECT COUNT(*) n FROM saby_page_receipts p JOIN saby_jobs j ON j.id=p.job_id WHERE j.run_id=?',
      )
      .get(run) as { n: number }
  ).n;
  let progressAt = 0;
  while (Date.now() < deadline) {
    await service.tick();
    const runs = store.db.prepare('SELECT status FROM saby_runs').all() as {
      status: string;
    }[];
    if (runs.some((r) => r.status === 'paused')) break;
    if (
      runs.length &&
      runs.every((r) => r.status === 'completed' || r.status === 'cancelled')
    )
      break;
    if (Date.now() > progressAt) {
      console.error('Import verification running; isolated data only.');
      progressAt = Date.now() + 60000;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const main = service.status().runs.find((r) => r.id === run);
  const items = (
    store.db
      .prepare('SELECT data,external_id FROM saby_stage WHERE run_id=?')
      .all(run) as { data: string; external_id: string }[]
  ).map((row) => ({
    item: JSON.parse(row.data) as SourceItem,
    quantity: store.setting(
      `saby_balance_${run}_${(JSON.parse(row.data) as SourceItem).id}`,
    ),
  }));
  const positive = items.filter(
    (row) =>
      row.quantity !== '' &&
      row.quantity !== 'unknown' &&
      Number(row.quantity) > 0,
  );
  const zero = items.filter((row) => row.quantity === '0');
  const unknown = items.filter(
    (row) => row.quantity === '' || row.quantity === 'unknown',
  );
  let checked: unknown = null;
  for (const row of [...positive, ...zero]) {
    const group = store.db
      .prepare(
        'SELECT g.product_id FROM saby_groups g JOIN saby_items i ON i.group_key=g.key WHERE i.external_id=?',
      )
      .get(row.item.externalId!) as { product_id: string | null } | undefined;
    const product = group?.product_id ? store.get(group.product_id) : undefined;
    if (!product || !product.images.length || !row.item.images?.length)
      continue;
    const size =
      row.item.attributes && !Array.isArray(row.item.attributes)
        ? row.item.attributes['Размер']
        : undefined;
    const color =
      row.item.attributes && !Array.isArray(row.item.attributes)
        ? row.item.attributes['Цвет']
        : undefined;
    const quantity = Number(row.quantity);
    const sizesMatch =
      typeof size !== 'string' || !size.trim()
        ? !product.hasSizes
        : size.includes(',')
          ? product.sizeNote?.includes(size.trim()) === true &&
            product.stock[NO_SIZE] === quantity
          : product.stock[size.trim()] === quantity;
    const originals = (
      store.db.prepare('SELECT original FROM saby_media').all() as {
        original: string;
      }[]
    ).every((media) =>
      existsSync(store.directory + '/' + media.original.replace(/^\//, '')),
    );
    const passed =
      product.price === cataloguePrice(row.item.cost, 'rubles') &&
      Object.values(product.stock).reduce((a, b) => a + b, 0) === quantity &&
      sizesMatch &&
      (typeof color !== 'string' || product.color === color.trim()) &&
      originals &&
      product.images.every((image) =>
        existsSync(store.directory + '/' + image.replace(/^\//, '')),
      ) &&
      !product.published;
    if (passed) {
      checked = {
        sourceRef: digest(row.item.externalId).slice(0, 16),
        nomenclatureId: row.item.id,
        sku: product.sku,
        price: product.price,
        quantity,
        positive: quantity > 0,
        sizesMatch,
        colorMatches: true,
        originalsSaved: true,
        photos: product.images.length,
        unpublished: true,
      };
      break;
    }
  }
  const failures = service
    .status()
    .runs.flatMap((r) =>
      r.progress
        .filter((p) => p.status === 'failed')
        .map((p) => ({ intent: r.intent, count: p.count })),
    );
  const complete =
    main?.status === 'completed' &&
    service.status().runs.every((r) => r.status === 'completed');
  const positiveChecked =
    checked !== null && (checked as { positive: boolean }).positive;
  const passed =
    complete &&
    items.length > 0 &&
    failures.length === 0 &&
    (positive.length > 0 ? positiveChecked : checked !== null);
  code = passed ? 0 : 2;
  console.log(
    JSON.stringify({
      version: 1,
      revision: process.env.VITRINA_VERIFY_REVISION,
      resumed,
      previouslyCompletedPages,
      passed,
      companyId: 259,
      warehouseId: 291,
      complete,
      pages: (
        store.db
          .prepare(
            'SELECT COUNT(*) n FROM saby_page_receipts p JOIN saby_jobs j ON j.id=p.job_id WHERE j.run_id=?',
          )
          .get(run) as { n: number }
      ).n,
      products: items.length,
      balancesChecked: items.filter((row) => row.quantity !== '').length,
      stockBatches: (
        store.db
          .prepare(
            "SELECT COUNT(*) n FROM saby_jobs WHERE run_id=? AND kind='stock' AND status='done'",
          )
          .get(run) as { n: number }
      ).n,
      positive: positive.length,
      zero: zero.length,
      unknown: unknown.length,
      noPositiveConfirmed: positive.length === 0,
      message: !complete
        ? 'Обход или очередь фото не завершены; вывод о складе делать нельзя.'
        : positive.length === 0
          ? 'Полный доступный обход: подтверждённых положительных остатков нет. Неизвестные остатки не означают пустой склад. Созданы только проверяемые неопубликованные карточки с подтверждённым нулём.'
          : 'Проверка реального импорта; положительный товар должен пройти проверку цены, размеров и фото.',
      imported: store.list().length,
      unpublished: store.list().filter((p) => !p.published).length,
      photos: service.status().photos,
      checked,
      failures,
      itemIssues: store.db
        .prepare(
          'SELECT issue,COUNT(*) count FROM saby_groups WHERE issue IS NOT NULL GROUP BY issue',
        )
        .all(),
      issues: service.status().runs.map((r) => ({
        intent: r.intent,
        status: r.status,
        error: r.error,
        context: r.failure,
      })),
      dataDirectory: '/verification/data',
      productionChanged: false,
    }),
  );
} catch (error) {
  console.log(
    JSON.stringify({
      version: 1,
      passed: false,
      companyId: 259,
      warehouseId: 291,
      error:
        error instanceof SabyError ? error.code : 'verification_local_error',
      productionChanged: false,
    }),
  );
} finally {
  await service.stop();
  store.close();
}
process.exitCode = code;
