import { createHash, createHmac } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { type Express, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import {
  analyticsSources,
  buyerEventKinds,
  type AnalyticsDays,
  type AnalyticsKind,
  type AnalyticsReport,
  type AnalyticsSource,
} from '../shared/analytics';
import type { OrderSnapshot, Product } from '../shared/types';

const day = 86_400_000;
const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const validSnapshotId = /^[a-f0-9]{64}$/;
export function acceptedLeadId(value: string) {
  const clean = value.trim();
  if (validSnapshotId.test(clean)) return clean;
  try {
    const url = new URL(clean);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
    const direct = url.searchParams.get('order');
    if (direct && validSnapshotId.test(direct)) return direct;
    if (url.hostname !== 't.me') return;
    const payload = url.searchParams.get('startapp');
    if (!payload || !/^o_[A-Za-z0-9_-]{1,100}$/.test(payload)) return;
    const unpacked = Buffer.from(payload.slice(2), 'base64url').toString(
      'utf8',
    );
    if (validSnapshotId.test(unpacked)) return unpacked;
  } catch {
    // Invalid input is rejected with a generic error; don't retain the URL.
  }
}

const buyerInput = z
  .object({
    eventId: z.string().uuid(),
    kind: z.enum(buyerEventKinds),
    mode: z.literal('commercial'),
    source: z.enum(analyticsSources),
    productId: z.string().min(1).max(100).optional(),
    size: z.string().min(1).max(60).optional(),
  })
  .strict();

type ViewKind = 'catalog_view' | 'product_view';
export function createAnalytics(
  db: DatabaseSync,
  viewSecret: string,
  now = Date.now,
) {
  // Additive and backward-compatible with v3. No customer data or raw order IDs.
  db.exec(`CREATE TABLE IF NOT EXISTS analytics_events (
    event_key TEXT PRIMARY KEY, created_at INTEGER NOT NULL,
    kind TEXT NOT NULL, source TEXT NOT NULL, brand TEXT, size TEXT, sku TEXT
  );
  CREATE INDEX IF NOT EXISTS analytics_by_time ON analytics_events(created_at);
  CREATE TABLE IF NOT EXISTS analytics_unique_views (
    view_key TEXT PRIMARY KEY, visited_at INTEGER NOT NULL,
    kind TEXT NOT NULL, source TEXT NOT NULL, sku TEXT
  );
  CREATE INDEX IF NOT EXISTS analytics_unique_by_time ON analytics_unique_views(visited_at);`);
  const updateView = db.prepare(`INSERT INTO analytics_unique_views
    (view_key,visited_at,kind,source,sku) VALUES (?,?,?,?,?)
    ON CONFLICT(view_key) DO UPDATE SET visited_at=excluded.visited_at,
      source=excluded.source,sku=excluded.sku
    WHERE excluded.visited_at >= analytics_unique_views.visited_at`);
  const viewKey = createHmac('sha256', viewSecret)
    .update('vitrina:analytics:unique:v1')
    .digest();
  const reportRows = `SELECT kind, source FROM analytics_events
        WHERE created_at >= ? AND kind NOT IN ('catalog_view','product_view')
      UNION ALL SELECT kind, source FROM analytics_unique_views WHERE visited_at >= ?`;
  const insert = db.prepare(`INSERT OR IGNORE INTO analytics_events
    (event_key,created_at,kind,source,brand,size,sku) VALUES(?,?,?,?,?,?,?)`);
  let nextPurge = 0;
  function purge() {
    const time = now();
    if (time < nextPurge) return;
    db.prepare('DELETE FROM analytics_events WHERE created_at < ?').run(
      time - 90 * day,
    );
    db.prepare('DELETE FROM analytics_unique_views WHERE visited_at < ?').run(
      time - 90 * day,
    );
    nextPurge = time + day;
  }
  purge();
  function record(
    key: string,
    kind: AnalyticsKind,
    source: AnalyticsSource,
    brand?: string,
    size?: string,
    sku?: string,
  ) {
    purge();
    return (
      insert.run(
        digest(`${kind}:${key}`),
        now(),
        kind,
        source,
        brand ?? null,
        size ?? null,
        sku ?? null,
      ).changes > 0
    );
  }
  function recordVerifiedView(
    account: number,
    kind: ViewKind,
    source: AnalyticsSource,
    product?: Product,
  ) {
    if (
      !Number.isSafeInteger(account) ||
      account <= 0 ||
      (kind === 'product_view' && !product)
    )
      return;
    const productId = kind === 'product_view' ? product!.id : null;
    const key = createHmac('sha256', viewKey)
      .update(JSON.stringify([kind, productId, account]))
      .digest('hex');
    purge();
    updateView.run(key, now(), kind, source, productId ? product!.sku : null);
  }
  function report(days: AnalyticsDays): AnalyticsReport {
    purge();
    const cutoff = now() - days * day;
    const totals = Object.fromEntries(
      db
        .prepare(
          `SELECT kind, COUNT(*) AS count FROM (${reportRows}) GROUP BY kind`,
        )
        .all(cutoff, cutoff)
        .map((r) => [r.kind, r.count]),
    );
    const sources = db
      .prepare(
        `SELECT source, kind, COUNT(*) AS count FROM (${reportRows})
      GROUP BY source, kind ORDER BY source,kind`,
      )
      .all(cutoff, cutoff) as AnalyticsReport['sources'];
    function top(field: 'size' | 'brand') {
      return db
        .prepare(
          `SELECT ${field} AS value, COUNT(*) AS count FROM analytics_events
        WHERE created_at >= ? AND ${field} IS NOT NULL AND ${field} <> ''
        AND kind IN ('cart_add','sale') GROUP BY ${field}
        ORDER BY count DESC,value LIMIT 10`,
        )
        .all(cutoff) as AnalyticsReport['sizes'];
    }
    const products = db
      .prepare(
        `SELECT sku AS value, COUNT(*) AS count FROM analytics_unique_views
        WHERE visited_at >= ? AND sku IS NOT NULL AND kind='product_view'
        GROUP BY sku ORDER BY count DESC,value LIMIT 10`,
      )
      .all(cutoff) as AnalyticsReport['products'];
    const legacy = db
      .prepare(
        `SELECT kind, COUNT(*) AS count FROM analytics_events
      WHERE created_at >= ? AND kind IN ('catalog_view','product_view') GROUP BY kind`,
      )
      .all(cutoff)
      .map((r) => [r.kind, r.count]);
    return {
      legacyViews: Object.fromEntries(legacy),
      days,
      totals,
      sources,
      products,
      sizes: top('size'),
      brands: top('brand'),
    };
  }
  return {
    record,
    recordVerifiedView,
    report,
    recordSnapshot(id: string, source: AnalyticsSource) {
      return record(id, 'cart_snapshot', source);
    },
    recordAcceptedLead(id: string) {
      const row = db
        .prepare('SELECT source FROM analytics_events WHERE event_key=?')
        .get(digest(`cart_snapshot:${id}`)) as
        { source: AnalyticsSource } | undefined;
      return record(id, 'lead_accepted', row?.source ?? 'direct');
    },
    recordSale(id: string, product: Product, size: string) {
      return (
        !product.isDemo && record(id, 'sale', 'direct', product.brand, size)
      );
    },
  };
}

export function registerAnalytics(
  app: Express,
  deps: {
    analytics: ReturnType<typeof createAnalytics>;
    origin: string;
    isStaff: (request: Request) => boolean;
    verifiedAccount: (request: Request) => number | undefined;
    findPublicProduct: (id: string) => Product | undefined | null;
    findSnapshot: (id: string) => OrderSnapshot | undefined | null;
  },
) {
  const { analytics } = deps;
  app.post(
    '/api/analytics/events',
    rateLimit({
      windowMs: 60_000,
      limit: 75,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
    }),
    (req, res) => {
      const origin = req.get('origin');
      if ((origin && origin !== deps.origin) || deps.isStaff(req))
        return res.sendStatus(204);
      const parsed = buyerInput.safeParse(req.body);
      if (!parsed.success)
        return res.status(400).json({ error: 'Событие не принято' });
      const { eventId, kind, source, productId, size } = parsed.data;
      const product = productId ? deps.findPublicProduct(productId) : undefined;
      if (productId && (!product?.published || product.isDemo))
        return res.sendStatus(204);
      if (
        ['product_view', 'favorite_add', 'cart_add'].includes(kind) &&
        !product
      )
        return res.sendStatus(204);
      if (size && (!product || !Object.hasOwn(product.stock, size)))
        return res.sendStatus(204);
      if (kind === 'cart_add' && (!size || !product || product.stock[size] < 1))
        return res.sendStatus(204);
      if (kind === 'catalog_view' || kind === 'product_view') {
        const account = deps.verifiedAccount(req);
        if (account !== undefined)
          analytics.recordVerifiedView(
            account,
            kind,
            source,
            product ?? undefined,
          );
        return res.sendStatus(204);
      }
      analytics.record(
        eventId,
        kind,
        source,
        product?.brand,
        size,
        product?.sku,
      );
      return res.sendStatus(204);
    },
  );
  // Install after the authenticated staff middleware and owner guard for reports.
  app.get('/api/admin/analytics', (req, res) => {
    const days = req.query.days === '7' ? 7 : req.query.days === '90' ? 90 : 30;
    res.json(analytics.report(days));
  });
  app.post('/api/admin/accepted-leads', (req, res) => {
    const parsed = z
      .object({ reference: z.string().min(1).max(500) })
      .strict()
      .safeParse(req.body);
    const id = parsed.success
      ? acceptedLeadId(parsed.data.reference)
      : undefined;
    const snapshot = id ? deps.findSnapshot(id) : undefined;
    if (!id || !snapshot || snapshot.isDemo)
      return res.status(404).json({ error: 'Действующая заявка не найдена' });
    return res.json({ created: analytics.recordAcceptedLead(id) });
  });
}
