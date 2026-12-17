import { importedFields } from '../catalogue-prep';
import { readStoreSettings } from '../store';
import { checkedMask } from '../cutout';
import { reviewName, unknownCategory } from '../../shared/merchandise';
import { randomUUID, createHash } from 'node:crypto';
import {
  readFile,
  writeFile,
  rename,
  unlink,
  mkdir,
  statfs,
  access,
} from 'node:fs/promises';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import type { Store } from '../database';
import { optimizeImage } from '../images';
import sharp from 'sharp';
import { productInput } from '../schema';
import { NO_SIZE, type Product } from '../../shared/types';
import { SabyQueue, type Job, type FailureCode } from './queue';
import { SabyClient } from './client';
import {
  catalogueRecord,
  cataloguePrice,
  configSchema,
  defaultConfig,
  diagnostic,
  digest,
  hasMore,
  imageUrl,
  PAGE_SIZE,
  rows,
  responseContext,
  rule,
  SabyError,
  type Endpoint,
  type SabyConfig,
  type SourceItem,
} from './contracts';

type GroupRow = {
  key: string;
  product_id: string | null;
  hidden: number;
  local_images: number;
  local_presentation: number;
  archived: number;
  issue: string | null;
};
type ItemRow = {
  external_id: string;
  group_key: string;
  data: string;
  quantity: number | null;
  seen_run: string;
};
type MediaRow = {
  key: string;
  url: string;
  original: string;
  optimized: string;
  etag: string | null;
  modified: string | null;
  ai_path: string | null;
};
type RunMeta = {
  id: string;
  intent: string;
  config: string;
  phase: string;
  created: number;
  error: string | null;
};
export interface MLAdapter {
  readonly id: string;
  // Publication policy is not a representation of third-party license clearance.
  readonly publicationAllowed: boolean;
  readonly qualityWarnings?: string[];
  process(source: Buffer): Promise<Buffer>;
}
export class InternalU2net implements MLAdapter {
  readonly id = 'u2netp-internal';
  readonly publicationAllowed = true;
  qualityWarnings: string[] = [];
  constructor(
    private url: string | undefined,
    private enabled: () => boolean,
  ) {}
  async process(source: Buffer) {
    if (!this.url || !this.enabled()) throw new SabyError('ml_unavailable');
    let response: Response;
    try {
      response = await fetch(`${this.url}/process/transparent`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/webp' },
        body: new Uint8Array(source),
        signal: AbortSignal.timeout(45000),
      });
    } catch {
      throw new SabyError('ml_unavailable');
    }
    this.qualityWarnings = (response.headers.get('X-Mask-Warnings') ?? '')
      .split(',')
      .filter((v) => /^[a-z_]{1,60}$/.test(v))
      .slice(0, 8);
    if (!response.ok || !response.body) throw new SabyError('ml_unavailable');
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 16 * 1024 * 1024) {
        await reader.cancel();
        throw new SabyError('invalid_image');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }
}
export class SabyService {
  readonly queue: SabyQueue;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private busy = false;
  private stopped = true;
  constructor(
    readonly store: Store,
    readonly client: SabyClient,
    private ml: MLAdapter = new InternalU2net(undefined, () => false),
  ) {
    this.queue = new SabyQueue(store.db);
    store.db
      .exec(`CREATE TABLE IF NOT EXISTS saby_meta(id TEXT PRIMARY KEY,intent TEXT NOT NULL,config TEXT NOT NULL,phase TEXT NOT NULL,created INTEGER NOT NULL,error TEXT);
   CREATE TABLE IF NOT EXISTS saby_page_receipts(job_id TEXT PRIMARY KEY);
   CREATE TABLE IF NOT EXISTS saby_pages(run_id TEXT NOT NULL,folder TEXT NOT NULL,hash TEXT NOT NULL,PRIMARY KEY(run_id,folder,hash));
   CREATE TABLE IF NOT EXISTS saby_stage(run_id TEXT NOT NULL,external_id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(run_id,external_id));
   CREATE TABLE IF NOT EXISTS saby_folders(id INTEGER PRIMARY KEY,parent INTEGER,name TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS saby_items(external_id TEXT PRIMARY KEY,group_key TEXT NOT NULL,data TEXT NOT NULL,quantity INTEGER,seen_run TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS saby_item_group ON saby_items(group_key);
   CREATE TABLE IF NOT EXISTS saby_groups(key TEXT PRIMARY KEY,product_id TEXT UNIQUE,hidden INTEGER NOT NULL DEFAULT 0,local_images INTEGER NOT NULL DEFAULT 0,local_presentation INTEGER NOT NULL DEFAULT 0,archived INTEGER NOT NULL DEFAULT 0,issue TEXT);
   CREATE TABLE IF NOT EXISTS saby_media(key TEXT PRIMARY KEY,url TEXT NOT NULL,original TEXT NOT NULL,optimized TEXT NOT NULL,etag TEXT,modified TEXT,ai_path TEXT);
   CREATE TABLE IF NOT EXISTS saby_media_watch(media_key TEXT NOT NULL,group_key TEXT NOT NULL,PRIMARY KEY(media_key,group_key));
   CREATE TABLE IF NOT EXISTS saby_diagnostics(endpoint TEXT PRIMARY KEY,data TEXT NOT NULL,created INTEGER NOT NULL);`);
  }
  config() {
    try {
      return configSchema.parse(
        JSON.parse(this.store.setting('saby_config', '{}')),
      );
    } catch {
      return defaultConfig();
    }
  }
  saveConfig(value: unknown) {
    const next = configSchema.parse(value);
    const old = this.config();
    // Confirmation cannot be forged through an ordinary settings update.
    next.confirmed = old.confirmed;
    if (
      digest([
        next.catalogueMode,
        next.inventoryMode,
        next.pointId,
        next.priceListId,
        next.companyId,
        next.warehouseId,
        next.folder,
        next.arrayPaths,
        next.arrayEncoding,
        next.costUnit,
        next.sizeRule,
        next.groupRule,
        next.noSizeCategories,
        next.firstPage,
        next.outcomePath,
        next.pagination,
        next.cursorRule,
      ]) !==
      digest([
        old.catalogueMode,
        old.inventoryMode,
        old.pointId,
        old.priceListId,
        old.companyId,
        old.warehouseId,
        old.folder,
        old.arrayPaths,
        old.arrayEncoding,
        old.costUnit,
        old.sizeRule,
        old.groupRule,
        old.noSizeCategories,
        old.firstPage,
        old.outcomePath,
        old.pagination,
        old.cursorRule,
      ])
    )
      next.confirmed = false;
    if (next.inventoryMode !== old.inventoryMode) {
      for (const row of this.store.db
        .prepare(
          "SELECT id FROM saby_runs WHERE status IN ('running','paused')",
        )
        .all() as { id: string }[])
        this.queue.cancel(row.id);
      for (const row of this.store.db
        .prepare(
          'SELECT product_id FROM saby_groups WHERE product_id IS NOT NULL',
        )
        .all() as { product_id: string }[]) {
        const p = this.store.get(row.product_id);
        if (!p) continue;
        if (old.inventoryMode === 'catalogue') this.saveLocalStock(p);
        const local =
          next.inventoryMode === 'catalogue'
            ? JSON.parse(this.store.setting('saby_local_' + p.id, 'null'))
            : null;
        const stock =
          next.inventoryMode === 'catalogue'
            ? (local?.stock ??
              Object.fromEntries(Object.keys(p.stock).map((key) => [key, 0])))
            : p.stock;
        this.store.write(
          {
            ...p,
            stock,
            hasSizes: local?.hasSizes ?? p.hasSizes,
            published: false,
            stockConfirmed: local?.stockConfirmed ?? false,
          },
          p.id,
          p.version,
        );
      }
    }
    this.store.setSetting('saby_config', JSON.stringify(next));
    if (next.paused) {
      for (const row of this.store.db
        .prepare("SELECT id FROM saby_runs WHERE status='running'")
        .all() as { id: string }[])
        this.queue.pause(row.id);
    } else if (old.paused && !next.paused)
      for (const row of this.store.db
        .prepare("SELECT id FROM saby_runs WHERE status='paused'")
        .all() as { id: string }[])
        this.queue.resume(row.id);
    return next;
  }
  async probe(
    endpoint: Endpoint,
    params: Record<string, string | number | boolean | number[]> = {},
    externalId?: string,
  ) {
    const config = this.config();
    const body = await this.client.get(endpoint, params, config, externalId);
    this.rememberDiagnostic(endpoint, body);
    let values: unknown[] = [];
    let contractReady = endpoint === 'detail';
    if (endpoint !== 'detail') {
      try {
        values = rows(body, endpoint, config);
        contractReady = true;
      } catch (error) {
        if (!(error instanceof SabyError)) throw error;
      }
    }
    return {
      shape: this.shape(endpoint),
      choices: values
        .map((value) => {
          if (!value || typeof value !== 'object') return null;
          const item = { ...(value as Record<string, unknown>) };
          if (endpoint === 'companies') item.id = item.companyId;
          return typeof item.id === 'number' && typeof item.name === 'string'
            ? {
                id: item.id,
                name: item.name,
                ...(typeof item.address === 'string'
                  ? { address: item.address }
                  : {}),
              }
            : null;
        })
        .filter(Boolean),
      contractReady,
    };
  }
  private rememberDiagnostic(endpoint: Endpoint, body: unknown) {
    this.store.db
      .prepare(
        'INSERT INTO saby_diagnostics(endpoint,data,created) VALUES(?,?,?) ON CONFLICT(endpoint) DO UPDATE SET data=excluded.data,created=excluded.created',
      )
      .run(endpoint, JSON.stringify(diagnostic(body)), Date.now());
  }
  shape(endpoint: string) {
    const row = this.store.db
      .prepare('SELECT data,created FROM saby_diagnostics WHERE endpoint=?')
      .get(endpoint) as { data: string; created: number } | undefined;
    if (!row) return null;
    return { shape: JSON.parse(row.data).shape, created: row.created };
  }
  chooseArray(endpoint: Endpoint, selector: string) {
    const row = this.store.db
      .prepare('SELECT data FROM saby_diagnostics WHERE endpoint=?')
      .get(endpoint) as { data: string } | undefined;
    const path = row ? JSON.parse(row.data).selectors[selector] : undefined;
    if (!Array.isArray(path) || path.includes('0'))
      throw new SabyError('diagnostic_selector');
    const config = this.config();
    config.arrayPaths[endpoint] = path;
    return this.saveConfig(config);
  }
  confirmImport() {
    if (
      !this.store.db
        .prepare(
          "SELECT 1 FROM saby_meta m JOIN saby_runs r ON r.id=m.id WHERE r.status='completed' AND m.intent IN ('test','full')",
        )
        .get() ||
      !this.store.db
        .prepare(
          'SELECT 1 FROM saby_groups WHERE product_id IS NOT NULL AND issue IS NULL',
        )
        .get()
    )
      throw new SabyError('successful_import_required');
    const c = this.config();
    c.confirmed = true;
    this.store.setSetting('saby_config', JSON.stringify(c));
    return c;
  }
  async check() {
    await this.client.authorize(true);
    const c = this.config();
    const known = defaultConfig();
    this.saveConfig({
      ...c,
      arrayPaths: { ...c.arrayPaths, ...known.arrayPaths },
      firstPage: 0,
      arrayEncoding: 'json',
      costUnit: 'rubles',
      outcomePath: ['outcome', 'hasMore'],
      pagination: 'page',
      sizeRule: known.sizeRule,
      colorRule: known.colorRule,
      imageAuth: c.imageAuth ?? 'sbis-token',
    });
    return {
      connected: true,
      companies: (await this.probe('companies', {})).choices,
    };
  }
  private ready(c: SabyConfig) {
    if (c.catalogueMode === 'price-list' && c.pointId === null)
      throw new SabyError('configuration_point');
    if (c.catalogueMode === 'price-list' && c.priceListId === null)
      throw new SabyError('configuration_price_list');
    if (c.inventoryMode === 'warehouse' && c.companyId === null)
      throw new SabyError('configuration_company');
    if (c.inventoryMode === 'warehouse' && c.warehouseId === null)
      throw new SabyError('configuration_warehouse');
    if (
      (c.inventoryMode === 'warehouse' &&
        (c.companyId === null || c.warehouseId === null)) ||
      c.firstPage === null ||
      !c.arrayEncoding ||
      !c.costUnit
    )
      throw new SabyError('configuration_incomplete');
  }
  begin(
    intent: 'preview' | 'test' | 'full' | 'stock' | 'prices',
    confirm = false,
  ) {
    const config = this.config();
    if (intent === 'stock' && config.inventoryMode === 'catalogue')
      throw new SabyError('local_stock_mode');
    if (intent !== 'preview') this.ready(config);
    if (config.firstPage === null)
      throw new SabyError('configuration_incomplete');
    if (intent === 'full' && !confirm)
      throw new SabyError('bulk_confirmation_required');
    const id = this.queue.begin(intent, 'saby-data');
    if (intent !== 'preview' && intent !== 'test')
      this.store.setSetting(`saby_attempt_${intent}`, String(Date.now()));
    this.store.db
      .prepare(
        'INSERT INTO saby_meta(id,intent,config,phase,created) VALUES(?,?,?,?,?)',
      )
      .run(id, intent, JSON.stringify(config), 'scan', Date.now());
    if (intent === 'stock') {
      const records = this.store.db
        .prepare('SELECT data FROM saby_items')
        .all() as { data: string }[];
      if (!records.length) {
        this.queue.cancel(id);
        throw new SabyError('no_imported_items');
      }
      for (let i = 0; i < records.length; i += 25)
        this.queue.enqueue(id, 'stock', `stock-${i}`, {
          ids: records
            .slice(i, i + 25)
            .map((row) => (JSON.parse(row.data) as SourceItem).id),
        });
      this.store.db
        .prepare("UPDATE saby_meta SET phase='stock' WHERE id=?")
        .run(id);
    } else
      this.queue.enqueue(
        id,
        'catalogue',
        `folder-${config.folder ?? 'root'}-page-${config.firstPage}`,
        { folder: config.folder, page: config.firstPage },
      );
    return id;
  }
  status() {
    const config = this.config();
    const counts = (sql: string) =>
      Number((this.store.db.prepare(sql).get() as { n: number }).n);
    const lastStock =
      Number(this.store.setting('saby_last_stock', '0')) || null;
    return {
      configured: this.client.configured(),
      config,
      ml: {
        adapter: this.ml.id,
        commercial: this.ml.publicationAllowed,
      },
      lastStock,
      lastCatalogue:
        Number(this.store.setting('saby_last_catalogue', '0')) || null,
      stale: Boolean(
        config.inventoryMode === 'warehouse' &&
        lastStock &&
        Date.now() - lastStock > config.stockSeconds * 2000,
      ),
      found: counts('SELECT COUNT(*) n FROM saby_items'),
      imported: counts(
        'SELECT COUNT(*) n FROM saby_groups WHERE product_id IS NOT NULL',
      ),
      published: counts(
        "SELECT COUNT(*) n FROM products p JOIN saby_groups g ON g.product_id=p.id WHERE json_extract(p.data,'$.published')=1",
      ),
      photos: counts('SELECT COUNT(*) n FROM saby_media'),
      processed: counts(
        'SELECT COUNT(*) n FROM saby_media WHERE ai_path IS NOT NULL',
      ),
      runs: (
        this.store.db
          .prepare(
            'SELECT m.*,r.status FROM saby_meta m JOIN saby_runs r ON r.id=m.id ORDER BY m.created DESC LIMIT 20',
          )
          .all() as (RunMeta & { status: string })[]
      ).map(({ config: _config, ...row }) => ({
        ...row,
        inventoryMode: (JSON.parse(_config).inventoryMode ??
          'warehouse') as SabyConfig['inventoryMode'],
        progress: this.queue.progress(row.id),
        found: countsForRun(this.store, row.id),
        analysis: this.analysis(row.id),
        failure: row.error
          ? (JSON.parse(
              this.store.setting(`saby_failure_${row.id}`, 'null'),
            ) as Record<string, unknown> | null)
          : null,
      })),
      diagnostics: Object.fromEntries(
        [
          'points',
          'prices',
          'catalogue',
          'detail',
          'companies',
          'warehouses',
          'balances',
        ].map((e) => [e, this.shape(e)]),
      ),
      issues: this.store.db
        .prepare(
          'SELECT product_id,issue FROM saby_groups WHERE issue IS NOT NULL LIMIT 50',
        )
        .all(),
    };
  }
  analysis(runId: string) {
    const list = (
      this.store.db
        .prepare('SELECT data FROM saby_stage WHERE run_id=?')
        .all(runId) as { data: string }[]
    ).map((row) => JSON.parse(row.data) as SourceItem);
    const meta = this.meta(runId),
      c = meta ? configSchema.parse(JSON.parse(meta.config)) : this.config();
    const groups = new Set(
      list.map((item) =>
        c.groupRule
          ? (rule(item, c.groupRule) ?? item.externalId)
          : item.externalId,
      ),
    );
    const stock = this.store.db
      .prepare(
        `
      SELECT COUNT(b.key) checked,
        COALESCE(SUM(CASE WHEN CAST(b.value AS REAL)>0 THEN 1 ELSE 0 END),0) positive,
        COALESCE(SUM(CASE WHEN b.value='0' THEN 1 ELSE 0 END),0) zero,
        COALESCE(SUM(CASE WHEN b.key IS NULL OR b.value='unknown' THEN 1 ELSE 0 END),0) unknown
      FROM saby_stage s LEFT JOIN settings b
        ON b.key='saby_balance_'||s.run_id||'_'||json_extract(s.data,'$.id')
      WHERE s.run_id=?
    `,
      )
      .get(runId) as {
      checked: number;
      positive: number;
      zero: number;
      unknown: number;
    };
    return {
      stock,
      records: list.length,
      cards: groups.size,
      variants: list.length - groups.size,
      photos: new Set(list.flatMap((item) => item.images ?? [])).size,
    };
  }
  sourceItems() {
    return (
      this.store.db
        .prepare(
          'SELECT external_id,group_key,data FROM saby_items LIMIT 10000',
        )
        .all() as ItemRow[]
    ).map((row) => {
      const item = JSON.parse(row.data) as SourceItem;
      return {
        externalId: row.external_id,
        group: row.group_key,
        name: item.name,
        article: item.article ?? item.nomNumber ?? '',
        attributes: item.attributes ?? [],
        barcodes: item.barcodes ?? [],
        color: rule(item, this.config().colorRule),
        size: rule(item, this.config().sizeRule),
        brand: rule(item, this.config().brandRule),
      };
    });
  }
  info(productId: string) {
    const row = this.store.db
      .prepare(
        'SELECT key,hidden,archived,issue FROM saby_groups WHERE product_id=?',
      )
      .get(productId) as
      | { key: string; hidden: number; archived: number; issue: string | null }
      | undefined;
    return row
      ? {
          source: 'saby',
          localStock: this.config().inventoryMode === 'catalogue',
          ...row,
        }
      : null;
  }
  saveLocalStock(p: Product) {
    if (this.info(p.id)?.localStock)
      this.store.setSetting(
        'saby_local_' + p.id,
        JSON.stringify({
          stock: p.stock,
          hasSizes: p.hasSizes,
          stockConfirmed: p.stockConfirmed === true,
        }),
      );
  }
  localAvailability(
    items: { id: string; version: number }[],
    action: 'confirm' | 'sold',
  ) {
    if (this.config().inventoryMode !== 'catalogue')
      throw new SabyError('local_stock_mode');
    this.store.db.exec('BEGIN IMMEDIATE');
    try {
      const result = items.map(({ id, version }) => {
        const p = this.store.get(id);
        const source = this.info(id);
        if (!p || !source || source.hidden === 2)
          throw new SabyError('mapping_item_missing');
        if (p.version !== version)
          throw Object.assign(
            new Error('Карточка изменена. Обновите список.'),
            { status: 409 },
          );
        const stock = Object.fromEntries(
          Object.entries(p.stock).map(([size, n]) => [
            size,
            action === 'sold' ? 0 : 1,
          ]),
        );
        const next = this.store.write(
          { ...p, stock, stockConfirmed: true },
          id,
          version,
        );
        this.saveLocalStock(next);
        return next;
      });
      this.store.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.store.db.exec('ROLLBACK');
      throw e;
    }
  }
  guardEdit(p: Product, input: z.infer<typeof productInput>) {
    const source = this.info(p.id);
    if (!source) return;
    if (
      input.images.length &&
      (input.modelImages?.includes(input.images[0]) ||
        p.modelImages?.includes(input.images[0]))
    )
      throw Object.assign(new Error('Первым оставьте фото продаваемой вещи.'), {
        status: 409,
      });
    if (source.hidden === 2)
      throw Object.assign(new Error('Товар удалён из витрины'), {
        status: 409,
      });
    if (
      input.price !== p.price ||
      (!source.localStock &&
        (JSON.stringify(Object.entries(input.stock).sort()) !==
          JSON.stringify(Object.entries(p.stock).sort()) ||
          input.hasSizes !== p.hasSizes)) ||
      input.oldPrice !== p.oldPrice
    )
      throw Object.assign(
        new Error('Цена и остатки связанного товара управляются СБИС'),
        { status: 409 },
      );
    if (
      input.published &&
      ((input.stockConfirmed ?? p.stockConfirmed) === false ||
        input.category === 'Без категории')
    )
      throw Object.assign(
        new Error('Подтвердите наличие и категорию перед публикацией'),
        { status: 409 },
      );
    if (input.published && source.archived)
      throw Object.assign(
        new Error('Товар исключён из выбранного прайса СБИС'),
        { status: 409 },
      );
  }
  afterEdit(previous: Product, next: Product) {
    this.saveLocalStock(next);
    const source = this.info(previous.id);
    if (!source) return;
    const reviewedPhotos =
      !previous.published &&
      next.published &&
      next.images.length > 0 &&
      (source.issue === 'ml_mask_review' ||
        next.images.some((image) => this.store.setting('gap-review:' + image)));
    if (reviewedPhotos)
      this.store.setSetting(
        'saby_manual_photo_review:' + next.id,
        JSON.stringify(next.images),
      );
    else if (
      !next.published ||
      JSON.stringify(previous.images) !== JSON.stringify(next.images)
    )
      this.store.setSetting('saby_manual_photo_review:' + next.id, '');
    // Colour is a separate manual correction. Locking the entire presentation
    // would also stop normal updates of the name, category and brand.
    if (previous.color !== next.color)
      this.store.setSetting('saby_local_color_' + previous.id, '1');
    this.store.db
      .prepare(
        'UPDATE saby_groups SET hidden=?,local_images=MAX(local_images,?),local_presentation=MAX(local_presentation,?) WHERE product_id=?',
      )
      .run(
        next.published ? 0 : 1,
        reviewedPhotos ||
          (next.published && next.images.length === 0) ||
          JSON.stringify(previous.images) !== JSON.stringify(next.images)
          ? 1
          : 0,
        previous.name !== next.name ||
          previous.brand !== next.brand ||
          previous.category !== next.category
          ? 1
          : 0,
        previous.id,
      );
  }
  hide(product: Product, removeFromAdmin = false) {
    if (!this.info(product.id)) return false;
    // 1 = hidden draft; 2 = removed from the local admin catalogue.
    // Keep source identity and media so subsequent imports cannot recreate it.
    this.store.db
      .prepare('UPDATE saby_groups SET hidden=MAX(hidden,?) WHERE product_id=?')
      .run(removeFromAdmin ? 2 : 1, product.id);
    this.store.write(
      { ...product, published: false },
      product.id,
      product.version,
    );
    return true;
  }
  mapVariants(externalIds: string[], group: string | null) {
    if (
      externalIds.length < 1 ||
      externalIds.length > 30 ||
      new Set(externalIds).size !== externalIds.length
    )
      throw new SabyError('mapping_limit');
    if (
      this.store.db
        .prepare("SELECT 1 FROM saby_runs WHERE status IN ('running','paused')")
        .get()
    )
      throw new SabyError('mapping_requires_idle_queue');
    const all = externalIds.map(
      (id) =>
        this.store.db
          .prepare('SELECT * FROM saby_items WHERE external_id=?')
          .get(id) as ItemRow | undefined,
    );
    if (all.some((v) => !v)) throw new SabyError('mapping_item_missing');
    const oldKeys = [...new Set(all.map((v) => v!.group_key))];
    // Partial moves could silently split a live product. Require the complete original groups.
    if (
      oldKeys.some((key) =>
        (
          this.store.db
            .prepare('SELECT external_id FROM saby_items WHERE group_key=?')
            .all(key) as { external_id: string }[]
        ).some((row) => !externalIds.includes(row.external_id)),
      )
    )
      throw new SabyError('mapping_complete_groups_required');
    const key = group ? `manual:${group}` : `manual:${randomUUID()}`;
    if (this.store.db.prepare('SELECT 1 FROM saby_groups WHERE key=?').get(key))
      throw new SabyError('mapping_group_exists');
    const existing = this.store.db
      .prepare('SELECT * FROM saby_groups WHERE key=?')
      .get(oldKeys[0]) as GroupRow;
    this.store.db.exec('BEGIN IMMEDIATE');
    try {
      this.store.db
        .prepare('UPDATE saby_groups SET product_id=NULL WHERE key=?')
        .run(existing.key);
      this.store.db
        .prepare(
          'INSERT INTO saby_groups(key,product_id,hidden,local_images,local_presentation) VALUES(?,?,?,?,?)',
        )
        .run(
          key,
          existing.product_id,
          existing.hidden,
          existing.local_images,
          existing.local_presentation,
        );
      for (const row of all)
        this.store.db
          .prepare('UPDATE saby_items SET group_key=? WHERE external_id=?')
          .run(key, row!.external_id);
      for (const oldKey of oldKeys.slice(1)) {
        const row = this.store.db
          .prepare('SELECT product_id FROM saby_groups WHERE key=?')
          .get(oldKey) as { product_id: string | null };
        const p = row.product_id ? this.store.get(row.product_id) : undefined;
        if (p) this.store.write({ ...p, published: false }, p.id, p.version);
        this.store.db
          .prepare(
            "UPDATE saby_groups SET hidden=MAX(hidden,1),archived=1,issue='merged_variant' WHERE key=?",
          )
          .run(oldKey);
      }
      this.store.db.exec('COMMIT');
    } catch (error) {
      this.store.db.exec('ROLLBACK');
      throw error;
    }
    this.enqueueApply(key, this.config());
    return key;
  }
  retryRun(id: string) {
    const meta = this.meta(id);
    if (!meta) throw new SabyError('run_missing');
    const snapshot = JSON.parse(meta.config);
    if (
      meta.intent !== 'media' &&
      snapshot.catalogueMode === undefined &&
      snapshot.pointId != null &&
      snapshot.priceListId != null
    )
      throw new SabyError('configuration_new_run_required');
    const previous = configSchema.parse(snapshot),
      current = this.config();
    const scope = (c: SabyConfig) => [
      c.catalogueMode,
      c.inventoryMode,
      c.pointId,
      c.priceListId,
      c.companyId,
      c.warehouseId,
      c.folder,
      c.firstPage,
      c.pagination,
      c.cursorRule,
      c.costUnit,
      c.sizeRule,
      c.groupRule,
      c.noSizeCategories,
    ];
    if (digest(scope(previous)) !== digest(scope(current)))
      throw new SabyError('configuration_new_run_required');
    // Refresh only transport/shape and publication policy. Never switch source identities
    // or reinterpret already staged quantities/currency/variants halfway through a run.
    const config = {
      ...previous,
      arrayPaths: current.arrayPaths,
      outcomePath: current.outcomePath,
      arrayEncoding: current.arrayEncoding,
      imageAuth: current.imageAuth,
      importPhotos: current.importPhotos,
      autoAI: current.autoAI,
      autoPublish: current.autoPublish,
      mlFallback: current.mlFallback,
    };
    this.store.db
      .prepare('UPDATE saby_meta SET config=? WHERE id=?')
      .run(JSON.stringify(config), id);
    this.queue.retryFailures(id);
    this.queue.resume(id);
  }
  start() {
    if (!this.stopped) return;
    this.stopped = false;
    const loop = async () => {
      if (this.stopped) return;
      try {
        await this.tick();
      } catch {}
      if (!this.stopped) {
        this.timer = setTimeout(loop, 250);
        this.timer.unref();
      }
    };
    void loop();
  }
  async stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    while (this.busy) await new Promise((r) => setTimeout(r, 25));
  }
  async tick() {
    if (this.busy || this.config().paused) return false;
    this.busy = true;
    try {
      this.schedule();
      const job = this.queue.claim(`saby-${process.pid}`, Date.now(), 180000);
      if (!job) {
        this.advance();
        return false;
      }
      try {
        await this.execute(job);
        this.queue.complete(job);
        this.store.db
          .prepare('DELETE FROM settings WHERE key=?')
          .run(`saby_failure_${job.runId}`);
        this.store.db
          .prepare(
            "UPDATE saby_meta SET error=NULL WHERE id=? AND (error IS NULL OR error!='ml_original_fallback')",
          )
          .run(job.runId);
      } catch (error) {
        const e =
          error instanceof SabyError ? error : new SabyError('internal');
        if (!e.context && job.kind === 'catalogue')
          e.context = {
            endpoint: 'catalogue',
            folder: job.payload.folder ?? null,
            page: job.payload.page ?? null,
            responseType: 'unavailable',
            hasMore: 'unavailable',
          };
        if (e.context)
          this.store.setSetting(
            `saby_failure_${job.runId}`,
            JSON.stringify(e.context),
          );
        else
          this.store.db
            .prepare('DELETE FROM settings WHERE key=?')
            .run(`saby_failure_${job.runId}`);
        const code: FailureCode =
          e.code === 'rate_limit'
            ? 'rate_limit'
            : e.code === 'ml_unavailable'
              ? 'ml_unavailable'
              : e.code === 'storage'
                ? 'storage'
                : e.code.startsWith('contract') ||
                    e.code.startsWith('configuration')
                  ? 'schema'
                  : e.code.includes('image')
                    ? 'invalid_image'
                    : 'network';
        const fallback =
          job.kind === 'segmentation' &&
          configSchema.parse(JSON.parse(this.meta(job.runId).config))
            .mlFallback === 'original';
        if (fallback) {
          // A failed optional model must not hold the shared media queue hostage.
          this.queue.complete(job);
          if (e.code === 'ml_unavailable')
            this.store.setSetting(
              'saby_ml_cooldown',
              String(Date.now() + 300000),
            );
        } else {
          this.queue.retry(job, code, Date.now(), e.retryAfterMs);
          if (job.attempts >= 5) this.queue.pause(job.runId);
        }
        this.store.db
          .prepare('UPDATE saby_meta SET error=? WHERE id=?')
          .run(fallback ? 'ml_original_fallback' : e.code, job.runId);
      }
      this.advance();
      return true;
    } finally {
      this.busy = false;
    }
  }
  private schedule() {
    const day = Math.floor(Date.now() / 86400000);
    if (this.store.setting('saby_cleanup_day') !== String(day)) {
      const cutoff = Date.now() - 30 * 86400000;
      this.store.db.exec('BEGIN IMMEDIATE');
      try {
        for (const row of this.store.db
          .prepare(
            "SELECT id FROM saby_runs WHERE status IN ('completed','cancelled') AND created<?",
          )
          .all(cutoff) as { id: string }[]) {
          for (const table of ['saby_jobs', 'saby_stage', 'saby_pages'])
            this.store.db
              .prepare(`DELETE FROM ${table} WHERE run_id=?`)
              .run(row.id);
          this.store.db.prepare('DELETE FROM saby_meta WHERE id=?').run(row.id);
          this.store.db
            .prepare('DELETE FROM settings WHERE key=?')
            .run(`saby_failure_${row.id}`);
          this.store.db.prepare('DELETE FROM saby_runs WHERE id=?').run(row.id);
          this.store.db
            .prepare('DELETE FROM settings WHERE key LIKE ? OR key LIKE ?')
            .run(`saby_balance_${row.id}_%`, `saby_page_${row.id}_%`);
        }
        this.store.db.exec(
          'DELETE FROM saby_page_receipts WHERE job_id NOT IN (SELECT id FROM saby_jobs)',
        );
        this.store.setSetting('saby_cleanup_day', String(day));
        this.store.db.exec('COMMIT');
      } catch (error) {
        this.store.db.exec('ROLLBACK');
        throw error;
      }
    }
    const c = this.config();
    if (!c.enabled || !c.confirmed || c.paused) return;
    const active = this.store.db
      .prepare(
        "SELECT id FROM saby_runs WHERE scope='saby-data' AND status IN ('running','paused')",
      )
      .get();
    if (active) return;
    const now = Date.now();
    try {
      if (
        c.inventoryMode === 'warehouse' &&
        c.updateStock &&
        now -
          Math.max(
            Number(this.store.setting('saby_last_stock', '0')),
            Number(this.store.setting('saby_attempt_stock', '0')),
          ) >=
          c.stockSeconds * 1000
      ) {
        this.begin('stock');
        return;
      }
      if (
        c.autoImport &&
        now -
          Math.max(
            Number(this.store.setting('saby_last_full', '0')),
            Number(this.store.setting('saby_attempt_full', '0')),
          ) >=
          c.fullSeconds * 1000
      ) {
        this.begin('full', true);
        return;
      }
      if (
        (c.autoImport || c.updatePrices) &&
        now -
          Math.max(
            Number(this.store.setting('saby_last_catalogue', '0')),
            Number(this.store.setting('saby_attempt_prices', '0')),
          ) >=
          c.catalogueSeconds * 1000
      )
        this.begin('prices');
    } catch {}
  }
  private meta(id: string) {
    return this.store.db
      .prepare('SELECT * FROM saby_meta WHERE id=?')
      .get(id) as RunMeta;
  }
  private async execute(job: Job) {
    const meta = this.meta(job.runId);
    if (!meta) throw new SabyError('run_missing');
    const snapshot = JSON.parse(meta.config);
    if (
      meta.intent !== 'media' &&
      snapshot.catalogueMode === undefined &&
      snapshot.pointId != null &&
      snapshot.priceListId != null
    )
      throw new SabyError('configuration_new_run_required');
    const c = configSchema.parse(snapshot);
    if (job.kind === 'catalogue') {
      if (
        this.store.db
          .prepare('SELECT 1 FROM saby_page_receipts WHERE job_id=?')
          .get(job.id)
      )
        return;
      const page = Number(job.payload.page);
      if (!Number.isInteger(page) || page > (c.firstPage ?? 0) + 4000)
        throw new SabyError('contract_page_limit');
      const params: Record<string, string | number | boolean> = {
        ...(c.catalogueMode === 'price-list' &&
        c.pointId !== null &&
        c.priceListId !== null
          ? { pointId: c.pointId, priceListId: c.priceListId }
          : {}),
        withBarcode: true,
        pageSize: PAGE_SIZE,
        page,
        ...(c.pagination === 'cursor' ? { order: 'after' } : {}),
      };
      if (c.pagination === 'cursor') delete params.page;
      if (job.payload.position !== undefined) {
        params.position = String(job.payload.position);
      }
      if (job.payload.folder !== null)
        params.folder = Number(job.payload.folder);
      const body = await this.client.get('catalogue', params, c);
      this.fence(job);
      this.rememberDiagnostic('catalogue', body);
      let list: unknown[], more: boolean;
      try {
        list = rows(body, 'catalogue', c);
        more = hasMore(body, 'catalogue', c);
      } catch (error) {
        if (error instanceof SabyError)
          error.context = {
            ...responseContext(body, 'catalogue', c),
            folder: job.payload.folder ?? null,
            page,
          };
        throw error;
      }
      if (more && !list.length)
        throw new SabyError('contract_empty_page', 0, {
          ...responseContext(body, 'catalogue', c),
          folder: job.payload.folder ?? null,
          page,
        });
      const pageHash = digest(list);
      if (
        list.length &&
        this.store.db
          .prepare(
            'SELECT 1 FROM saby_pages WHERE run_id=? AND folder=? AND hash=?',
          )
          .get(job.runId, String(job.payload.folder), pageHash)
      )
        throw new SabyError('contract_repeated_page', 0, {
          ...responseContext(body, 'catalogue', c),
          folder: job.payload.folder ?? null,
          page,
        });
      this.store.db.exec('BEGIN IMMEDIATE');
      try {
        if (list.length)
          this.store.db
            .prepare('INSERT INTO saby_pages(run_id,folder,hash) VALUES(?,?,?)')
            .run(job.runId, String(job.payload.folder), pageHash);
        if (
          (
            this.store.db
              .prepare('SELECT COUNT(*) n FROM saby_stage WHERE run_id=?')
              .get(job.runId) as { n: number }
          ).n +
            list.length >
          10000
        )
          throw new SabyError('contract_catalogue_limit');
        for (const entry of list) {
          const parsed = catalogueRecord.safeParse(entry);
          if (!parsed.success) throw new SabyError('contract_catalogue_record');
          const item = parsed.data;
          if (item.isParent) {
            if (item.hierarchicalId === undefined)
              throw new SabyError('contract_folder_id');
            this.store.db
              .prepare(
                'INSERT INTO saby_folders(id,parent,name) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET parent=excluded.parent,name=excluded.name',
              )
              .run(
                item.hierarchicalId,
                item.hierarchicalParent ?? null,
                item.name,
              );
            if (item.hierarchicalId !== job.payload.folder)
              this.queue.enqueue(
                job.runId,
                'catalogue',
                `folder-${item.hierarchicalId}-page-${c.firstPage}`,
                { folder: item.hierarchicalId, page: c.firstPage },
              );
          } else {
            if (!item.externalId) throw new SabyError('contract_external_id');
            const conflictingId = this.store.db
              .prepare(
                "SELECT 1 FROM saby_stage WHERE run_id=? AND json_extract(data,'$.id')=? AND external_id!=?",
              )
              .get(job.runId, item.id, item.externalId);
            if (conflictingId) throw new SabyError('contract_duplicate_id');
            const prior = this.store.db
              .prepare(
                'SELECT data FROM saby_stage WHERE run_id=? AND external_id=?',
              )
              .get(job.runId, item.externalId) as { data: string } | undefined;
            if (prior && prior.data !== JSON.stringify(item))
              throw new SabyError('contract_duplicate_item');
            this.store.db
              .prepare(
                'INSERT INTO saby_stage(run_id,external_id,data) VALUES(?,?,?) ON CONFLICT(run_id,external_id) DO UPDATE SET data=excluded.data',
              )
              .run(job.runId, item.externalId, JSON.stringify(item));
          }
        }
        this.store.setSetting(
          `saby_page_${job.runId}_${String(job.payload.folder)}`,
          pageHash,
        );
        this.store.db
          .prepare('INSERT INTO saby_page_receipts(job_id) VALUES(?)')
          .run(job.id);
        const position =
          c.pagination === 'cursor' && more
            ? String(catalogueRecord.parse(list.at(-1)).hierarchicalId ?? '') ||
              null
            : null;
        if (
          c.pagination === 'cursor' &&
          more &&
          (!position || position === job.payload.position)
        )
          throw new SabyError('contract_cursor');
        if (more)
          this.queue.enqueue(
            job.runId,
            'catalogue',
            `folder-${String(job.payload.folder)}-page-${page + 1}`,
            {
              folder: job.payload.folder,
              page: page + 1,
              ...(position ? { position } : {}),
            },
          );
        this.store.db.exec('COMMIT');
      } catch (error) {
        this.store.db.exec('ROLLBACK');
        if (error instanceof SabyError)
          error.context = {
            ...responseContext(body, 'catalogue', c),
            folder: job.payload.folder ?? null,
            page,
          };
        throw error;
      }
    } else if (job.kind === 'stock') {
      const ids = z.array(z.number().int()).max(25).parse(job.payload.ids);
      const body = await this.client.get(
        'balances',
        {
          nomenclatures: ids,
          warehouses: [c.warehouseId!],
          companies: [c.companyId!],
        },
        c,
      );
      this.fence(job);
      this.rememberDiagnostic('balances', body);
      const entries = rows(body, 'balances', c).map((value) =>
        z
          .object({
            nomenclature: z.number().int(),
            balance: z.number().int().min(0).max(99999),
          })
          .parse(value),
      );
      if (
        new Set(entries.map((e) => e.nomenclature)).size !== entries.length ||
        entries.some((e) => !ids.includes(e.nomenclature))
      )
        throw new SabyError('contract_balances_scope');
      // Missing records are unknown, never inferred as zero.
      for (const id of ids.filter(
        (id) => !entries.some((e) => e.nomenclature === id),
      )) {
        if (meta.phase === 'balances')
          this.store.setSetting(`saby_balance_${job.runId}_${id}`, 'unknown');
        else
          for (const row of this.store.db
            .prepare('SELECT external_id,group_key,data FROM saby_items')
            .all() as ItemRow[]) {
            if ((JSON.parse(row.data) as SourceItem).id === id) {
              this.store.db
                .prepare(
                  'UPDATE saby_items SET quantity=NULL WHERE external_id=?',
                )
                .run(row.external_id);
              this.store.db
                .prepare(
                  "UPDATE saby_groups SET issue='stock_unknown' WHERE key=?",
                )
                .run(row.group_key);
            }
          }
      }
      for (const entry of entries) {
        if (!Number.isInteger(entry.balance) || entry.balance > 99999)
          throw new SabyError('contract_fractional_stock');
        if (meta.phase === 'balances')
          this.store.setSetting(
            `saby_balance_${job.runId}_${entry.nomenclature}`,
            String(entry.balance),
          );
        else
          for (const row of this.store.db
            .prepare('SELECT external_id,group_key,data FROM saby_items')
            .all() as ItemRow[]) {
            if ((JSON.parse(row.data) as SourceItem).id === entry.nomenclature)
              this.store.db
                .prepare('UPDATE saby_items SET quantity=? WHERE external_id=?')
                .run(entry.balance, row.external_id);
          }
      }
    } else if (job.kind === 'photo') {
      await this.downloadPhoto(
        String(job.payload.url),
        c,
        Boolean(job.payload.verify),
      );
      this.fence(job);
      const key = String(job.payload.group);
      this.reapplyMedia(digest(String(job.payload.url)), c);
      await this.apply(key, c);
    } else if (job.kind === 'segmentation') {
      if (Number(this.store.setting('saby_ml_cooldown', '0')) > Date.now())
        throw new SabyError('ml_cooldown');
      await this.segment(String(job.payload.key), c);
      this.fence(job);
      this.reapplyMedia(String(job.payload.key), c);
      await this.apply(String(job.payload.group), c);
    } else if (job.kind === 'item') this.fence(job);
    await this.apply(String(job.payload.group), c);
  }
  private fence(job: Job) {
    if (!this.queue.renew(job)) throw new SabyError('cancelled');
  }
  private advance() {
    const metas = this.store.db
      .prepare(
        "SELECT m.* FROM saby_meta m JOIN saby_runs r ON r.id=m.id WHERE r.status='running'",
      )
      .all() as RunMeta[];
    for (const meta of metas) {
      const progress = this.queue.progress(meta.id);
      if (!progress.length || progress.some((row) => row.status !== 'done'))
        continue;
      const c = configSchema.parse(JSON.parse(meta.config));
      if (meta.phase === 'scan') {
        if (meta.intent === 'preview') {
          this.queue.finish(meta.id);
          continue;
        }
        let staged = this.store.db
          .prepare(
            'SELECT external_id,data FROM saby_stage WHERE run_id=? ORDER BY external_id',
          )
          .all(meta.id) as { external_id: string; data: string }[];
        const selected = new Set<string>();
        for (const row of staged) {
          const item = JSON.parse(row.data) as SourceItem;
          const previous = this.store.db
            .prepare('SELECT group_key FROM saby_items WHERE external_id=?')
            .get(row.external_id) as { group_key: string } | undefined;
          const group =
            previous?.group_key ??
            (c.groupRule
              ? `source:${rule(item, c.groupRule) ?? row.external_id}`
              : `external:${row.external_id}`);
          const skip =
            (meta.intent === 'prices' && !c.autoImport && !previous) || false;
          if (skip)
            this.store.db
              .prepare(
                'DELETE FROM saby_stage WHERE run_id=? AND external_id=?',
              )
              .run(meta.id, row.external_id);
          else selected.add(group);
        }
        staged = this.store.db
          .prepare(
            'SELECT external_id,data FROM saby_stage WHERE run_id=? ORDER BY external_id',
          )
          .all(meta.id) as typeof staged;
        if (!staged.length && meta.intent === 'prices') {
          this.store.setSetting('saby_last_catalogue', String(Date.now()));
          this.queue.finish(meta.id);
          continue;
        }
        if (!staged.length) {
          this.store.db
            .prepare('UPDATE saby_meta SET error=? WHERE id=?')
            .run('empty_catalogue_requires_review', meta.id);
          this.queue.pause(meta.id);
          continue;
        }
        for (
          let i = 0;
          c.inventoryMode === 'warehouse' && i < staged.length;
          i += 25
        )
          this.queue.enqueue(meta.id, 'stock', `balance-${i}`, {
            ids: staged
              .slice(i, i + 25)
              .map((row) => (JSON.parse(row.data) as SourceItem).id),
          });
        this.store.db
          .prepare("UPDATE saby_meta SET phase='balances' WHERE id=?")
          .run(meta.id);
      } else if (meta.phase === 'balances') {
        const staged = this.store.db
          .prepare(
            'SELECT external_id,data FROM saby_stage WHERE run_id=? ORDER BY external_id',
          )
          .all(meta.id) as { external_id: string; data: string }[];
        const groups = new Set<string>();
        this.store.db.exec('BEGIN IMMEDIATE');
        try {
          for (const row of staged) {
            const item = JSON.parse(row.data) as SourceItem;
            const old = this.store.db
              .prepare('SELECT group_key FROM saby_items WHERE external_id=?')
              .get(row.external_id) as { group_key: string } | undefined;
            const group = old?.group_key
              ? old.group_key
              : c.groupRule
                ? `source:${rule(item, c.groupRule) ?? row.external_id}`
                : `external:${row.external_id}`;
            const quantity =
              c.inventoryMode === 'catalogue'
                ? 'unknown'
                : this.store.setting(`saby_balance_${meta.id}_${item.id}`);
            if (quantity === '')
              throw new SabyError('contract_balances_incomplete');
            if (quantity === 'unknown' && c.inventoryMode === 'warehouse') {
              if (old) {
                this.store.db
                  .prepare(
                    'UPDATE saby_items SET quantity=NULL,seen_run=? WHERE external_id=?',
                  )
                  .run(meta.id, row.external_id);
                this.store.db
                  .prepare(
                    "UPDATE saby_groups SET issue='stock_unknown' WHERE key=?",
                  )
                  .run(old.group_key);
              }
              continue;
            }
            if (
              c.inventoryMode === 'warehouse' &&
              !old &&
              Number(quantity) <= 0 &&
              !c.importZeroStockDrafts
            )
              continue;
            if (
              meta.intent === 'test' &&
              !old &&
              !groups.has(group) &&
              groups.size >= 5
            )
              continue;
            groups.add(group);
            this.store.db
              .prepare('INSERT OR IGNORE INTO saby_groups(key) VALUES(?)')
              .run(group);
            this.store.db
              .prepare(
                'INSERT INTO saby_items(external_id,group_key,data,quantity,seen_run) VALUES(?,?,?,?,?) ON CONFLICT(external_id) DO UPDATE SET group_key=excluded.group_key,data=excluded.data,quantity=excluded.quantity,seen_run=excluded.seen_run',
              )
              .run(
                row.external_id,
                group,
                row.data,
                quantity === 'unknown' ? null : Number(quantity),
                meta.id,
              );
          }
          const selected = [...groups];
          if (meta.intent === 'full') {
            this.store.db
              .prepare(
                'UPDATE saby_groups SET archived=0 WHERE key IN (SELECT group_key FROM saby_items WHERE seen_run=?)',
              )
              .run(meta.id);
          }
          for (const group of selected)
            this.queue.enqueue(meta.id, 'item', `apply-${digest(group)}`, {
              group,
            });
          this.store.db
            .prepare("UPDATE saby_meta SET phase='apply' WHERE id=?")
            .run(meta.id);
          this.store.db.exec('COMMIT');
        } catch (error) {
          this.store.db.exec('ROLLBACK');
          this.store.db
            .prepare('UPDATE saby_meta SET error=? WHERE id=?')
            .run(error instanceof SabyError ? error.code : 'internal', meta.id);
          this.queue.pause(meta.id);
        }
      } else {
        if (meta.intent === 'stock' && meta.phase === 'stock') {
          for (const row of this.store.db
            .prepare('SELECT key FROM saby_groups WHERE product_id IS NOT NULL')
            .all() as { key: string }[])
            this.queue.enqueue(meta.id, 'item', `apply-${digest(row.key)}`, {
              group: row.key,
            });
          this.store.db
            .prepare("UPDATE saby_meta SET phase='stock-applied' WHERE id=?")
            .run(meta.id);
          continue;
        } else if (meta.phase === 'stock-applied') {
          if (!this.hasBlockedProducts())
            this.store.setSetting('saby_last_stock', String(Date.now()));
          else
            this.store.db
              .prepare('UPDATE saby_meta SET error=? WHERE id=?')
              .run('products_require_review', meta.id);
        } else if (meta.phase === 'apply') {
          if (
            c.inventoryMode === 'warehouse' &&
            c.updateStock &&
            !this.hasBlockedProducts()
          )
            this.store.setSetting('saby_last_stock', String(Date.now()));
          this.store.setSetting('saby_last_catalogue', String(Date.now()));
          if (meta.intent === 'full')
            this.store.setSetting('saby_last_full', String(Date.now()));
          if (meta.intent === 'full') {
            this.archive(meta.id);
            if (c.importPhotos)
              for (const row of this.store.db
                .prepare(
                  'SELECT data,group_key FROM saby_items WHERE seen_run=?',
                )
                .all(meta.id) as { data: string; group_key: string }[]) {
                for (const fragment of (JSON.parse(row.data) as SourceItem)
                  .images ?? []) {
                  try {
                    const url = imageUrl(fragment);
                    this.queue.enqueue(
                      this.mediaRun(c),
                      'photo',
                      `verify-${digest(url)}`,
                      { url, group: row.group_key, verify: true },
                    );
                  } catch {
                    /* Invalid image paths are already quarantined by apply. */
                  }
                }
              }
          }
        }
        this.queue.finish(meta.id);
      }
    }
  }
  private hasBlockedProducts() {
    return Boolean(
      this.store.db
        .prepare(
          "SELECT 1 FROM saby_groups WHERE product_id IS NOT NULL AND archived=0 AND issue IS NOT NULL AND issue NOT IN ('photos_pending','ml_license_review','ml_mask_review')",
        )
        .get(),
    );
  }
  private mediaRun(c: SabyConfig) {
    const row = this.store.db
      .prepare(
        "SELECT id FROM saby_runs WHERE scope='saby-media' AND status IN ('running','paused')",
      )
      .get() as { id: string } | undefined;
    if (row) return row.id;
    const id = this.queue.begin('full', 'saby-media');
    this.store.db
      .prepare(
        'INSERT INTO saby_meta(id,intent,config,phase,created) VALUES(?,?,?,?,?)',
      )
      .run(id, 'media', JSON.stringify(c), 'media', Date.now());
    return id;
  }
  private enqueueApply(group: string, c: SabyConfig) {
    const run = this.mediaRun(c);
    this.queue.enqueue(
      run,
      'item',
      `apply-${digest([group, Date.now(), randomUUID()])}`,
      { group },
    );
  }
  private reapplyMedia(mediaKey: string, c: SabyConfig) {
    for (const row of this.store.db
      .prepare('SELECT group_key FROM saby_media_watch WHERE media_key=?')
      .all(mediaKey) as { group_key: string }[])
      this.enqueueApply(row.group_key, c);
  }
  private maskNeedsReview(path: string) {
    const row = this.store.db
      .prepare('SELECT warnings FROM photo_processing WHERE path=?')
      .get(path) as { warnings: string } | undefined;
    if (!row) return false;
    try {
      const warnings: unknown = JSON.parse(row.warnings);
      return (
        Array.isArray(warnings) && warnings.includes('mask_review_required')
      );
    } catch {
      return false;
    }
  }
  private async apply(key: string, c: SabyConfig) {
    const group = this.store.db
      .prepare('SELECT * FROM saby_groups WHERE key=?')
      .get(key) as GroupRow | undefined;
    if (!group || group.hidden === 2) return;
    const records = this.store.db
      .prepare('SELECT * FROM saby_items WHERE group_key=?')
      .all(key) as ItemRow[];
    if (!records.length) return;
    const items = records.map((row) => JSON.parse(row.data) as SourceItem);
    const first = items[0];
    const previous = group.product_id
      ? this.store.get(group.product_id)
      : undefined;
    const issue = (code: string) =>
      this.store.db
        .prepare('UPDATE saby_groups SET issue=? WHERE key=?')
        .run(code, key);
    const folder =
      first.hierarchicalParent == null
        ? undefined
        : (this.store.db
            .prepare('SELECT name FROM saby_folders WHERE id=?')
            .get(first.hierarchicalParent) as { name: string } | undefined);
    const automatic = importedFields(
      this.store,
      first.name,
      rule(first, c.brandRule) ?? 'Не указан',
      folder?.name ?? '',
      readStoreSettings(this.store),
    );
    const keepPresentation = group.local_presentation && previous;
    const name = keepPresentation ? previous.name : automatic.name;
    const brand = keepPresentation ? previous.brand : automatic.brand;
    const category =
      keepPresentation && previous.category !== unknownCategory
        ? previous.category
        : automatic.category;
    const uncategorized = category === unknownCategory;
    if (
      items.some(
        (item) =>
          item.hierarchicalParent !== first.hierarchicalParent ||
          (item.isKit && c.inventoryMode === 'warehouse'),
      )
    ) {
      issue('group_or_kit_review');
      return;
    }
    const noSize = c.noSizeCategories.includes(first.hierarchicalParent!);
    if (!noSize && !c.sizeRule) {
      issue('size_contract_unconfirmed');
      return;
    }
    const stock: Record<string, number> = {};
    let price: number | null = null;
    let priceReview = false;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const rawSize = rule(item, c.sizeRule);
      const size =
        noSize || !rawSize || rawSize.includes(',') || rawSize.length > 24
          ? NO_SIZE
          : rawSize;
      if (!size || size.length > 24 || Object.hasOwn(stock, size)) {
        issue('variant_mapping_review');
        return;
      }
      const cost = cataloguePrice(item.cost, c.costUnit);
      if (
        cost === null ||
        !Number.isFinite(cost) ||
        cost < 1 ||
        cost > 100000000 ||
        (price !== null && price !== cost)
      ) {
        if (!previous) {
          issue('price_review');
          return;
        }
        priceReview = true;
      }
      price = cost;
      if (records[i].quantity === null && c.inventoryMode === 'warehouse') {
        issue('stock_unknown');
        return;
      }
      stock[size] = c.inventoryMode === 'catalogue' ? 0 : records[i].quantity!;
    }
    if (previous && (priceReview || !c.updatePrices)) price = previous.price;
    const images: string[] = [];
    let pending = false;
    let maskReview = false;
    const rawImages = [
      ...new Set(items.flatMap((item) => item.images ?? [])),
    ].slice(0, 8);
    for (const fragment of rawImages) {
      let url: string;
      try {
        url = imageUrl(fragment);
      } catch {
        issue('image_path');
        if (c.inventoryMode === 'catalogue') {
          pending = true;
          continue;
        }
        return;
      }
      this.store.db
        .prepare(
          'INSERT OR IGNORE INTO saby_media_watch(media_key,group_key) VALUES(?,?)',
        )
        .run(digest(url), key);
      const media = this.store.db
        .prepare('SELECT * FROM saby_media WHERE key=?')
        .get(digest(url)) as MediaRow | undefined;
      if (
        !media ||
        !existsSync(path.join(this.store.directory, media.optimized.slice(1)))
      ) {
        pending = true;
        if (c.importPhotos) {
          const run = this.mediaRun(c);
          this.queue.enqueue(run, 'photo', `photo-${digest(url)}`, {
            url,
            group: key,
          });
        }
        continue;
      }
      if (c.autoAI && !media.ai_path) {
        const run = this.mediaRun(c);
        this.queue.enqueue(
          run,
          'segmentation',
          `ml-${media.key}-${digest(media.optimized).slice(0, 20)}-${this.ml.id}`,
          { key: media.key, group: key },
        );
        if (c.mlFallback === 'review') pending = true;
      }
      if (
        c.autoAI &&
        c.mlFallback === 'review' &&
        !this.ml.publicationAllowed
      ) {
        pending = true;
        issue('ml_license_review');
      }
      const candidate =
        c.autoAI && this.ml.publicationAllowed ? media.ai_path : null;
      const needsReview =
        !group.local_images && !!candidate && this.maskNeedsReview(candidate);
      if (needsReview) {
        maskReview = true;
        if (c.mlFallback === 'review') pending = true;
      }
      // A cached uncertain result is not put on the storefront. Keeping ai_path
      // still deduplicates jobs, and the original stays available to the editor.
      const selected = candidate && !needsReview ? candidate : media.optimized;
      const fixed = this.store.setting('gap-fixed:' + selected);
      const keepFix =
        fixed &&
        previous?.images.includes(fixed) &&
        existsSync(path.join(this.store.directory, fixed.slice(1)));
      images.push(keepFix ? fixed : selected);
    }
    if (group.local_images && previous)
      images.splice(0, images.length, ...previous.images);
    if (!images.length && previous) images.push(...previous.images);

    const unlicensedImages =
      !this.ml.publicationAllowed &&
      images.some((image) =>
        this.store.db
          .prepare('SELECT 1 FROM image_variants WHERE path=?')
          .get(image),
      );
    const local =
      previous && c.inventoryMode === 'catalogue'
        ? (JSON.parse(
            this.store.setting('saby_local_' + previous.id, 'null'),
          ) as {
            stock: Record<string, number>;
            hasSizes: boolean;
            stockConfirmed: boolean;
          } | null)
        : null;
    const color =
      previous && this.store.setting('saby_local_color_' + previous.id)
        ? previous.color
        : (rule(first, c.colorRule) ?? previous?.color);
    // A card explicitly published without a photo stays published on sync.
    // Do not automatically publish a new image-less Saby import or override
    // other catalog safeguards.
    const manualEmptyGallery =
      !!group.local_images &&
      !!previous?.published &&
      previous.images.length === 0;
    const effectivePrice =
      previous && !c.updatePrices ? previous.price : price!;
    const manualReviewedGallery =
      !!group.local_images &&
      !!previous?.published &&
      previous.images.length > 0 &&
      this.store.setting('saby_manual_photo_review:' + previous.id) ===
        JSON.stringify(previous.images);
    const input = {
      stockConfirmed:
        c.inventoryMode === 'catalogue'
          ? (local?.stockConfirmed ?? previous?.stockConfirmed === true)
          : true,
      name,
      ...(color ? { color } : {}),
      ...(rule(first, c.sizeRule)?.includes(',')
        ? {
            sizeNote:
              'Размеры по данным СБИС: ' +
              rule(first, c.sizeRule) +
              '. Наличие размера уточните у менеджера.',
          }
        : {}),
      brand,
      category,
      price: effectivePrice,
      ...(previous?.oldPrice && previous.oldPrice > effectivePrice
        ? { oldPrice: previous.oldPrice }
        : {}),
      hasSizes: local
        ? local.hasSizes
        : previous && (c.inventoryMode === 'catalogue' || !c.updateStock)
          ? previous.hasSizes
          : !Object.hasOwn(stock, NO_SIZE),
      stock:
        local?.stock ??
        (previous && (c.inventoryMode === 'catalogue' || !c.updateStock)
          ? previous.stock
          : stock),
      images: images.length ? images : (previous?.images ?? []),
      published:
        (images.length > 0 || manualEmptyGallery) &&
        !uncategorized &&
        (c.inventoryMode !== 'catalogue' ||
          (previous !== undefined &&
            (local?.stockConfirmed ?? previous.stockConfirmed) === true)) &&
        !unlicensedImages &&
        !group.hidden &&
        !group.archived &&
        (!pending || manualEmptyGallery || manualReviewedGallery) &&
        (previous?.published === true ||
          ((c.inventoryMode === 'catalogue'
            ? Object.values(local?.stock ?? previous?.stock ?? {}).some(
                (n) => n > 0,
              )
            : records.some(
                (row) => row.quantity !== null && row.quantity > 0,
              )) &&
            !reviewName(name) &&
            !priceReview &&
            !maskReview &&
            c.autoPublish &&
            this.config().autoPublish)),
      isDemo: false,
    };
    const checked = productInput.safeParse(input);
    if (!checked.success) {
      issue('product_validation');
      return;
    }
    this.store.db.exec('BEGIN IMMEDIATE');
    try {
      const current = this.store.db
        .prepare('SELECT hidden,product_id FROM saby_groups WHERE key=?')
        .get(key) as Pick<GroupRow, 'hidden' | 'product_id'> | undefined;
      if (
        !current ||
        current.hidden === 2 ||
        current.hidden !== group.hidden ||
        current.product_id !== group.product_id ||
        (previous && this.store.get(previous.id)?.version !== previous.version)
      ) {
        this.store.db.exec('COMMIT');
        return;
      }
      const product = this.store.write(
        checked.data,
        previous?.id,
        previous?.version,
      );
      this.store.db
        .prepare('UPDATE saby_groups SET product_id=?,issue=? WHERE key=?')
        .run(
          product.id,
          uncategorized
            ? 'category_unresolved'
            : !images.length
              ? 'photos_missing'
              : unlicensedImages
                ? 'ml_license_review'
                : priceReview
                  ? 'price_review'
                  : maskReview
                    ? 'ml_mask_review'
                    : pending
                      ? 'photos_pending'
                      : null,
          key,
        );
      this.store.db.exec('COMMIT');
    } catch (error) {
      this.store.db.exec('ROLLBACK');
      throw error;
    }
  }
  private async downloadPhoto(url: string, c: SabyConfig, verify: boolean) {
    const key = digest(url);
    const old = this.store.db
      .prepare('SELECT * FROM saby_media WHERE key=?')
      .get(key) as MediaRow | undefined;
    const cached = Boolean(
      old &&
      existsSync(path.join(this.store.directory, old.optimized.slice(1))) &&
      existsSync(path.join(this.store.directory, old.original.slice(1))),
    );
    if (cached && !verify) return;

    const disk = await statfs(this.store.directory);
    if (
      Number(disk.bavail) * Number(disk.bsize) <
      512 * 1024 * 1024 + 64 * 1024 * 1024
    )
      throw new SabyError('storage');
    const response = await this.client.photo(
      url,
      c,
      cached && old
        ? {
            etag: old.etag ?? undefined,
            lastModified: old.modified ?? undefined,
          }
        : {},
    );
    if (response.status === 304) {
      if (!old || !cached) throw new SabyError('image_cache');
      return;
    }
    let optimized: Buffer;
    try {
      optimized = await optimizeImage(response.bytes);
    } catch {
      throw new SabyError('invalid_image');
    }
    const hash = createHash('sha256').update(response.bytes).digest('hex');
    const original = `/uploads/${hash}-source.bin`;
    const normalized = `/uploads/${hash}.webp`;
    await this.atomicMedia(original, response.bytes);
    await this.atomicMedia(normalized, optimized);
    this.store.db
      .prepare('INSERT OR IGNORE INTO media(path,createdAt) VALUES(?,?)')
      .run(normalized, new Date().toISOString());
    this.store.db
      .prepare(
        'INSERT INTO saby_media(key,url,original,optimized,etag,modified) VALUES(?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET original=excluded.original,optimized=excluded.optimized,etag=excluded.etag,modified=excluded.modified,ai_path=CASE WHEN optimized=excluded.optimized THEN ai_path ELSE NULL END',
      )
      .run(
        key,
        url,
        original,
        normalized,
        response.etag ?? null,
        response.lastModified ?? null,
      );
  }
  private async atomicMedia(target: string, bytes: Buffer) {
    const filename = path.join(this.store.directory, target.slice(1));
    try {
      await access(filename);
      return;
    } catch {}
    await mkdir(path.dirname(filename), { recursive: true });
    const temporary = `${filename}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
      await rename(temporary, filename);
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }
  private async segment(key: string, c: SabyConfig) {
    const media = this.store.db
      .prepare('SELECT * FROM saby_media WHERE key=?')
      .get(key) as MediaRow | undefined;
    if (!media || media.ai_path) return;
    const original = await readFile(
      path.join(this.store.directory, media.optimized.slice(1)),
    );
    const output = await this.ml.process(original);
    const warnings = [...(this.ml.qualityWarnings ?? [])];
    let optimized: Buffer;
    try {
      const result = await checkedMask(output, warnings, original);
      const meta = await sharp(result, {
        limitInputPixels: 16000000,
      }).metadata();
      if (meta.format !== 'webp') throw new Error('Invalid format');
      // Both the local model and checkedMask already produce WebP.
      // Keep the repaired RGB and alpha intact across syncs.
      optimized = result;
    } catch {
      throw new SabyError('invalid_image');
    }
    const target = `/uploads/${randomUUID()}-a3.webp`;
    await this.atomicMedia(target, optimized);
    this.store.db
      .prepare('INSERT INTO media(path,createdAt) VALUES(?,?)')
      .run(target, new Date().toISOString());
    this.store.db
      .prepare(
        "INSERT INTO image_variants(path,source,background) VALUES(?,?,'stone')",
      )
      .run(target, media.optimized);
    this.store.db
      .prepare(
        'INSERT INTO photo_processing(path,cleanup,warnings) VALUES(?,?,?)',
      )
      .run(target, 0.4, JSON.stringify(warnings));
    this.store.db
      .prepare('UPDATE saby_media SET ai_path=? WHERE key=?')
      .run(target, key);
  }
  private archive(run: string) {
    const groups = this.store.db
      .prepare(
        'SELECT key,product_id FROM saby_groups WHERE product_id IS NOT NULL',
      )
      .all() as { key: string; product_id: string }[];
    const absent = groups.filter(
      (group) =>
        !this.store.db
          .prepare('SELECT 1 FROM saby_items WHERE group_key=? AND seen_run=?')
          .get(group.key, run),
    );
    if (absent.length > groups.length / 2) {
      this.store.db
        .prepare('UPDATE saby_meta SET error=? WHERE id=?')
        .run('mass_archive_requires_review', run);
      return;
    }
    for (const row of absent) {
      this.store.db
        .prepare('UPDATE saby_groups SET archived=1 WHERE key=?')
        .run(row.key);
      const p = this.store.get(row.product_id);
      if (p) this.store.write({ ...p, published: false }, p.id, p.version);
    }
    this.store.db
      .prepare(
        'UPDATE saby_groups SET archived=0 WHERE key IN (SELECT group_key FROM saby_items WHERE seen_run=?)',
      )
      .run(run);
  }
}
function countsForRun(store: Store, id: string) {
  return Number(
    (
      store.db
        .prepare('SELECT COUNT(*) n FROM saby_stage WHERE run_id=?')
        .get(id) as { n: number }
    ).n,
  );
}
