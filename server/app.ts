import {
  appendStockSizes,
  renameStockSizes,
  splitStockTotal,
} from '../shared/stock-size-edits';
import {
  categoryHints,
  importedFields,
  prepareCatalogue,
  rememberCategory,
  preparedName,
} from './catalogue-prep';
import {
  categoryRequiresSizes,
  cleanedBrand,
  unknownCategory,
} from '../shared/merchandise';
import { readyIssue } from '../shared/review';
import { markedPhotos } from './cutout';
import { validManufacturerSku } from '../shared/media-identity';
import express, {
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import { optimizeImage } from './images';
import {
  randomBytes,
  randomUUID,
  createHash,
  timingSafeEqual,
} from 'node:crypto';
import { writeFile, unlink, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { z, ZodError } from 'zod';
import { Store } from './database';
import { createAnalytics, registerAnalytics } from './analytics';
import { analyticsSource } from '../shared/analytics';
import { publicationIssue } from '../shared/publication';
import { galleryPhotoLimit } from '../shared/photo';
import { hasFractionalRubles, money } from '../shared/money';
import { registerPhotoThumbnails } from './photo-thumbnails';
import { mountStoreRoutes, readStoreSettings } from './store';
import { registerBackground } from './background';
import { SabyClient } from './saby/client';
import { InternalU2net, SabyService } from './saby/service';
import { registerSaby } from './saby/routes';
import { SabyError } from './saby/contracts';
import {
  managerLink,
  resourceLink,
  orderMessage,
  resourcePreview,
} from './links';
import type { OrderSnapshot } from '../shared/types';
import { verifyInitData } from './auth';
import { productInput, managerSchema, quoteInput } from './schema';
import { NO_SIZE, type Product, type User } from '../shared/types';

export type Config = {
  dataDir: string;
  botToken: string;
  adminIds: number[];
  publicUrl: string;
  manager: string;
  botUsername?: string;
  braveImageSearchKey?: string;
  serperApiKey?: string;
  photoSearchProvider?: string;
  photoImportHosts?: string;
  photoAutoImport?: boolean;
  photoSpinImport?: boolean;
  buyerIllustrations?: boolean;
  adminIllustrations?: boolean;
  sabyCredentialFile?: string;
  aiServiceUrl?: string;
  aiUsageMode?: 'internal-test';
  allowDemo: boolean;
  production: boolean;
  apiRequestLimit?: number; // In-process test fixtures only; ignored in production.
  telegramAuthRequestLimit?: number; // Isolated browser fixtures only.
  seed?: Product[];
};
type AuthRequest = Request & {
  imageRunning?: boolean;
  imageRelease?: () => void;
  identity?: { user: User; csrf: string };
};
export function createApp(config: Config) {
  const store = new Store(config.dataDir),
    app = express();
  const saby = new SabyService(
    store,
    new SabyClient(config.sabyCredentialFile),
    new InternalU2net(
      config.aiUsageMode === 'internal-test' ? config.aiServiceUrl : undefined,
      () => store.setting('ai_internal_enabled', '1') === '1',
    ),
  );
  const base = config.publicUrl.replace(/\/$/, '');
  if (config.production && !base.startsWith('https://'))
    throw new Error('Production PUBLIC_URL должен использовать HTTPS');
  if (!managerSchema.safeParse(config.manager).success)
    throw new Error('Некорректный TELEGRAM_MANAGER');
  if (
    config.botUsername &&
    !/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(config.botUsername)
  )
    throw new Error('Некорректный TELEGRAM_BOT_USERNAME');
  if (config.seed && store.setting('demoSeeded') !== '1') {
    for (const p of [...config.seed].reverse()) {
      if (!store.get(p.id)) store.write({ ...p }, p.id, undefined, p.sku);
    }
    store.setSetting('demoSeeded', '1');
  }
  prepareCatalogue(store, readStoreSettings(store));
  app.disable('x-powered-by');
  // Keep old media on disk for backups and rollback, but don't expose it in the gallery.
  const galleryProduct = ({
    spin360: _spin,
    illustration360: _illustration,
    photoAngles: _angles,
    ...product
  }: Product) => product;
  app.set('trust proxy', config.production ? 1 : false);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", 'https://telegram.org'],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          mediaSrc: ["'self'", 'blob:'],
          connectSrc: ["'self'"],
          frameAncestors: [
            'https://web.telegram.org',
            'https://*.telegram.org',
          ],
          objectSrc: ["'none'"],
          upgradeInsecureRequests: config.production ? [] : null,
        },
      },
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    }),
  );
  app.use(express.json({ limit: '256kb' }));
  app.use(cookieParser());
  app.use(
    '/api',
    rateLimit({
      windowMs: 60000,
      limit: config.production ? 300 : (config.apiRequestLimit ?? 300),
      standardHeaders: 'draft-7',
      legacyHeaders: false,
    }),
  );
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  const hashToken = (value: string) =>
    createHash('sha256').update(value).digest('hex');
  function identity(req: AuthRequest, _res: Response, next: NextFunction) {
    const bearer = req.get('authorization');
    const token = bearer?.startsWith('Bearer ')
      ? bearer.slice(7)
      : req.cookies?.vitrina_session;
    if (typeof token === 'string' && token.length === 64) {
      const row = store.db
        .prepare('SELECT user,csrf FROM sessions WHERE token=? AND expires>?')
        .get(hashToken(token), Date.now()) as
        { user: string; csrf: string } | undefined;
      if (row) req.identity = { user: JSON.parse(row.user), csrf: row.csrf };
    }
    next();
  }
  app.use('/api', identity);
  const analytics = createAnalytics(store.db, config.botToken);
  const isStaff = (req: Request) =>
    Boolean(role((req as AuthRequest).identity?.user.id));
  function role(id?: number) {
    if (id === undefined) return undefined;
    if (config.adminIds.includes(id)) return 'owner' as const;
    return store.db
      .prepare('SELECT user_id FROM staff_members WHERE user_id=?')
      .get(id)
      ? ('seller' as const)
      : undefined;
  }
  const ownerOnly = (req: AuthRequest, res: Response, next: NextFunction) => {
    if (role(req.identity?.user.id) !== 'owner')
      return res
        .status(403)
        .json({ error: 'Действие доступно только владельцу.' });
    next();
  };
  const staff = (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.identity)
      return res.status(401).json({
        error:
          'Откройте приложение из Telegram и войдите в аккаунт сотрудника.',
      });
    if (!role(req.identity.user.id))
      return res.status(403).json({ error: 'У вас нет прав сотрудника.' });
    if (!['GET', 'HEAD'].includes(req.method)) {
      const origin = req.get('origin');
      if (origin && origin !== new URL(base).origin)
        return res.status(403).json({ error: 'Недопустимый источник запроса' });
      const csrf = req.get('x-csrf-token') ?? '';
      if (
        !/^[a-f0-9]{64}$/.test(csrf) ||
        !timingSafeEqual(Buffer.from(csrf), Buffer.from(req.identity.csrf))
      )
        return res.status(403).json({ error: 'Недействительный CSRF-токен' });
    }
    next();
  };
  app.get('/api/health', (_req, res) => {
    store.db.prepare('SELECT 1').get();
    res.json({ ok: true });
  });
  app.post(
    '/api/auth/telegram',
    rateLimit({
      windowMs: 60000,
      limit:
        !config.production && config.allowDemo
          ? (config.telegramAuthRequestLimit ?? 20)
          : 20,
      legacyHeaders: false,
    }),
    (req: AuthRequest, res) => {
      try {
        const { initData } = z
          .object({ initData: z.string().max(16384) })
          .parse(req.body);
        const origin = req.get('origin');
        if (origin && origin !== new URL(base).origin)
          return res
            .status(403)
            .json({ error: 'Недопустимый источник запроса' });
        const user = verifyInitData(initData, config.botToken),
          token = randomBytes(32).toString('hex'),
          csrf = randomBytes(32).toString('hex');
        store.db
          .prepare('DELETE FROM sessions WHERE expires<?')
          .run(Date.now());
        if (req.cookies?.vitrina_session)
          store.db
            .prepare('DELETE FROM sessions WHERE token=?')
            .run(hashToken(req.cookies.vitrina_session));
        store.db
          .prepare(
            'INSERT INTO sessions(token,user,csrf,expires) VALUES(?,?,?,?)',
          )
          .run(
            hashToken(token),
            JSON.stringify(user),
            csrf,
            Date.now() + 8 * 3600000,
          );
        res.cookie('vitrina_session', token, {
          httpOnly: true,
          secure: config.production,
          sameSite: config.production ? 'none' : 'lax',
          maxAge: 8 * 3600000,
          path: '/api',
        });
        res.json({
          user,
          isAdmin: Boolean(role(user.id)),
          role: role(user.id),
          csrfToken: csrf,
          sessionToken: token,
        });
      } catch {
        res.status(401).json({
          error: 'Не удалось подтвердить Telegram. Откройте Mini App заново.',
        });
      }
    },
  );
  app.get('/api/session', (req: AuthRequest, res) =>
    res.json({
      user: req.identity?.user ?? null,
      isAdmin: Boolean(role(req.identity?.user.id)),
      role: role(req.identity?.user.id),
      csrfToken: req.identity?.csrf,
    }),
  );
  app.post('/api/logout', (req: AuthRequest, res) => {
    if (req.identity && req.get('x-csrf-token') !== req.identity.csrf)
      return res.sendStatus(403);
    const origin = req.get('origin');
    if (origin && origin !== new URL(base).origin) return res.sendStatus(403);
    const bearer = req.get('authorization');
    const token = bearer?.startsWith('Bearer ')
      ? bearer.slice(7)
      : req.cookies?.vitrina_session;
    if (typeof token === 'string')
      store.db
        .prepare('DELETE FROM sessions WHERE token=?')
        .run(hashToken(token));
    res.clearCookie('vitrina_session', { path: '/api' }).json({ ok: true });
  });
  app.get('/api/catalog', (req, res) => {
    const demo = req.query.mode === 'demo';
    if (demo && !config.allowDemo)
      return res
        .status(404)
        .json({ error: 'Демонстрационный каталог выключен' });
    const products = store
      .list()
      .filter((p) => !p.archivedAt && p.published && p.isDemo === demo)
      .map(galleryProduct);
    res.json({
      products,
      brands: [...new Set(products.map((p) => p.brand))],
      categories: store.tags('categories'),
      settings: {
        manager: store.setting('manager', config.manager),
        winterSnow: store.setting('winter_snow', '1') === '1',
        allowDemo: config.allowDemo,
        store: readStoreSettings(store),
      },
    });
  });
  app.post('/api/contact', (req, res) => {
    const { query } = z
      .object({ query: z.string().max(300).optional() })
      .strict()
      .parse(req.body);
    const message = `Здравствуйте! Хочу заказать товар через ВИТРИНА US?${query?.trim() ? `\nПоисковый запрос: ${query.trim()}` : ''}`;
    res.json({
      message,
      url: managerLink(store.setting('manager', config.manager), message),
    });
  });
  app.get('/api/products/:id', (req, res) => {
    const p = store.get(String(req.params.id));
    if (
      !p ||
      !p.published ||
      p.archivedAt ||
      p.availability !== 'available' ||
      (p.isDemo && !config.allowDemo)
    )
      return res.status(404).json({ error: 'Товар недоступен' });
    res.json(galleryProduct(p));
  });
  const snapshotLimit = rateLimit({
    windowMs: 60000,
    limit: 30,
    legacyHeaders: false,
  });
  app.get('/api/orders/:id', snapshotLimit, (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    store.purgeSnapshots();
    const id = String(req.params.id);
    const row = /^[a-f0-9]{64}$/.test(id)
      ? (store.db
          .prepare('SELECT data FROM cart_snapshots WHERE id=? AND expires>?')
          .get(id, Date.now()) as { data: string } | undefined)
      : undefined;
    if (!row)
      return res
        .status(404)
        .json({ error: 'Заявка не найдена или срок её хранения истёк' });
    const snapshot = JSON.parse(row.data) as OrderSnapshot;
    for (const item of snapshot.items) {
      const p = store.get(item.id);
      const quantity =
        p && p.published && (!p.isDemo || config.allowDemo)
          ? Object.hasOwn(p.stock, item.size)
            ? p.stock[item.size]
            : 0
          : 0;
      item.availability =
        quantity >= item.quantity
          ? 'available'
          : quantity > 0
            ? 'insufficient'
            : 'unavailable';
    }
    res.json(snapshot);
  });
  app.post('/api/cart/checkout', snapshotLimit, (req, res, next) =>
    checkout(req, res, next),
  );
  app.post('/api/cart/quote', (req, res, next) => checkout(req, res, next));
  function checkout(req: Request, res: Response, next: NextFunction) {
    try {
      const snapshotItems: OrderSnapshot['items'] = [];

      const { items } = quoteInput.parse(req.body);
      const issues: {
          id: string;
          message: string;
          price?: number;
          availableQuantity?: number;
        }[] = [],
        lines: string[] = [];
      let total = 0;
      const positions = new Set<string>();
      for (const item of items) {
        const p = store.get(item.id);
        if (!p || !p.published || (p.isDemo && !config.allowDemo)) {
          issues.push({
            id: item.id,
            message: 'Товар больше недоступен',
            availableQuantity: 0,
          });
          continue;
        }
        const key =
          !p.hasSizes && ['Единый', NO_SIZE].includes(item.size)
            ? NO_SIZE
            : item.size;
        const position = JSON.stringify([p.id, key]);
        if (positions.has(position))
          issues.push({
            id: p.id,
            message:
              'Товар повторяется в корзине. Объедините количество в одной позиции.',
          });
        positions.add(position);
        const stock = Object.hasOwn(p.stock, key) ? p.stock[key] : 0;
        if (stock < item.quantity)
          issues.push({
            id: p.id,
            message: `${p.name}${p.hasSizes ? `, ${item.size}` : ''}: доступно ${stock} шт.`,
            availableQuantity: stock,
          });
        if (item.expectedPrice !== undefined && item.expectedPrice !== p.price)
          issues.push({
            id: p.id,
            message: `Цена ${p.name} изменилась: ${money(p.price)}`,
            price: p.price,
          });
        const cost = p.price * item.quantity;
        total += cost;
        snapshotItems.push({
          id: p.id,
          sku: p.sku,
          name: p.name,
          brand: p.brand,
          images: p.images,
          size: key,
          quantity: item.quantity,
          unitPrice: p.price,
          lineTotal: cost,
        });
        const amount = hasFractionalRubles(p.price)
          ? `${item.quantity} шт. · За штуку: ${money(p.price)} · За позицию: ${money(cost)}`
          : `${item.quantity} шт. × ${money(p.price)} = ${money(cost)}`;
        lines.push(
          `${p.name} (${p.brand})\nАртикул: ${p.sku}\nРазмер: ${p.hasSizes ? item.size : 'не требуется'} · ${amount}\n${resourceLink(base, config.botUsername, 'product', p.id, p.isDemo)}`,
        );
      }
      if (new Set(items.map((i) => store.get(i.id)?.isDemo)).size > 1)
        issues.push({
          id: 'cart',
          message:
            'Демонстрационные и коммерческие товары оформляются отдельно',
        });
      const manager = store.setting('manager', config.manager);
      const isDemo = items.some((i) => store.get(i.id)?.isDemo);
      let message = `Здравствуйте! Хочу оформить заказ ВИТРИНА US?${isDemo ? ' (демонстрационный каталог)' : ''}:\n\n${lines.join('\n\n')}\n\nИтого: ${money(total)}\nПодскажите, пожалуйста, наличие, оплату и доставку.`;
      if (req.path.endsWith('/checkout') && issues.length === 0 && manager) {
        store.purgeSnapshots();
        const id = randomBytes(32).toString('hex');
        const createdAt = new Date().toISOString(),
          expires = Date.now() + 30 * 86400000;
        const snapshot: OrderSnapshot = {
          isDemo: Boolean(isDemo),
          id,
          createdAt,
          expiresAt: new Date(expires).toISOString(),
          total,
          items: snapshotItems,
        };
        store.db
          .prepare('INSERT INTO cart_snapshots(id,expires,data) VALUES(?,?,?)')
          .run(id, expires, JSON.stringify(snapshot));
        if (!isDemo && !isStaff(req))
          analytics.recordSnapshot(id, analyticsSource(req.body?.source));
        const link = resourceLink(base, config.botUsername, 'order', id);
        message = orderMessage(
          manager,
          `Здравствуйте! Хочу оформить заказ ВИТРИНА US?${isDemo ? ' (демонстрационный каталог)' : ''}:`,
          lines,
          `Итого: ${money(total)}\nЗаявка: ${link}\nНаличие, оплату и доставку согласуем с менеджером. Заявка не резервирует товар.`,
        );
      }
      res.json({
        ok: issues.length === 0,
        issues,
        total,
        message,
        url:
          issues.length === 0 && manager ? managerLink(manager, message) : null,
      });
    } catch (error) {
      next(error);
    }
  }
  app.post('/api/products/:id/inquiry', (req, res) => {
    const { size } = z
      .object({ size: z.string().min(1).max(24).optional() })
      .strict()
      .parse(req.body);
    const p = store.get(String(req.params.id));
    if (
      !p ||
      !p.published ||
      p.archivedAt ||
      p.availability !== 'available' ||
      (p.isDemo && !config.allowDemo)
    )
      return res.status(404).json({ error: 'Товар недоступен' });
    if (
      size &&
      (!p.hasSizes || !Object.hasOwn(p.stock, size) || p.stock[size] < 1)
    )
      return res.status(409).json({
        error: 'Этот размер больше недоступен. Выберите другой размер.',
      });
    const manager = store.setting('manager', config.manager);
    const message = `Здравствуйте! Хочу узнать детали о товаре ВИТРИНА US?${p.isDemo ? ' (демо)' : ''}:\n${p.name} (${p.brand})\nАртикул: ${p.sku}\n${p.hasSizes ? (size ? `Размер: ${size}\n` : '') : 'Без размера\n'}Цена: ${money(p.price)}\n${resourceLink(base, config.botUsername, 'product', p.id, p.isDemo)}`;
    res.json({
      message,
      url: manager ? managerLink(manager, message) : null,
    });
  });
  app.use('/api/admin', staff);
  mountStoreRoutes(app, store, config, ownerOnly, (id) =>
    Boolean(saby.info(id)),
  );
  app.use('/api/admin/saby', ownerOnly);
  app.use('/api/admin/analytics', ownerOnly);
  registerAnalytics(app, {
    analytics,
    origin: new URL(base).origin,
    isStaff,
    verifiedAccount: (req) => (req as AuthRequest).identity?.user.id,
    findPublicProduct: (id) => {
      const p = store.get(id);
      return p && !p.archivedAt && p.availability === 'available'
        ? p
        : undefined;
    },
    findSnapshot: (id) => {
      const row = store.db
        .prepare('SELECT data FROM cart_snapshots WHERE id=? AND expires>?')
        .get(id, Date.now()) as { data: string } | undefined;
      return row ? (JSON.parse(row.data) as OrderSnapshot) : undefined;
    },
  });
  registerSaby(app, saby, (req, action, id) =>
    store.audit((req as AuthRequest).identity!.user, action, id),
  );
  registerBackground(
    app,
    store,
    config.aiUsageMode === 'internal-test' ? config.aiServiceUrl : undefined,
    (req) => (req as AuthRequest).identity!.user,
    {
      ownerOnly,
      update: (previous, images) => {
        const modelImages = images.filter((_, index) =>
          previous.modelImages?.includes(previous.images[index]),
        );
        const input = { ...previous, images, modelImages };
        validateImages(input);
        saby.guardEdit(previous, input);
        const next = store.write(input, previous.id, previous.version);
        saby.afterEdit(previous, next);
        return next;
      },
    },
  );
  app.get('/api/admin/staff', ownerOnly, (_req, res) => {
    res.json({
      owners: config.adminIds,
      sellers: store.db
        .prepare('SELECT user_id AS id FROM staff_members ORDER BY user_id')
        .all(),
    });
  });
  app.put('/api/admin/staff/:id', ownerOnly, (req: AuthRequest, res) => {
    const id = z.coerce
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .parse(req.params.id);
    const { enabled } = z
      .object({ enabled: z.boolean() })
      .strict()
      .parse(req.body);
    if (config.adminIds.includes(id))
      return res
        .status(409)
        .json({ error: 'Доступ владельца нельзя изменить здесь.' });
    if (enabled)
      store.db
        .prepare('INSERT OR IGNORE INTO staff_members(user_id) VALUES(?)')
        .run(id);
    else store.db.prepare('DELETE FROM staff_members WHERE user_id=?').run(id);
    store.audit(
      req.identity!.user,
      enabled ? 'staff-grant' : 'staff-revoke',
      String(id),
    );
    res.json({ ok: true });
  });
  app.get('/api/admin/export', ownerOnly, (_req, res) => {
    res.attachment('vitrina-catalogue.json').json({
      products: store.list().map(galleryProduct),
      brands: store.tags('brands'),
      categories: store.tags('categories'),
      store: readStoreSettings(store),
    });
  });
  app.get('/api/admin/audit', ownerOnly, (_req, res) => {
    res.json({
      items: store.db
        .prepare(
          'SELECT audit.*, product_audit.previous FROM audit LEFT JOIN product_audit ON audit_id=audit.id ORDER BY audit.id DESC LIMIT 100',
        )
        .all(),
    });
  });
  app.get('/api/admin/products', (_req, res) => {
    const configSaby = saby.config();
    const localStock = configSaby.inventoryMode === 'catalogue';
    const sources = Object.fromEntries(
      store.db
        .prepare(
          'SELECT product_id,key,hidden,archived,issue FROM saby_groups WHERE product_id IS NOT NULL',
        )
        .all()
        .map(({ product_id, ...row }) => [
          String(product_id),
          { ...row, hidden: row.hidden, source: 'saby', localStock },
        ]),
    );
    const products = store
      .list()
      .filter((p) => p.archivedAt || sources[p.id]?.hidden !== 2)
      .map(galleryProduct);
    res.json({
      products,
      sources,
      photoReview: [...markedPhotos(store)],
      categoryHints: categoryHints(store),
      autoPhotos: Boolean(
        config.aiServiceUrl &&
        config.aiUsageMode === 'internal-test' &&
        store.setting('ai_internal_enabled', '1') === '1',
      ),
      localAutoPublish: configSaby.autoPublish,
      manufacturerSkus: Object.fromEntries(
        store.db
          .prepare(
            "SELECT substr(key,5) AS id,value FROM settings WHERE key GLOB 'mpn:*' AND value <> ''",
          )
          .all()
          .map((row) => [row.id, row.value]),
      ),
      brands: store.tags('brands'),
      categories: store.tags('categories'),
      manager: store.setting('manager', config.manager),
      winterSnow: store.setting('winter_snow', '1') === '1',
    });
  });
  function validateImages(input: z.infer<typeof productInput>) {
    for (const image of input.images) {
      if (image.startsWith('/images/')) {
        if (
          !input.isDemo ||
          !existsSync(path.resolve('public', image.slice(1)))
        )
          throw Object.assign(
            new Error('Для реального товара загрузите собственные фотографии'),
            { status: 400 },
          );
      } else if (
        !store.db.prepare('SELECT path FROM media WHERE path=?').get(image) ||
        !existsSync(path.join(config.dataDir, image.slice(1)))
      )
        throw Object.assign(new Error('Фотография не найдена'), {
          status: 400,
        });
    }
  }
  function assertGalleryLength(images: string[], previous?: Product) {
    if (images.length <= galleryPhotoLimit) return;
    if (previous && images.length <= previous.images.length) {
      // Historic and Saby galleries may have 6–8 photos. Allow the seller
      // to keep or shorten them, without adding any new photos over the cap.
      // Centered derivatives count as their input, not as fresh uploads.
      const parent = store.db.prepare(
        'SELECT source FROM image_variants WHERE path=?',
      );
      const root = (image: string) => {
        let current = image;
        for (let depth = 0; depth < 32; depth++) {
          const row = parent.get(current) as { source: string } | undefined;
          if (!row) return current;
          current = row.source;
        }
        return image;
      };
      const remaining = [...previous.images];
      if (
        images.every((image) => {
          let index = remaining.indexOf(image);
          if (index < 0 && /-a5\.webp$/.test(image)) {
            const original = root(image);
            index = remaining.findIndex((prior) => root(prior) === original);
          }
          if (index < 0) return false;
          remaining.splice(index, 1);
          return true;
        })
      )
        return;
    }
    throw Object.assign(new Error('Можно добавить не более 5 фотографий.'), {
      status: 400,
    });
  }
  function assertNewPublication(
    input: z.infer<typeof productInput>,
    previous?: Product,
  ) {
    if (!input.published || previous?.published) return;
    const issue = publicationIssue({
      ...input,
      stockConfirmed: input.stockConfirmed ?? previous?.stockConfirmed,
    });
    if (issue)
      throw Object.assign(new Error('Нельзя опубликовать: ' + issue), {
        status: 400,
      });
  }
  // A verified label code belongs to the staff catalogue only. Persist it
  // atomically with the card, separate from the public product and Saby ID.
  const labelSku = z
    .string()
    .trim()
    .refine(validManufacturerSku, 'Проверьте артикул производителя.')
    .nullable()
    .optional();
  function stripLegacyGalleryInput(raw: Record<string, unknown>) {
    const { spin360: _spin, photoAngles: _angles, ...input } = raw;
    return input;
  }
  function prepInput(raw: Record<string, unknown>, previous?: Product) {
    if (typeof raw.name !== 'string' || raw.isDemo === true)
      return stripLegacyGalleryInput(raw);
    const name = preparedName(raw.name);
    const brand =
      typeof raw.brand === 'string'
        ? cleanedBrand(raw.brand, name)
        : raw.brand === undefined
          ? cleanedBrand('', name)
          : raw.brand;
    const infer =
      raw.category === undefined ||
      raw.category === '' ||
      (raw.category === unknownCategory && !previous);
    return stripLegacyGalleryInput({
      ...raw,
      name,
      brand,
      category: infer
        ? importedFields(store, name, '', '').category
        : raw.category,
    });
  }
  app.post('/api/admin/products', (req: AuthRequest, res) => {
    const { manufacturerSku, manualCategory, ...raw } = z
      .object({
        manufacturerSku: labelSku,
        manualCategory: z.boolean().optional(),
      })
      .passthrough()
      .parse(req.body);
    const input = productInput.parse(prepInput(raw));
    assertGalleryLength(input.images);
    assertNewPublication(input);
    validateImages(input);
    const p = store.transaction(() => {
      const created = store.write(input);
      if (manualCategory && !created.isDemo)
        rememberCategory(store, created.name, created.category);
      if (manufacturerSku)
        store.setSetting('mpn:' + created.id, manufacturerSku);
      store.audit(req.identity!.user, 'create', created.id);
      return created;
    });
    res.status(201).json(galleryProduct(p));
  });
  app.put('/api/admin/products/:id', (req: AuthRequest, res) => {
    const { version, manufacturerSku, manualCategory, ...raw } = z
      .object({
        version: z.number().int().positive(),
        manufacturerSku: labelSku,
        manualCategory: z.boolean().optional(),
      })
      .passthrough()
      .parse(req.body);
    const previous = store.get(String(req.params.id));
    const source = previous && saby.info(previous.id);
    if (previous?.archivedAt)
      return res
        .status(409)
        .json({ error: 'Сначала восстановите карточку из архива.' });
    if (previous && previous.version !== version)
      return res.status(409).json({
        error: 'Карточка изменена другим сотрудником.',
        current: galleryProduct(previous),
      });
    const clearColor = raw.color === null;
    if (clearColor) delete raw.color;
    let input = productInput.parse(prepInput(raw, previous));
    if (previous && source) {
      const stockChanged =
        previous.hasSizes !== input.hasSizes ||
        JSON.stringify(Object.entries(previous.stock).sort()) !==
          JSON.stringify(Object.entries(input.stock).sort());
      input = productInput.parse({
        ...input,
        sizeNote: input.sizeNote ?? previous.sizeNote,
        color: clearColor ? undefined : (input.color ?? previous.color),
        stockConfirmed: source.localStock
          ? input.stockConfirmed === true ||
            stockChanged ||
            previous.stockConfirmed
          : previous.stockConfirmed,
      });
    }
    assertGalleryLength(input.images, previous);
    assertNewPublication(input, previous);
    validateImages(input);
    if (previous) saby.guardEdit(previous, input);
    const p = store.transaction(() => {
      const updated = store.write(input, String(req.params.id), version);
      if (manualCategory && !updated.isDemo)
        rememberCategory(store, updated.name, updated.category);
      if (manufacturerSku !== undefined)
        store.setSetting('mpn:' + updated.id, manufacturerSku ?? '');
      if (previous) saby.afterEdit(previous, updated);
      store.audit(req.identity!.user, 'update', updated.id, previous);
      return updated;
    });
    res.json(galleryProduct(p));
  });
  app.patch('/api/admin/products/:id/publication', (req: AuthRequest, res) => {
    const { version, published } = z
      .object({
        version: z.number().int().positive(),
        published: z.boolean(),
      })
      .strict()
      .parse(req.body);
    const id = String(req.params.id);
    const p = store.get(id);
    if (!p) return res.status(404).json({ error: 'Карточка не найдена.' });
    if (p.archivedAt)
      return res
        .status(409)
        .json({ error: 'Сначала восстановите карточку из архива.' });
    if (p.version !== version)
      return res.status(409).json({
        error: 'Карточка изменилась. Обновите список.',
        current: galleryProduct(p),
      });
    if (p.published === published) return res.json(galleryProduct(p));
    const input = { ...p, published };
    if (published) {
      assertNewPublication(input, p);
      validateImages(input);
    }
    saby.guardEdit(p, input);
    const next = store.transaction(() => {
      const updated = store.write(input, id, version);
      saby.afterEdit(p, updated);
      store.audit(
        req.identity!.user,
        published ? 'publish' : 'unpublish',
        id,
        p,
      );
      return updated;
    });
    res.json(galleryProduct(next));
  });
  app.patch('/api/admin/products/:id/stock', (req: AuthRequest, res) => {
    const {
      version,
      stock,
      sizeRenames = [],
      splitSizes,
      replaceTotal,
      addSizes,
    } = z
      .object({
        version: z.number().int().positive(),
        addSizes: z
          .array(
            z
              .object({
                size: z.string().min(1).max(24),
                quantity: z.number().int().min(0).max(99999),
              })
              .strict(),
          )
          .min(1)
          .max(30)
          .optional(),
        replaceTotal: z.literal(true).optional(),
        splitSizes: z
          .array(
            z
              .object({
                size: z.string().min(1).max(24),
                quantity: z.number().int().min(0).max(99999),
              })
              .strict(),
          )
          .min(1)
          .max(30)
          .optional(),
        sizeRenames: z
          .array(
            z
              .object({
                from: z.string().min(1).max(24),
                to: z.string().min(1).max(24),
              })
              .strict(),
          )
          .min(1)
          .max(100)
          .optional(),
        stock: z.record(
          z.string().min(1).max(24),
          z.number().int().min(0).max(99999),
        ),
      })
      .strict()
      .parse(req.body);
    const p = store.get(String(req.params.id));
    if (!p || p.archivedAt) return res.sendStatus(404);
    const source = saby.info(p.id);
    if (
      (addSizes || splitSizes || sizeRenames.length) &&
      source?.localStock === false
    )
      return res
        .status(409)
        .json({ error: 'Размеры этого товара меняются в СБИС.' });
    if (
      splitSizes &&
      (sizeRenames.length ||
        Object.keys(stock).length !== 1 ||
        stock[NO_SIZE] !== p.stock[NO_SIZE])
    )
      return res
        .status(409)
        .json({ error: 'Распределите именно текущий общий остаток.' });
    if (replaceTotal && (!splitSizes || !categoryRequiresSizes(p.category)))
      return res.status(409).json({
        error:
          'Изменение общего остатка при назначении размеров доступно только для одежды и обуви.',
      });
    if (
      addSizes &&
      (splitSizes ||
        !p.hasSizes ||
        !categoryRequiresSizes(p.category) ||
        Object.keys(p.stock).length !== Object.keys(stock).length ||
        !Object.keys(p.stock).every((key) => Object.hasOwn(stock, key)))
    )
      return res.status(409).json({
        error:
          'Добавьте размеры к актуальным строкам без удаления существующих.',
      });
    const renamed = splitSizes
      ? splitStockTotal(p.hasSizes, p.stock, splitSizes, replaceTotal)
      : renameStockSizes(p.stock, stock, p.hasSizes, sizeRenames);
    const adjusted =
      renamed && addSizes ? appendStockSizes(renamed, addSizes) : renamed;
    if (!adjusted)
      return res.status(409).json({
        error:
          'Размеры не сохранены. Проверьте повторяющиеся размеры и неиспользуемые варианты.',
      });
    const {
      id,
      sku,
      archivedAt: _archivedAt,
      sizes,
      availability,
      createdAt,
      updatedAt,
      version: oldVersion,
      // Stored illustration media is server-managed; the product input neither
      // accepts nor alters it. Store.write keeps it for unchanged photos/identity.
      illustration360: _illustration,
      ...input
    } = p;
    const next = productInput.parse({
      ...input,
      stock: adjusted,
      ...(splitSizes ? { hasSizes: true } : {}),
      ...(source?.localStock ? { stockConfirmed: true } : {}),
    });
    saby.guardEdit(p, next);
    const value = store.transaction(() => {
      const updated = store.write(next, p.id, version);
      saby.saveLocalStock(updated);
      store.audit(req.identity!.user, 'stock', p.id, p);
      return updated;
    });
    res.json(galleryProduct(value));
  });
  app.patch('/api/admin/products/:id/price', (req: AuthRequest, res) => {
    const change = z
      .object({
        version: z.number().int().positive(),
        price: z.number().finite().min(1).max(100000000),
        oldPrice: z
          .number()
          .finite()
          .min(1)
          .max(100000000)
          .nullable()
          .optional(),
      })
      .strict()
      .parse(req.body);
    const p = store.get(String(req.params.id));
    if (!p || p.archivedAt)
      return res.status(404).json({ error: 'Товар не найден' });
    const {
      id,
      sku,
      archivedAt: _archivedAt,
      sizes,
      availability,
      createdAt,
      updatedAt,
      version,
      ...input
    } = p;
    if (saby.info(p.id))
      throw Object.assign(
        new Error('Цена связанного товара управляется СБИС'),
        { status: 409 },
      );
    const value = store.write(
      productInput.parse({
        ...input,
        price: change.price,
        oldPrice:
          change.oldPrice === null
            ? undefined
            : (change.oldPrice ?? p.oldPrice),
      }),
      p.id,
      change.version,
    );
    store.audit(req.identity!.user, 'price', p.id, p);
    res.json(galleryProduct(value));
  });
  const versionInput = z
    .object({ version: z.number().int().positive() })
    .strict();
  function archiveProduct(p: Product, actor: User) {
    if (p.archivedAt) return p;
    const updated = store.setArchive(p, true);
    store.db
      .prepare('UPDATE saby_groups SET hidden=2 WHERE product_id=?')
      .run(p.id);
    store.audit(actor, 'archive', p.id, p);
    return updated;
  }
  app.delete('/api/admin/products/:id', (req: AuthRequest, res) => {
    const { version } = versionInput.parse(req.body);
    const p = store.get(String(req.params.id));
    if (!p) return res.sendStatus(404);
    if (p.archivedAt) return res.json({ ok: true });
    if (p.version !== version)
      return res.status(409).json({
        error: 'Товар изменён. Обновите список.',
        current: galleryProduct(p),
      });
    store.transaction(() => archiveProduct(p, req.identity!.user));
    res.json({ ok: true });
  });
  app.post('/api/admin/products/:id/restore', (req: AuthRequest, res) => {
    const { version } = versionInput.parse(req.body);
    const p = store.get(String(req.params.id));
    if (!p?.archivedAt)
      return res.status(404).json({ error: 'Карточка не в архиве' });
    if (p.version !== version)
      return res
        .status(409)
        .json({ error: 'Товар изменён.', current: galleryProduct(p) });
    res.json(
      galleryProduct(
        store.transaction(() => {
          const updated = store.setArchive(p, false);
          store.db
            .prepare('UPDATE saby_groups SET hidden=1 WHERE product_id=?')
            .run(p.id);
          store.audit(req.identity!.user, 'restore', p.id, p);
          return updated;
        }),
      ),
    );
  });
  app.post('/api/admin/products/purge', ownerOnly, (req: AuthRequest, res) => {
    const { items, confirm } = z
      .object({
        items: z
          .array(
            z
              .object({
                id: z.string().min(1).max(80),
                version: z.number().int().positive(),
              })
              .strict(),
          )
          .min(1)
          .max(2000),
        confirm: z.number().int().positive(),
      })
      .strict()
      .parse(req.body);
    if (
      confirm !== items.length ||
      new Set(items.map((item) => item.id)).size !== items.length
    )
      return res
        .status(400)
        .json({ error: 'Повторно подтвердите точное количество товаров.' });
    store.transaction(() => {
      for (const { id, version } of items) {
        const p = store.get(id);
        if (!p?.archivedAt || p.version !== version)
          throw Object.assign(new Error('Архив изменился. Обновите список.'), {
            status: 409,
          });
        // Keep the source link/tombstone and media. These are not owned by a storefront card.
        store.db.prepare('DELETE FROM products WHERE id=?').run(id);
        store.audit(req.identity!.user, 'purge', id, p);
      }
    });
    res.json({ ok: true, done: items.length });
  });
  const saleRequest = z.object({
    version: z.number().int().positive(),
    size: z.string().trim().min(1).max(24),
    quantity: z.number().int().positive().max(99999),
    key: z.uuid(),
  });
  const salePayload = (id: string, value: z.infer<typeof saleRequest>) =>
    JSON.stringify([id, value.version, value.size, value.quantity]);
  function saleReceipt(key: string, actor: number, payload: string) {
    const receipt = store.db
      .prepare(
        'SELECT actor,payload,result FROM product_operations WHERE key=?',
      )
      .get(key) as
      { actor: number; payload: string; result: string } | undefined;
    if (receipt && (receipt.actor !== actor || receipt.payload !== payload))
      throw Object.assign(new Error('Запрос уже использован.'), {
        status: 409,
      });
    return receipt;
  }
  app.post(
    '/api/admin/products/:id/sale/reconcile',
    (req: AuthRequest, res) => {
      const id = String(req.params.id);
      const value = saleRequest
        .extend({ action: z.enum(['check', 'cancel']) })
        .strict()
        .parse(req.body);
      const actor = req.identity!.user.id;
      const payload = salePayload(id, value);
      const status = store.transaction(() => {
        const existing = saleReceipt(value.key, actor, payload);
        if (existing)
          return existing.result === 'null' ? 'cancelled' : 'recorded';
        if (value.action === 'check') return 'unknown';
        // Atomically close an unrecorded attempt. An in-flight submit using the
        // same key will find this marker and cannot decrement stock later.
        store.db
          .prepare(
            'INSERT INTO product_operations(key,actor,payload,result,created) VALUES(?,?,?,?,?)',
          )
          .run(value.key, actor, payload, 'null', Date.now());
        return 'cancelled';
      });
      res.json({ status });
    },
  );
  app.post('/api/admin/products/:id/sale', (req: AuthRequest, res) => {
    const id = String(req.params.id);
    const request = saleRequest.strict().parse(req.body);
    const actor = req.identity!.user;
    const payload = salePayload(id, request);
    const result = store.transaction(() => {
      store.db
        .prepare('DELETE FROM product_operations WHERE created<?')
        .run(Date.now() - 90 * 86400000);
      const old = saleReceipt(request.key, actor.id, payload);
      if (old) {
        if (old.result === 'null')
          throw Object.assign(new Error('Эта попытка продажи уже отменена.'), {
            status: 409,
          });
        return JSON.parse(old.result) as Product;
      }
      const p = store.get(id);
      if (!p || p.archivedAt || p.isDemo)
        throw Object.assign(new Error('Товар недоступен.'), { status: 404 });
      if (saby.info(id)?.localStock === false)
        throw Object.assign(
          new Error('Продажу по этому товару внесите в СБИС.'),
          { status: 409 },
        );
      if (
        p.stockConfirmed === false ||
        !Object.hasOwn(p.stock, request.size) ||
        p.stock[request.size] < request.quantity
      )
        throw Object.assign(
          new Error('Не хватает подтверждённого остатка этого размера.'),
          { status: 409 },
        );
      const value = store.write(
        {
          ...p,
          stock: {
            ...p.stock,
            [request.size]: p.stock[request.size] - request.quantity,
          },
          stockConfirmed: true,
        },
        id,
        request.version,
      );
      saby.saveLocalStock(value);
      store.audit(actor, 'sale', id, p);
      analytics.recordSale(request.key, p, request.size);
      store.db
        .prepare(
          'INSERT INTO product_operations(key,actor,payload,result,created) VALUES(?,?,?,?,?)',
        )
        .run(request.key, actor.id, payload, JSON.stringify(value), Date.now());
      return value;
    });
    res.json(galleryProduct(result));
  });
  app.post('/api/admin/products/bulk', (req: AuthRequest, res) => {
    const { action, items, value, scope, readyOnly } = z
      .object({
        action: z.enum(['publish', 'delete', 'brand', 'category']),
        readyOnly: z.boolean().default(false),
        value: z.string().trim().min(1).max(80).optional(),
        scope: z.enum(['selected', 'catalogue']).default('selected'),
        items: z
          .array(
            z
              .object({
                id: z.string().min(1).max(80),
                version: z.number().int().positive(),
              })
              .strict(),
          )
          .min(1)
          .max(2000)
          .refine(
            (items) =>
              new Set(items.map((item) => item.id)).size === items.length,
          ),
      })
      .strict()
      .parse(req.body);
    const skipped: Record<string, number> = {};
    const skippedItems: { id: string; reason: string }[] = [];
    const skip = (id: string, reason: string) => {
      skipped[reason] = (skipped[reason] ?? 0) + 1;
      if (readyOnly && action === 'publish') skippedItems.push({ id, reason });
    };
    if ((action === 'brand' || action === 'category') && !value)
      return res.status(400).json({ error: 'Укажите новое значение.' });
    if (action === 'delete' && role(req.identity?.user.id) !== 'owner')
      return res
        .status(403)
        .json({ error: 'Массовое архивирование доступно только владельцу.' });
    let done = 0;
    store.db.exec('BEGIN IMMEDIATE');
    try {
      const marked = readyOnly ? markedPhotos(store) : new Set<string>();
      if (scope === 'catalogue') {
        const current = store
          .list()
          .filter((p) => !p.archivedAt && saby.info(p.id)?.hidden !== 2);
        if (
          current.length !== items.length ||
          current.some(
            (p) => !items.some((x) => x.id === p.id && x.version === p.version),
          )
        )
          throw Object.assign(new Error('Состав каталога изменился.'), {
            status: 409,
          });
      }
      for (const { id, version } of items) {
        const p = store.get(id);
        const source = p && saby.info(id);
        if (
          !p ||
          p.archivedAt ||
          source?.hidden === 2 ||
          p.version !== version
        ) {
          if (action === 'delete')
            throw Object.assign(
              new Error(
                'Список товаров изменился. Обновите список и повторите удаление.',
              ),
              { status: 409 },
            );
          skip(id, 'товар изменён');
          continue;
        }
        if (action === 'delete') {
          archiveProduct(p, req.identity!.user);
          done++;
          continue;
        }
        if (action === 'brand' || action === 'category') {
          if (
            action === 'category' &&
            value === 'Без категории' &&
            p.published
          ) {
            skip(id, 'категория обязательна');
            continue;
          }
          const next = store.write({ ...p, [action]: value! }, p.id, version);
          if (action === 'category' && !p.isDemo)
            rememberCategory(store, next.name, next.category);
          saby.afterEdit(p, next);
          store.audit(req.identity!.user, 'bulk-' + action, p.id, p);
          done++;
          continue;
        }
        if (p.published) {
          skip(id, 'уже опубликован');
          continue;
        }
        if (p.images.some((image) => marked.has(image))) {
          skip(id, 'проверить фото');
          continue;
        }
        const issue = readyOnly ? readyIssue(p, source) : publicationIssue(p);
        if (issue || source?.archived) {
          skip(id, issue ?? 'исключён из СБИС');
          continue;
        }
        // A stored catalogue card has already passed its editor/import schema.
        // Status-only updates must not re-submit unrelated legacy media fields.
        const input = { ...p, published: true };
        try {
          validateImages(input);
          saby.guardEdit(p, input);
        } catch (error) {
          // Known validation failures leave the card as a draft.
          if (
            error instanceof Error &&
            'status' in error &&
            (error.status === 400 || error.status === 409)
          ) {
            skip(id, 'требуется проверка карточки');
            continue;
          }
          throw error;
        }
        const next = store.write(input, p.id, version);
        saby.afterEdit(p, next);
        store.audit(req.identity!.user, 'publish', p.id);
        done++;
      }
      store.db.exec('COMMIT');
      res.json({
        done,
        skipped,
        ...(readyOnly && action === 'publish' ? { skippedItems } : {}),
      });
    } catch (error) {
      store.db.exec('ROLLBACK');
      throw error;
    }
  });
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 16 * 1024 * 1024, files: 1, fields: 0 },
  });
  const imageRate = rateLimit({
    windowMs: 60000,
    limit: 20,
    legacyHeaders: false,
  });
  let imageJobs = 0;
  app.post(
    '/api/admin/images',
    imageRate,
    (req: AuthRequest, res, next) => {
      if (imageJobs >= 1)
        return res.status(429).json({
          error:
            'Обрабатываем другие фотографии. Повторите через несколько секунд.',
        });
      imageJobs++;
      let released = false;
      const release = () => {
        if (!released) {
          imageJobs--;
          released = true;
        }
      };
      req.imageRelease = release;
      const releaseIdle = () => {
        if (!req.imageRunning) release();
      };
      res.once('finish', releaseIdle);
      res.once('close', releaseIdle);
      next();
    },
    upload.single('image'),
    async (req: AuthRequest, res) => {
      req.imageRunning = true;
      if (!req.file) {
        req.imageRelease?.();
        return res.status(400).json({ error: 'Выберите фотографию' });
      }
      try {
        const output = await optimizeImage(req.file.buffer);
        const name = `${randomUUID()}.webp`,
          url = `/uploads/${name}`,
          target = path.join(config.dataDir, 'uploads', name);
        await writeFile(target, output, { flag: 'wx', mode: 0o600 });
        try {
          store.db
            .prepare('INSERT INTO media(path,createdAt) VALUES(?,?)')
            .run(url, new Date().toISOString());
        } catch (e) {
          await unlink(target);
          throw e;
        }
        store.audit(req.identity!.user, 'upload', url);
        res.status(201).json({ url });
      } catch {
        res.status(400).json({
          error:
            'Не удалось обработать фото. Выберите JPEG, PNG, WebP, AVIF или HEIC/HEIF до 16 МБ и 50 мегапикселей.',
        });
      } finally {
        req.imageRelease?.();
      }
    },
  );
  app.put('/api/admin/appearance', ownerOnly, (req: AuthRequest, res) => {
    const { winterSnow } = z
      .object({ winterSnow: z.boolean() })
      .strict()
      .parse(req.body);
    store.setSetting('winter_snow', winterSnow ? '1' : '0');
    store.audit(req.identity!.user, 'settings', 'appearance');
    res.json({ winterSnow });
  });
  app.put('/api/admin/settings', ownerOnly, (req: AuthRequest, res) => {
    const { manager } = z
      .object({ manager: managerSchema })
      .strict()
      .parse(req.body);
    store.setSetting('manager', manager);
    store.audit(req.identity!.user, 'settings', 'manager');
    res.json({ manager });
  });
  app.post('/api/admin/tags/:kind', (req: AuthRequest, res) => {
    const kind = z.enum(['brands', 'categories']).parse(req.params.kind);
    const { name } = z
      .object({ name: z.string().trim().min(1).max(80) })
      .parse(req.body);
    store.addTag(kind, name);
    store.audit(req.identity!.user, 'tag-create', `${kind}:${name}`);
    res.status(201).json({ ok: true });
  });
  app.put('/api/admin/tags/:kind', (req: AuthRequest, res) => {
    const kind = z.enum(['brands', 'categories']).parse(req.params.kind),
      { name, newName } = z
        .object({
          name: z.string().min(1).max(80),
          newName: z.string().trim().min(1).max(80),
        })
        .parse(req.body);
    store.db.exec('BEGIN IMMEDIATE');
    try {
      store.addTag(kind, newName);
      for (const p of store.list()) {
        const key = kind === 'brands' ? 'brand' : 'category';
        if (p[key] === name) {
          const updated = {
            ...p,
            [key]: newName,
            version: p.version + 1,
            updatedAt: new Date().toISOString(),
          };
          store.db
            .prepare('UPDATE products SET data=? WHERE id=?')
            .run(JSON.stringify(updated), p.id);
          store.db
            .prepare(
              'UPDATE saby_groups SET local_presentation=1 WHERE product_id=?',
            )
            .run(p.id);
        }
      }
      store.db
        .prepare('DELETE FROM tags WHERE kind=? AND name=?')
        .run(kind, name);
      store.db.exec('COMMIT');
    } catch (e) {
      store.db.exec('ROLLBACK');
      throw e;
    }
    store.audit(req.identity!.user, 'tag-rename', `${kind}:${name}`);
    res.json({ ok: true });
  });
  app.delete('/api/admin/tags/:kind', (req: AuthRequest, res) => {
    const kind = z.enum(['brands', 'categories']).parse(req.params.kind),
      { name } = z.object({ name: z.string().min(1).max(80) }).parse(req.body);
    const key = kind === 'brands' ? 'brand' : 'category';
    if (store.list().some((p) => p[key] === name))
      return res.status(409).json({ error: 'Значение используется товарами' });
    store.db
      .prepare('DELETE FROM tags WHERE kind=? AND name=?')
      .run(kind, name);
    store.audit(req.identity!.user, 'tag-delete', `${kind}:${name}`);
    res.json({ ok: true });
  });
  // Legacy rotations aren't ordinary catalog photos, including cached thumbnail routes.
  app.use('/uploads', (req, res, next) =>
    /-f360\.webp(?:\/|$)/i.test(req.path) ? res.sendStatus(404) : next(),
  );
  registerPhotoThumbnails(app, path.join(config.dataDir, 'uploads'));
  app.use(
    '/uploads',
    (req, res, next) =>
      /^\/[a-f0-9-]+\.webp$/.test(req.path) ? next() : res.sendStatus(404),
    express.static(path.join(config.dataDir, 'uploads'), {
      immutable: true,
      maxAge: '1y',
      dotfiles: 'deny',
      setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
    }),
  );
  app.use('/api', (_req, res) =>
    res.status(404).json({ error: 'Ресурс не найден' }),
  );
  app.use(express.static(path.resolve('dist'), { index: false }));
  app.get('/', async (req, res) => {
    if (
      req.query.order ||
      String(req.query.tgWebAppStartParam ?? '').startsWith('o_')
    )
      res
        .set('X-Robots-Tag', 'noindex, nofollow')
        .set('Cache-Control', 'private, no-store');
    else if (typeof req.query.product === 'string') {
      const p = store.get(req.query.product);
      if (
        p?.published &&
        !p.archivedAt &&
        !p.isDemo &&
        p.availability === 'available'
      ) {
        const html = await readFile(path.resolve('dist/index.html'), 'utf8');
        return res.type('html').send(
          resourcePreview(html, {
            url: resourceLink(base, undefined, 'product', p.id),
            title: p.name,
            description: [p.brand, p.sku].filter(Boolean).join(' · '),
            image: p.images[0],
          }),
        );
      }
    }
    res.sendFile(path.resolve('dist/index.html'));
  });
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SabyError)
      return res.status(409).json({ error: err.message, code: err.code });
    if (err instanceof SyntaxError)
      return res
        .status(400)
        .json({ error: 'Некорректный формат данных запроса' });
    if (err instanceof ZodError)
      return res.status(400).json({
        error: err.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; '),
      });
    if (err instanceof multer.MulterError)
      return res
        .status(400)
        .json({ error: 'Файл слишком большой или неверное количество файлов' });
    const status =
      typeof err === 'object' &&
      err &&
      'status' in err &&
      typeof err.status === 'number'
        ? err.status
        : 500;
    if (status >= 500)
      console.error(
        'API error:',
        err instanceof Error ? err.message : 'unknown',
      );
    res.status(status).json({
      error:
        status >= 500
          ? 'Ошибка сервера. Попробуйте позже.'
          : err instanceof Error
            ? err.message
            : 'Некорректный запрос',
    });
  });
  return { app, store, saby };
}
