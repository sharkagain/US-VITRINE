import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { makeBackup } from '../scripts/backup';
import { restoreBackup } from '../scripts/restore';
import { Store } from './database';
import type { Product } from '../shared/types';

it('opens an existing v3 SQLite copy twice and restores the original SKU, price, settings and photo from backup', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'vitrina-v3-upgrade-'));
  const original = path.join(directory, 'original');
  const uploads = path.join(original, 'uploads');
  const image = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.webp';
  const picture = await sharp({
    create: { width: 40, height: 40, channels: 3, background: '#444' },
  })
    .webp()
    .toBuffer();
  const item: Product = {
    id: 'legacy-saby-sweatshirt',
    sku: 'US-000392',
    name: 'Тестовый свитшот',
    brand: 'Тест',
    category: 'Свитшоты',
    price: 24990.55,
    hasSizes: true,
    images: ['/uploads/' + image],
    stock: { L: 1, M: 0 },
    sizes: ['L', 'M'],
    availability: 'available',
    published: true,
    isDemo: false,
    version: 7,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
  };
  try {
    await mkdir(uploads, { recursive: true });
    await writeFile(path.join(uploads, image), picture);
    const legacy = new DatabaseSync(path.join(original, 'store.sqlite'));
    try {
      legacy.exec(`
        CREATE TABLE products(id TEXT PRIMARY KEY,sku TEXT UNIQUE NOT NULL,data TEXT NOT NULL);
        CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
        CREATE TABLE sessions(token TEXT PRIMARY KEY,user TEXT NOT NULL,csrf TEXT NOT NULL,expires INTEGER NOT NULL);
        PRAGMA user_version=3;
      `);
      legacy
        .prepare('INSERT INTO products VALUES (?,?,?)')
        .run(item.id, item.sku, JSON.stringify(item));
      legacy
        .prepare('INSERT INTO settings VALUES (?,?)')
        .run('manager', 'fixture_manager');
      legacy.prepare('INSERT INTO settings VALUES (?,?)').run('snow', 'off');
    } finally {
      legacy.close();
    }

    for (let visit = 0; visit < 2; visit += 1) {
      const current = new Store(original);
      try {
        expect(current.get(item.id)).toEqual(item);
        expect(current.setting('snow')).toBe('off');
        expect(current.setting('manager')).toBe('fixture_manager');
        expect(current.db.prepare('PRAGMA user_version').get()).toEqual({
          user_version: 3,
        });
      } finally {
        current.close();
      }
    }

    const backup = await makeBackup(original, path.join(directory, 'backups'));
    const restored = path.join(directory, 'clean-restore');
    await restoreBackup(backup, restored);
    expect(await readdir(path.join(restored, 'uploads'))).toEqual([image]);
    expect(await readFile(path.join(restored, 'uploads', image))).toEqual(
      picture,
    );
    const check = new Store(restored);
    try {
      expect(check.get(item.id)).toEqual(item);
      expect(check.setting('snow')).toBe('off');
      expect(check.setting('manager')).toBe('fixture_manager');
    } finally {
      check.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
