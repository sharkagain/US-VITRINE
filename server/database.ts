import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Product, User } from '../shared/types';
import type { ProductInput } from './schema';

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
  CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user TEXT NOT NULL,csrf TEXT NOT NULL,expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,actor INTEGER NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,createdAt TEXT NOT NULL);
  PRAGMA user_version=1;`);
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
    const value: Product = {
      ...input,
      id,
      sizes: Object.keys(input.stock),
      availability: Object.values(input.stock).some((n) => n > 0)
        ? 'available'
        : 'sold_out',
      createdAt: old?.createdAt ?? now,
      updatedAt: now,
      version: (old?.version ?? 0) + 1,
    };
    try {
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
  audit(user: User, action: string, target: string) {
    this.db
      .prepare(
        'INSERT INTO audit(actor,action,target,createdAt) VALUES(?,?,?,?)',
      )
      .run(user.id, action, target, new Date().toISOString());
  }
  close() {
    if (this.db.isOpen) this.db.close();
  }
}
