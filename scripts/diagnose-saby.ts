// Run on VPS: npx tsx scripts/diagnose-saby.ts
// Read-only API calls. Never prints credentials, tokens, image URLs or response bodies.
import { SabyClient } from '../server/saby/client';
import {
  catalogueRecord,
  cataloguePrice,
  defaultConfig,
  rows,
  hasMore,
  imageUrl,
  digest,
  SabyError,
} from '../server/saby/contracts';
const client = new SabyClient('/etc/vitrina/saby.json');
const config = defaultConfig();
config.imageAuth = 'sbis-token';
const seen = new Map<number, string>();
const photoSeen = new Set<string>();
let anonymousPhotos = 0,
  authenticatedPhotos = 0;
const external = new Set<string>();
const folders = new Set<number>();
const pending: (number | null)[] = [null];
let pages = 0,
  positive = 0,
  zero = 0,
  unknown = 0,
  photos = 0,
  photoFailures = 0;
let missingPrices = 0;
let minPrice = Infinity,
  maxPrice = 0,
  fractionalPrices = 0,
  duplicates = 0;
try {
  await client.authorize();
  const companies = rows(
    await client.get('companies', {}, config),
    'companies',
    config,
  );
  if (!companies.some((v) => (v as { companyId: number }).companyId === 259))
    throw new SabyError('company_259_missing');
  const warehouses = rows(
    await client.get('warehouses', { companyId: 259 }, config),
    'warehouses',
    config,
  );
  if (!warehouses.some((v) => (v as { id: number }).id === 291))
    throw new SabyError('warehouse_291_missing');
  for (const folder of pending) {
    const pageHashes = new Set<string>();
    for (let page = 0; page <= 4000; page++) {
      const body = await client.get(
        'catalogue',
        {
          page,
          pageSize: 25,
          withBarcode: true,
          ...(folder === null ? {} : { folder }),
        },
        config,
      );
      pages++;
      const list = rows(body, 'catalogue', config).map((v) =>
        catalogueRecord.parse(v),
      );
      const hash = digest(list);
      if (list.length && pageHashes.has(hash))
        throw new SabyError('repeated_page');
      pageHashes.add(hash);
      const ids: number[] = [];
      for (const item of list) {
        if (item.isParent) {
          if (
            item.hierarchicalId !== undefined &&
            !folders.has(item.hierarchicalId)
          ) {
            folders.add(item.hierarchicalId);
            pending.push(item.hierarchicalId);
          }
          continue;
        }
        if (!item.externalId) throw new SabyError('external_id_missing');
        if (seen.has(item.id)) {
          if (seen.get(item.id) !== item.externalId)
            throw new SabyError('identity_conflict');
          duplicates++;
          continue;
        }
        if (external.has(item.externalId))
          throw new SabyError('external_id_duplicate');
        seen.set(item.id, item.externalId);
        external.add(item.externalId);
        ids.push(item.id);
        const cost = cataloguePrice(item.cost, config.costUnit);
        if (cost !== null) {
          minPrice = Math.min(minPrice, cost);
          maxPrice = Math.max(maxPrice, cost);
          if (!Number.isInteger(cost)) fractionalPrices++;
        } else missingPrices++;
        // Bounded download sample; use the production downloader and its redirect/token protections.
        for (const fragment of (item.images ?? []).slice(0, 2)) {
          if (photos + photoFailures >= 10) break;
          if (photoSeen.has(fragment)) continue;
          photoSeen.add(fragment);
          try {
            const url = imageUrl(fragment);
            let result;
            try {
              result = await client.photo(url, {
                ...config,
                imageAuth: 'none',
              });
              anonymousPhotos++;
            } catch {
              result = await client.photo(url, config);
              authenticatedPhotos++;
            }
            if (!result.bytes.length) throw Error();
            photos++;
          } catch {
            photoFailures++;
          }
        }
      }
      if (ids.length) {
        const balances = rows(
          await client.get(
            'balances',
            { nomenclatures: ids, companies: [259], warehouses: [291] },
            config,
          ),
          'balances',
          config,
        ) as { nomenclature: number; balance: number }[];
        for (const id of ids) {
          const values = balances.filter((v) => v.nomenclature === id);
          if (values.length !== 1 || !Number.isFinite(values[0].balance))
            unknown++;
          else if (values[0].balance > 0) positive++;
          else if (values[0].balance === 0) zero++;
          else unknown++;
        }
      }
      if (!hasMore(body, 'catalogue', config)) break;
      if (!list.length || page === 4000)
        throw new SabyError('pagination_incomplete');
    }
  }
  console.log(
    JSON.stringify({
      company: 259,
      warehouse: 291,
      pages,
      folders: folders.size,
      products: seen.size,
      duplicates,
      positive,
      zero,
      unknown,
      minCost: minPrice === Infinity ? null : minPrice,
      maxCost: minPrice === Infinity ? null : maxPrice,
      fractionalPrices,
      missingPrices,
      photos,
      photoFailures,
      anonymousPhotos,
      authenticatedPhotos,
      priceUnit: 'assumed rubles: compare min/max with Saby UI before release',
    }),
  );
  if (unknown || photoFailures) process.exitCode = 2;
} catch (error) {
  console.error(
    JSON.stringify({
      error:
        error instanceof SabyError ? error.code : 'contract_or_local_error',
      pages,
      products: seen.size,
    }),
  );
  process.exitCode = 1;
}
