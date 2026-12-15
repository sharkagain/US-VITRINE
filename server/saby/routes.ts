import type { Express, Request } from 'express';
import { z } from 'zod';
import { SabyError, type Endpoint } from './contracts';
import type { SabyService } from './service';
// Mounted only AFTER the application's existing staff + CSRF/origin middleware.
export function registerSaby(
  app: Express,
  saby: SabyService,
  audit: (req: Request, action: string, id: string) => void,
) {
  const base = '/api/admin/saby';
  app.get(base, (_req, res) => res.json(saby.status()));
  app.put(`${base}/config`, (req, res) => {
    const value = saby.saveConfig(req.body);
    audit(req, 'saby-config', 'settings');
    res.json(value);
  });
  app.post(`${base}/availability`, (req, res) => {
    const input = z
      .object({
        items: z
          .array(
            z
              .object({
                id: z.string().min(1),
                version: z.number().int().positive(),
              })
              .strict(),
          )
          .min(1)
          .max(500),
        action: z.enum(['confirm', 'sold']),
      })
      .strict()
      .parse(req.body);
    if (new Set(input.items.map((i) => i.id)).size !== input.items.length)
      throw new SabyError('mapping_limit');
    const result = saby.localAvailability(input.items, input.action);
    audit(req, 'saby-local-' + input.action, 'availability');
    res.json(result);
  });
  app.post(`${base}/confirm`, (req, res) => {
    const c = saby.confirmImport();
    audit(req, 'saby-confirm-import', 'settings');
    res.json(c);
  });
  app.post(`${base}/connect`, async (_req, res) =>
    res.json(await saby.check()),
  );
  app.post(`${base}/probe`, async (req, res) => {
    const { endpoint, externalId, page, selector, nomenclatures } = z
      .object({
        endpoint: z.enum([
          'points',
          'prices',
          'catalogue',
          'companies',
          'warehouses',
          'balances',
          'detail',
        ]),
        externalId: z.string().uuid().optional(),
        nomenclatures: z
          .array(z.number().int().safe())
          .min(1)
          .max(25)
          .optional(),
        page: z.number().int().min(0).max(10000).optional(),
        selector: z
          .string()
          .regex(/^[a-f0-9]{20}$/)
          .optional(),
      })
      .strict()
      .parse(req.body);
    if (selector) saby.chooseArray(endpoint, selector);
    const c = saby.config(),
      params: Record<string, string | number | boolean | number[]> = {};
    if (['points', 'prices', 'catalogue'].includes(endpoint)) {
      if (page === undefined && c.firstPage === null)
        throw new SabyError('configuration_first_page');
      params.page = page ?? c.firstPage!;
      params.pageSize = 25;
    }
    if (endpoint === 'points')
      Object.assign(params, { product: 'retail', withPrices: true });
    if (endpoint === 'prices') {
      if (c.pointId === null) throw new SabyError('configuration_point');
      params.pointId = c.pointId;
    }
    if (endpoint === 'prices')
      params.actualDate = new Date().toISOString().slice(0, 10);
    if (endpoint === 'catalogue') {
      Object.assign(params, {
        ...(c.catalogueMode === 'price-list' &&
        c.pointId !== null &&
        c.priceListId !== null
          ? { pointId: c.pointId, priceListId: c.priceListId }
          : {}),
        withBarcode: true,
        ...(c.pagination === 'cursor' ? { order: 'after' } : {}),
      });
      if (c.folder !== null) params.folder = c.folder;
    }
    if (endpoint === 'warehouses') {
      if (c.companyId === null) throw new SabyError('configuration_company');
      params.companyId = c.companyId;
    }
    if (endpoint === 'balances') {
      if (c.companyId === null || c.warehouseId === null)
        throw new SabyError('configuration_incomplete');
      Object.assign(params, {
        nomenclatures:
          nomenclatures ??
          (() => {
            throw new SabyError('configuration_nomenclatures');
          })(),
        companies: [c.companyId],
        warehouses: [c.warehouseId],
      });
    }
    const result = await saby.probe(endpoint as Endpoint, params, externalId);
    res.json(result);
  });
  app.post(`${base}/runs`, (req, res) => {
    const { intent, confirm } = z
      .object({
        intent: z.enum(['preview', 'test', 'full', 'stock', 'prices']),
        confirm: z.boolean().default(false),
      })
      .strict()
      .parse(req.body);
    const id = saby.begin(intent, confirm);
    audit(req, 'saby-run', id);
    res.status(202).json({ id });
  });
  app.post(`${base}/runs/:id`, (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { action } = z
      .object({ action: z.enum(['pause', 'resume', 'cancel', 'retry']) })
      .strict()
      .parse(req.body);
    if (action === 'pause') saby.queue.pause(id);
    if (action === 'resume') saby.queue.resume(id);
    if (action === 'cancel') {
      saby.queue.cancel(id);
      const meta = saby.store.db
        .prepare('SELECT intent FROM saby_meta WHERE id=?')
        .get(id) as { intent: string } | undefined;
      if (meta && meta.intent !== 'media')
        for (const run of saby.store.db
          .prepare(
            "SELECT id FROM saby_runs WHERE scope='saby-media' AND status IN ('running','paused')",
          )
          .all() as { id: string }[])
          saby.queue.cancel(run.id);
    }
    if (action === 'retry') {
      saby.retryRun(id);
    }
    audit(req, `saby-${action}`, id);
    res.json({ ok: true });
  });
  app.get(`${base}/items`, (_req, res) => res.json(saby.sourceItems()));
  app.post(`${base}/variants`, (req, res) => {
    const { externalIds, group } = z
      .object({
        externalIds: z.array(z.string().uuid()).min(1).max(30),
        group: z.string().max(80).nullable(),
      })
      .strict()
      .parse(req.body);
    const key = saby.mapVariants(externalIds, group);
    audit(req, 'saby-variants', key);
    res.json({ key });
  });
}
