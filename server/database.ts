import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { NO_SIZE, type Product, type User } from '../shared/types';
import type { ProductInput } from './schema';
import { cleanProductName } from './product-name';

export class Store {
  db: DatabaseSync;
  constructor(public directory: string) {
    mkdirSync(directory, { recursive: true });
    mkdirSync(path.join(directory, 'uploads'), { recursive: true });
    this.db = new DatabaseSync(path.join(directory, 'store.sqlite'));
    this.db
      .exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY,sku TEXT UNIQUE NOT NULL,data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS tags(kind TEXT NOT NULL,name TEXT NOT NULL,PRIMARY KEY(kind,name));
  CREATE TABLE IF NOT EXISTS media(path TEXT PRIMARY KEY,createdAt TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS photo_processing(path TEXT PRIMARY KEY,cleanup REAL NOT NULL DEFAULT 0,warnings TEXT NOT NULL DEFAULT '[]');
  CREATE TABLE IF NOT EXISTS image_variants(path TEXT PRIMARY KEY,source TEXT NOT NULL,background TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user TEXT NOT NULL,csrf TEXT NOT NULL,expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,actor INTEGER NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,createdAt TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS staff_members(user_id INTEGER PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS product_operations(key TEXT PRIMARY KEY, actor INTEGER NOT NULL, payload TEXT NOT NULL, result TEXT NOT NULL, created INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS product_audit(audit_id INTEGER PRIMARY KEY, previous TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sequences(name TEXT PRIMARY KEY,value INTEGER NOT NULL);`);
    const version = (
      this.db.prepare('PRAGMA user_version').get() as { user_version: number }
    ).user_version;
    if (version > 3)
      throw new Error('База создана более новой версией приложения');
    if (version < 2) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const row of this.db
          .prepare('SELECT id,data FROM products')
          .all() as { id: string; data: string }[]) {
          const p = JSON.parse(row.data);
          delete p.description;
          delete p.condition;
          p.hasSizes =
            p.hasSizes ??
            !(
              Object.keys(p.stock).length === 1 &&
              ('Единый' in p.stock || NO_SIZE in p.stock)
            );
          if (!p.hasSizes) {
            p.stock = { [NO_SIZE]: p.stock[NO_SIZE] ?? p.stock['Единый'] ?? 0 };
            p.sizes = [];
          }
          this.db
            .prepare('UPDATE products SET data=? WHERE id=?')
            .run(JSON.stringify(p), row.id);
        }
        this.db.exec('PRAGMA user_version=2; COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    }
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS cart_snapshots(id TEXT PRIMARY KEY,expires INTEGER NOT NULL,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS snapshots_expiry ON cart_snapshots(expires);
      PRAGMA user_version=3;`);
    this.cleanExistingNames();
    this.purgeSnapshots();
    const max = (
      this.db
        .prepare("SELECT sku FROM products WHERE sku LIKE 'US-%'")
        .all() as { sku: string }[]
    ).reduce((max, p) => {
      const n = /^US-(\d+)$/.exec(p.sku);
      const value = n ? Number(n[1]) : 0;
      return Number.isSafeInteger(value) ? Math.max(max, value) : max;
    }, 0);
    this.db
      .prepare("INSERT OR IGNORE INTO sequences(name,value) VALUES('sku',?)")
      .run(max);
  }
  private cleanExistingNames() {
    const migration = 'cleanup_product_name_markers_v2';
    if (this.setting(migration)) return;
    this.transaction(() => {
      if (this.setting(migration)) return;
      const rows = this.db
        .prepare("SELECT id,json_extract(data,'$.name') AS name FROM products")
        .all() as { id: string; name: string | null }[];
      const update = this.db.prepare(
        "UPDATE products SET data=json_set(data,'$.name',?) WHERE id=?",
      );
      for (const { id, name } of rows) {
        if (typeof name !== 'string') continue;
        const clean = cleanProductName(name);
        if (clean !== name) update.run(clean, id);
      }
      this.setSetting(migration, '1');
    });
  }
  purgeSnapshots() {
    this.db
      .prepare('DELETE FROM cart_snapshots WHERE expires<=?')
      .run(Date.now());
  }
  list() {
    return (
      this.db
        .prepare('SELECT data FROM products ORDER BY rowid DESC')
        .all() as { data: string }[]
    ).map((r) => JSON.parse(r.data) as Product);
  }
  get(id: string) {
    const row = this.db
      .prepare('SELECT data FROM products WHERE id=?')
      .get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Product) : undefined;
  }
  setting(key: string, fallback = '') {
    const r = this.db
      .prepare('SELECT value FROM settings WHERE key=?')
      .get(key) as { value: string } | undefined;
    return r?.value ?? fallback;
  }
  setSetting(key: string, value: string) {
    this.db
      .prepare(
        'INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      )
      .run(key, value);
  }
  tags(kind: string) {
    return (
      this.db
        .prepare('SELECT name FROM tags WHERE kind=? ORDER BY name')
        .all(kind) as { name: string }[]
    ).map((x) => x.name);
  }
  addTag(kind: string, name: string) {
    this.db
      .prepare('INSERT OR IGNORE INTO tags(kind,name) VALUES(?,?)')
      .run(kind, name);
  }
  write(
    input: ProductInput,
    id: string = randomUUID(),
    expectedVersion?: number,
    seedSku?: string,
  ): Product {
    const old = this.get(id);
    if (
      expectedVersion !== undefined &&
      (!old || old.version !== expectedVersion)
    )
      throw Object.assign(
        new Error('Товар изменён другим сотрудником. Обновите список.'),
        { status: 409 },
      );
    const now = new Date().toISOString();
    const modelImages = input.images.filter(
      (url) =>
        input.modelImages?.includes(url) || old?.modelImages?.includes(url),
    );
    const value: Product = {
      ...input,
      modelImages: modelImages.length ? modelImages : undefined,
      name: cleanProductName(input.name),
      spin360:
        input.spin360 === null ? undefined : (input.spin360 ?? old?.spin360),
      illustration360:
        old &&
        !input.spin360 &&
        !old.spin360 &&
        old.name === cleanProductName(input.name) &&
        old.brand === input.brand &&
        old.category === input.category &&
        old.color === input.color &&
        (input.photoAngles === undefined ||
          input.photoAngles === old.photoAngles) &&
        old.isDemo === input.isDemo &&
        JSON.stringify(old.images) === JSON.stringify(input.images)
          ? old.illustration360
          : undefined,
      photoAngles:
        input.images.length >= 2 &&
        input.images[0] !== input.images[1] &&
        modelImages.includes(input.images[0]) ===
          modelImages.includes(input.images[1])
          ? (input.photoAngles ??
            (input.images[0] === old?.images[0] &&
            input.images[1] === old?.images[1]
              ? old.photoAngles
              : undefined))
          : undefined,
      archivedAt: old?.archivedAt,
      published: !old?.archivedAt && input.published,
      id,
      sku: old?.sku ?? seedSku ?? this.allocateSku(),
      sizes: input.hasSizes ? Object.keys(input.stock) : [],
      stockConfirmed: input.stockConfirmed ?? old?.stockConfirmed,
      availability:
        (input.stockConfirmed ?? old?.stockConfirmed) !== false &&
        Object.values(input.stock).some((n) => n > 0)
          ? 'available'
          : 'sold_out',
      createdAt: old?.createdAt ?? now,
      updatedAt: now,
      version: (old?.version ?? 0) + 1,
    };
    try {
      if (expectedVersion !== undefined) {
        const { changes } = this.db
          .prepare(
            "UPDATE products SET data=? WHERE id=? AND json_extract(data,'$.version')=?",
          )
          .run(JSON.stringify(value), id, expectedVersion);
        if (!changes)
          throw Object.assign(
            new Error('Товар изменён другим сотрудником. Обновите список.'),
            { status: 409 },
          );
      } else
        this.db
          .prepare(
            'INSERT INTO products(id,sku,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET sku=excluded.sku,data=excluded.data',
          )
          .run(id, value.sku, JSON.stringify(value));
    } catch (e) {
      if (String(e).includes('UNIQUE'))
        throw Object.assign(new Error('Артикул уже используется'), {
          status: 409,
        });
      throw e;
    }
    this.addTag('brands', value.brand);
    this.addTag('categories', value.category);
    return value;
  }
  private allocateSku() {
    for (;;) {
      const { value } = this.db
        .prepare(
          "UPDATE sequences SET value=value+1 WHERE name='sku' RETURNING value",
        )
        .get() as { value: number };
      const sku = `US-${String(value).padStart(6, '0')}`;
      if (!this.db.prepare('SELECT id FROM products WHERE sku=?').get(sku))
        return sku;
    }
  }
  setArchive(old: Product, archive: boolean) {
    const next = {
      ...old,
      published: false,
      archivedAt: archive ? new Date().toISOString() : undefined,
      version: old.version + 1,
      updatedAt: new Date().toISOString(),
    };
    const { changes } = this.db
      .prepare(
        "UPDATE products SET data=? WHERE id=? AND json_extract(data,'$.version')=?",
      )
      .run(JSON.stringify(next), old.id, old.version);
    if (!changes)
      throw Object.assign(new Error('Товар изменён другим сотрудником.'), {
        status: 409,
      });
    return next;
  }
  transaction<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  audit(user: User, action: string, target: string, previous?: Product) {
    const result = this.db
      .prepare(
        'INSERT INTO audit(actor,action,target,createdAt) VALUES(?,?,?,?)',
      )
      .run(user.id, action, target, new Date().toISOString());
    if (previous)
      this.db
        .prepare('INSERT INTO product_audit(audit_id,previous) VALUES(?,?)')
        .run(result.lastInsertRowid, JSON.stringify(previous));
  }
  close() {
    if (this.db.isOpen) this.db.close();
  }
}
