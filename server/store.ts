import type { Express, RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { User } from '../shared/types';
import { z } from 'zod';
import type { Store } from './database';
import {
  normalizeStoreSettings,
  type StoreCollection,
  type StoreSettings,
} from '../shared/store';

const publicLink = z
  .string()
  .max(512)
  .refine((value) => {
    if (value === '') return true;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch {
      return false;
    }
  }, 'Требуется HTTPS-ссылка');
const short = z.string().trim().max(120);
const copy = z.string().trim().max(500);
const settings = z
  .object({
    city: short.optional(),
    address: short.optional(),
    yandexUrl: publicLink.optional(),
    gisUrl: publicLink.optional(),
    about: copy.optional(),
    hours: short.optional(),
    fitting: copy.optional(),
    delivery: copy.optional(),
    payment: copy.optional(),
    returns: copy.optional(),
    reviewsUrl: publicLink.optional(),
    telegramUrl: publicLink.optional(),
    vkUrl: publicLink.optional(),
    orderText: copy.optional(),
    categoryMapping: z
      .record(
        z.string().trim().min(1).max(120),
        z.object({
          group: z.enum(['Одежда', 'Обувь', 'Аксессуары']),
          type: short.optional(),
          sizeGroup: z.enum(['top', 'bottom', 'shoes']).optional(),
        }),
      )
      .optional(),
    sectionOrder: z.array(short).max(125).optional(),
    newProductIds: z.array(z.string().min(1).max(160)).max(500).optional(),
  })
  .strict();
const collectionInput = z
  .object({
    title: short.min(1),
    productIds: z.array(z.string().min(1).max(160)).min(1).max(100),
    coverProductId: z.string().max(160).optional(),
    published: z.boolean(),
    version: z.number().int().min(0),
  })
  .strict();

const settingsKey = 'store_v3';
const collectionsKey = 'collections_v3';
function jsonValue<T>(store: Store, key: string, fallback: T): T {
  try {
    return JSON.parse(store.setting(key)) as T;
  } catch {
    return fallback;
  }
}
function settingsState(store: Store) {
  return jsonValue<{ value: StoreSettings; version: number }>(
    store,
    settingsKey,
    { value: {}, version: 0 },
  );
}
export function readStoreSettings(store: Store) {
  return normalizeStoreSettings(settingsState(store).value);
}
function getCollections(store: Store) {
  return jsonValue<StoreCollection[]>(store, collectionsKey, []);
}
export function getPublicCollection(store: Store, id: string) {
  const match = getCollections(store).find(
    (collection) => collection.id === id && collection.published,
  );
  if (!match) return null;
  const products = match.productIds.flatMap((id) => {
    const product = store.get(id);
    return product?.published &&
      !product.isDemo &&
      product.availability === 'available'
      ? [product]
      : [];
  });
  const coverProductId = products.find(
    (product) => product.id === match.coverProductId,
  )?.id;
  return { id: match.id, title: match.title, products, coverProductId };
}

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

export function mountStoreRoutes(
  app: Express,
  store: Store,
  config: { publicUrl: string },
  ownerOnly: RequestHandler,
) {
  app.get('/api/collections/:id', (req, res) => {
    const collection = getPublicCollection(store, req.params.id);
    if (!collection)
      return res.status(404).json({ error: 'Подборка недоступна' });
    return res.json({ collection });
  });
  app.get('/c/:id', async (req, res) => {
    const collection = getPublicCollection(store, req.params.id);
    const html = await readFile(resolve('dist/index.html'), 'utf8');
    res.set('Cache-Control', 'no-store');
    if (!collection) {
      res.set('X-Robots-Tag', 'noindex, nofollow');
      return res.status(404).type('html').send(html);
    }
    const base = config.publicUrl.replace(/\/$/, '');
    const canonical = escapeHtml(
      base + '/c/' + encodeURIComponent(collection.id),
    );
    const title = escapeHtml(collection.title + ' · ВИТРИНА US?');
    const cover =
      collection.products.find((p) => p.id === collection.coverProductId) ??
      collection.products[0];
    const imagePath = cover?.images[0];
    const image =
      imagePath && /^\/(?!\/)[a-zA-Z0-9._/-]+$/.test(imagePath)
        ? '<meta property="og:image" content="' +
          escapeHtml(base + imagePath) +
          '">'
        : '';
    const head =
      '<link rel="canonical" href="' +
      canonical +
      '">' +
      '<meta property="og:url" content="' +
      canonical +
      '">' +
      '<meta property="og:type" content="website">' +
      '<meta property="og:title" content="' +
      title +
      '">' +
      image;
    return res
      .type('html')
      .send(html.replace('</head>', () => head + '</head>'));
  });
  app.get('/api/admin/store', ownerOnly, (_req, res) => {
    const state = settingsState(store);
    res.json({
      ...state,
      value: normalizeStoreSettings(state.value),
      collections: getCollections(store),
      baseUrl: config.publicUrl.replace(/\/$/, ''),
    });
  });
  app.put('/api/admin/store', ownerOnly, (req, res) => {
    const { value, version } = z
      .object({ value: settings, version: z.number().int().min(0) })
      .parse(req.body);
    if (version !== settingsState(store).version) {
      return res.status(409).json({
        error:
          'Настройки уже изменены другим сотрудником. Сверьте изменения перед повторным сохранением.',
      });
    }
    const next = { value, version: version + 1 };
    store.setSetting(settingsKey, JSON.stringify(next));
    const actor = (req as typeof req & { identity?: { user: User } }).identity
      ?.user;
    if (actor)
      store.audit(actor, 'store-settings', settingsKey + ':' + version);
    return res.json(next);
  });
  app.post('/api/admin/store/collections', ownerOnly, (req, res) => {
    const { id, createKey, ...body } = z
      .object({ id: z.uuid().optional(), createKey: z.uuid().optional() })
      .passthrough()
      .parse(req.body);
    const input = collectionInput.parse(body);
    const collections = getCollections(store);
    const current = collections.find((entry) => entry.id === id);
    const productIds = [...new Set(input.productIds)];
    const previousCreate =
      !id && createKey
        ? collections.find((entry) => entry.id === createKey)
        : undefined;
    if (previousCreate) {
      if (
        previousCreate.version === 1 &&
        input.version === 0 &&
        previousCreate.title === input.title &&
        previousCreate.published === input.published &&
        previousCreate.coverProductId === input.coverProductId &&
        JSON.stringify(previousCreate.productIds) === JSON.stringify(productIds)
      ) {
        return res.json({ collection: previousCreate });
      }
      return res.status(409).json({
        error: 'Сохранение уже обработано. Обновите список подборок.',
      });
    }
    if (input.version !== (current?.version ?? 0) || (id && !current)) {
      return res.status(409).json({
        error:
          'Подборка уже изменена. Сверьте изменения перед повторным сохранением.',
      });
    }
    if (!current && collections.length >= 250)
      return res.status(409).json({ error: 'Достигнут предел числа подборок' });
    const products = productIds.map((id) => store.get(id));
    if (
      products.some(
        (product) => !product || product.isDemo || product.archivedAt,
      )
    ) {
      return res.status(400).json({
        error: 'В подборке могут быть только существующие товары магазина',
      });
    }
    if (
      input.published &&
      !products.some(
        (product) => product?.published && product.availability === 'available',
      )
    ) {
      return res
        .status(400)
        .json({ error: 'Для публикации нужен хотя бы один доступный товар' });
    }
    if (input.coverProductId && !productIds.includes(input.coverProductId)) {
      return res
        .status(400)
        .json({ error: 'Обложка должна быть из этой подборки' });
    }
    const next = {
      ...input,
      productIds,
      id: current?.id ?? createKey ?? randomUUID(),
      version: input.version + 1,
    };
    store.setSetting(
      collectionsKey,
      JSON.stringify(
        current
          ? collections.map((c) => (c.id === next.id ? next : c))
          : [...collections, next],
      ),
    );
    const actor = (req as typeof req & { identity?: { user: User } }).identity
      ?.user;
    if (actor)
      store.audit(actor, 'store-collection', next.id + ':' + input.version);
    return res.json({ collection: next });
  });
}
