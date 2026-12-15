// Run on VPS: npx tsx scripts/diagnose-saby.ts
// Read-only API calls. Never prints credentials, tokens, image URLs or response bodies.
import { fileURLToPath } from 'node:url';
import type { z } from 'zod';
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

const knownFields = new Set([
  'id',
  'externalId',
  'name',
  'article',
  'nomNumber',
  'cost',
  'balance',
  'images',
  'attributes',
  'barcodes',
  'hierarchicalId',
  'hierarchicalParent',
  'isParent',
  'published',
  'isKit',
  'modifiers',
  'description',
  'description_simple',
  'indexNumber',
  'short_code',
  'tru_code',
  'unit',
]);
function valueType(value: unknown): string {
  return value === null
    ? 'null'
    : Array.isArray(value)
      ? 'array'
      : typeof value === 'number' && Number.isInteger(value)
        ? 'integer'
        : typeof value;
}
export function validationDetails(input: unknown, issues: z.core.$ZodIssue[]) {
  return issues.map((issue) => {
    let actual = input;
    for (const key of issue.path) {
      actual =
        actual && typeof actual === 'object' && Object.hasOwn(actual, key)
          ? (actual as Record<PropertyKey, unknown>)[key]
          : undefined;
    }
    const expected =
      'expected' in issue
        ? String(issue.expected)
        : issue.path[0] === 'externalId'
          ? 'UUID string for product'
          : issue.code === 'invalid_format'
            ? 'valid string format'
            : 'value satisfying schema constraint';
    return {
      path: issue.path.map((key) =>
        typeof key === 'number'
          ? key
          : knownFields.has(String(key))
            ? String(key)
            : 'field_' + digest(String(key)).slice(0, 8),
      ),
      code: issue.code,
      expected,
      actual: valueType(actual),
    };
  });
}
export async function diagnoseSaby(
  client: Pick<SabyClient, 'authorize' | 'get' | 'photo'>,
  emit: (value: unknown) => void = (value) =>
    console.log(JSON.stringify(value)),
) {
  let errors = 0;
  const report = (value: unknown) => {
    errors++;
    if (errors <= 1000) emit(value);
  };
  const failure = (error: unknown) =>
    error instanceof SabyError
      ? error.code
      : error instanceof SyntaxError
        ? 'invalid_json'
        : error instanceof TypeError
          ? 'local_type_error'
          : 'local_operation_error';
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
        try {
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
          const list = rows(body, 'catalogue', config);
          const hash = digest(list);
          if (list.length && pageHashes.has(hash))
            throw new SabyError('repeated_page');
          pageHashes.add(hash);
          const ids: number[] = [];
          for (const [record, raw] of list.entries()) {
            // Discover safe folder references even if another field is invalid.
            const folderRef = raw as {
              isParent?: unknown;
              hierarchicalId?: unknown;
            } | null;
            if (
              folderRef?.isParent === true &&
              typeof folderRef.hierarchicalId === 'number' &&
              Number.isSafeInteger(folderRef.hierarchicalId) &&
              !folders.has(folderRef.hierarchicalId)
            ) {
              folders.add(folderRef.hierarchicalId);
              pending.push(folderRef.hierarchicalId);
            }
            const parsed = catalogueRecord.safeParse(raw);
            if (!parsed.success) {
              report({
                error: 'catalogue_validation',
                scope: pending.indexOf(folder),
                page,
                record,
                issues: validationDetails(raw, parsed.error.issues),
              });
              continue;
            }
            const item = parsed.data;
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
            if (!item.externalId) {
              report({ error: 'external_id_missing', page, record });
              continue;
            }
            if (seen.has(item.id)) {
              if (seen.get(item.id) !== item.externalId)
                report({ error: 'identity_conflict', page, record });
              duplicates++;
              continue;
            }
            if (external.has(item.externalId)) {
              report({ error: 'external_id_duplicate', page, record });
              continue;
            }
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
          for (let offset = 0; offset < ids.length; offset += 25) {
            const batch = ids.slice(offset, offset + 25);
            try {
              const balances = rows(
                await client.get(
                  'balances',
                  { nomenclatures: batch, companies: [259], warehouses: [291] },
                  config,
                ),
                'balances',
                config,
              ) as { nomenclature: number; balance: number }[];
              for (const id of batch) {
                const values = balances.filter((v) => v.nomenclature === id);
                if (values.length !== 1 || !Number.isFinite(values[0].balance))
                  unknown++;
                else if (values[0].balance > 0) positive++;
                else if (values[0].balance === 0) zero++;
                else unknown++;
              }
            } catch (error) {
              unknown += batch.length;
              report({ error: failure(error), endpoint: 'balances', page });
            }
          }
          if (!hasMore(body, 'catalogue', config)) break;
          if (!list.length || page === 4000)
            throw new SabyError('pagination_incomplete');
        } catch (error) {
          report({
            error: failure(error),
            endpoint: 'catalogue',
            scope: pending.indexOf(folder),
            page,
            incomplete: true,
          });
          break;
        }
      }
    }
    emit({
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
      errors,
      suppressedErrors: Math.max(0, errors - 1000),
    });
    return errors || unknown || photoFailures ? 2 : 0;
  } catch (error) {
    report({
      error: failure(error),
      pages,
      products: seen.size,
      incomplete: true,
    });
    return 1;
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = await diagnoseSaby(
    new SabyClient('/etc/vitrina/saby.json'),
  );
}
