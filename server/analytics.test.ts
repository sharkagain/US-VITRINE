import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { expect, test } from 'vitest';
import {
  acceptedLeadId,
  createAnalytics,
  registerAnalytics,
} from './analytics';
import { resourceLink } from './links';
import type { OrderSnapshot, Product } from '../shared/types';

const origin = 'https://local-fixture.example.test';
const id = 'a'.repeat(64);
const product: Product = {
  id: 'fixture',
  sku: 'US-000392',
  brand: 'STONE ISLAND',
  stock: { L: 1, M: 0 },
  published: true,
  isDemo: false,
  name: 'Свитшот',
  category: 'Одежда',
  price: 1000,
  sizes: ['L', 'M'],
  hasSizes: true,
  images: [],
  availability: 'available',
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  version: 1,
};
const snapshot = { id, isDemo: false } as OrderSnapshot;

test('статистика не меняет версию базы, не хранит ссылки и не дублирует заявку/продажу', () => {
  const db = new DatabaseSync(':memory:');
  try {
    let time = Date.now();
    db.exec(
      "PRAGMA user_version=3; CREATE TABLE settings(key TEXT, value TEXT); INSERT INTO settings VALUES ('winter_snow','0');",
    );
    const analytics = createAnalytics(db, () => time);
    expect(analytics.recordSnapshot(id, 'qr')).toBe(true);
    expect(analytics.recordSnapshot(id, 'qr')).toBe(false);
    expect(analytics.record('click', 'manager_click', 'qr')).toBe(true);
    expect(analytics.report(7).totals).toEqual({
      cart_snapshot: 1,
      manager_click: 1,
    });
    expect(analytics.recordAcceptedLead(id)).toBe(true);
    expect(analytics.recordAcceptedLead(id)).toBe(false);
    expect(analytics.recordSale('sale-fixture', product, 'L')).toBe(true);
    expect(analytics.recordSale('sale-fixture', product, 'L')).toBe(false);
    expect(
      analytics.recordSale('demo-sale', { ...product, isDemo: true }, 'L'),
    ).toBe(false);
    expect(analytics.report(30)).toMatchObject({
      totals: { cart_snapshot: 1, manager_click: 1, lead_accepted: 1, sale: 1 },
      brands: [{ value: 'STONE ISLAND', count: 1 }],
      sizes: [{ value: 'L', count: 1 }],
      sources: expect.arrayContaining([
        { source: 'qr', kind: 'lead_accepted', count: 1 },
      ]),
    });
    expect(
      JSON.stringify(db.prepare('SELECT * FROM analytics_events').all()),
    ).not.toContain(id);
    expect(db.prepare('PRAGMA user_version').get()).toEqual({
      user_version: 3,
    });
    expect(db.prepare('SELECT value FROM settings').get()).toEqual({
      value: '0',
    });
    time += 91 * 86_400_000;
    expect(createAnalytics(db, () => time).report(90).totals).toEqual({});
    expect(db.prepare('SELECT count(*) n FROM analytics_events').get()).toEqual(
      { n: 0 },
    );
  } finally {
    db.close();
  }
});

test('API не принимает демо, сотрудников, скрытые карточки, нулевой размер или произвольный поисковый текст', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const analytics = createAnalytics(db);
    const app = express();
    app.use(express.json());
    app.use('/api/admin', (req, res, next) => {
      if (!req.get('x-staff')) return res.sendStatus(401);
      next();
    });
    app.use('/api/admin/analytics', (req, res, next) => {
      if (req.get('x-staff') !== 'owner') return res.sendStatus(403);
      next();
    });
    registerAnalytics(app, {
      analytics,
      origin,
      isStaff: (req) => Boolean(req.get('x-staff')),
      findPublicProduct: (value) =>
        value === 'draft'
          ? { ...product, published: false }
          : value === 'demo'
            ? { ...product, isDemo: true }
            : value === product.id
              ? product
              : undefined,
      findSnapshot: (value) => (value === id ? snapshot : undefined),
    });
    const http = request(app);
    const send = (payload: Record<string, unknown>, staff?: string) =>
      http
        .post('/api/analytics/events')
        .set('origin', origin)
        .set('x-staff', staff ?? '')
        .send({
          eventId: randomUUID(),
          mode: 'commercial',
          source: 'telegram',
          kind: 'catalog_view',
          ...payload,
        });
    const eventId = randomUUID();
    await send({ eventId }).expect(204);
    await send({ eventId }).expect(204);
    await send({ mode: 'demo' }).expect(400);
    await send({}, 'owner').expect(204);
    await send({ kind: 'product_view', productId: 'draft' }).expect(204);
    await send({ kind: 'product_view', productId: 'demo' }).expect(204);
    await send({ kind: 'product_view', productId: product.id }).expect(204);
    await send({ kind: 'cart_add', productId: product.id, size: 'M' }).expect(
      204,
    );
    await send({ kind: 'cart_add', productId: product.id, size: 'L' }).expect(
      204,
    );
    await send({ kind: 'search_empty', query: 'sensitive search' }).expect(400);
    await send({ kind: 'search_empty' }).expect(204);
    await http.get('/api/admin/analytics').expect(401);
    await http.get('/api/admin/analytics').set('x-staff', 'seller').expect(403);
    await http
      .post('/api/admin/accepted-leads')
      .set('x-staff', 'seller')
      .send({ reference: 'not found' })
      .expect(404);
    await http
      .post('/api/admin/accepted-leads')
      .set('x-staff', 'seller')
      .send({ reference: resourceLink(origin, 'test_bot', 'order', id) })
      .expect(200, { created: true });
    await http
      .post('/api/admin/accepted-leads')
      .set('x-staff', 'seller')
      .send({ reference: id })
      .expect(200, { created: false });
    const report = await http
      .get('/api/admin/analytics?days=7')
      .set('x-staff', 'owner')
      .expect(200);
    expect(report.body).toMatchObject({
      days: 7,
      totals: {
        catalog_view: 1,
        cart_add: 1,
        lead_accepted: 1,
        product_view: 1,
        search_empty: 1,
      },
      products: [{ value: 'US-000392', count: 1 }],
    });
    expect(report.body.totals.cart_snapshot).toBeUndefined();
    expect(report.body.totals.sale).toBeUndefined();
    expect(acceptedLeadId(resourceLink(origin, undefined, 'order', id))).toBe(
      id,
    );
  } finally {
    db.close();
  }
});
