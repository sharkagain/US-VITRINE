import type { Store } from './database';
import { cleanProductName } from './product-name';
import {
  cleanedBrand,
  normalizedFolder,
  suggestCategory,
  titleCaseUS,
  unknownCategory,
} from '../shared/merchandise';
import type { StoreSettings } from '../shared/store';

const prefix = 'category-by-title:';
export function preparedName(raw: string) {
  return titleCaseUS(cleanProductName(raw));
}

export function categoryHints(store: Store): Record<string, string> {
  return Object.fromEntries(
    store.db
      .prepare(
        "SELECT key,value FROM settings WHERE key GLOB 'category-by-title:*' AND value<>''",
      )
      .all()
      .map((row) => [String(row.key).slice(prefix.length), String(row.value)]),
  );
}
export function rememberCategory(store: Store, name: string, category: string) {
  if (category !== unknownCategory && name.length >= 4)
    store.setSetting(prefix + preparedName(name), category);
}
export function importedFields(
  store: Store,
  raw: string,
  brand: string,
  folder: string,
  settings?: StoreSettings,
) {
  const name = preparedName(raw);
  const known = store.setting(prefix + name);
  const category =
    known ||
    (settings?.categoryMapping &&
    Object.hasOwn(settings.categoryMapping, folder)
      ? folder
      : suggestCategory(name, folder));
  return { name, brand: cleanedBrand(brand, name), category };
}

// Apply on server startup only, after the release backup. Do not write during backup/restore.
export function prepareCatalogue(store: Store, settings: StoreSettings) {
  const flag = 'catalogue_names_and_categories_1';
  if (store.setting(flag)) return;
  store.transaction(() => {
    if (store.setting(flag)) return;
    const locked = new Set(
      store.db
        .prepare(
          'SELECT product_id FROM saby_groups WHERE local_presentation=1',
        )
        .all()
        .map((row) => row.product_id),
    );
    const update = store.db.prepare(
      "UPDATE products SET data=? WHERE id=? AND json_extract(data,'$.version')=?",
    );
    const clear = store.db.prepare(
      "UPDATE saby_groups SET issue=NULL WHERE product_id=? AND issue='category_unresolved'",
    );
    let changed = 0;
    for (const p of store.list()) {
      if (p.isDemo || p.archivedAt) continue;
      const fields = importedFields(
        store,
        p.name,
        p.brand,
        p.category,
        settings,
      );
      const old = p.category.trim();
      // Respect explicit employee choices, custom tags and the store owner's mapping.
      const keep =
        old &&
        old !== unknownCategory &&
        (locked.has(p.id) ||
          (!normalizedFolder(old) &&
            !/^(?:adidas|nike|товары|прочее|разное)$/iu.test(old)));
      if (keep || (fields.category === unknownCategory && p.published))
        fields.category = p.category;
      if (
        p.name === fields.name &&
        p.category === fields.category &&
        p.brand === fields.brand
      )
        continue;
      const next = {
        ...p,
        ...fields,
        version: p.version + 1,
        updatedAt: new Date().toISOString(),
      };
      if (!update.run(JSON.stringify(next), p.id, p.version).changes)
        throw Error('Карточка изменилась во время обновления');
      if (fields.category !== unknownCategory) clear.run(p.id);
      store.addTag('categories', fields.category);
      store.addTag('brands', fields.brand);
      store.audit(
        { id: 0, first_name: 'Каталог' },
        'auto-catalogue-v1',
        p.id,
        p,
      );
      changed++;
    }
    store.setSetting(flag, JSON.stringify({ changed }));
  });
}
