import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { sampleTee } from '../src/illustration/fixtures/tee.mjs';
import { prepareIllustration } from './prepare-illustration.mjs';
import { importDraftIllustrations } from './import-draft-illustrations.mjs';
const hash = (x) => createHash('sha256').update(x).digest('hex');
test('offline importer previews, rejects batch drift, backs up, binds reviewed draft and is idempotent', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'draft-import-test-'));
  const uploads = join(dataDir, 'uploads'),
    backupDir = join(dataDir, 'backup');
  await mkdir(uploads);
  await mkdir(backupDir);
  const db = new DatabaseSync(join(dataDir, 'store.sqlite'));
  try {
    db.exec(
      'CREATE TABLE products(id TEXT PRIMARY KEY,sku TEXT,data TEXT);CREATE TABLE audit(actor INTEGER,action TEXT,target TEXT,createdAt TEXT)',
    );
    const id = randomUUID(),
      sku = 'US-000001';
    const make = async (back) => {
      const img = sampleTee({ back }),
        name = randomUUID() + '-a3.webp',
        file = join(uploads, name);
      await sharp(Buffer.from(img.data), {
        raw: { channels: 4, width: img.width, height: img.height },
      })
        .webp({ lossless: true })
        .toFile(file);
      return { file, url: '/uploads/' + name, sha: hash(await readFile(file)) };
    };
    const a = await make(false),
      b = await make(true);
    const product = {
      id,
      sku,
      version: 9,
      isDemo: false,
      published: false,
      images: [a.url, b.url],
      stock: { M: 1 },
    };
    db.prepare('INSERT INTO products VALUES(?,?,?)').run(
      id,
      sku,
      JSON.stringify(product),
    );
    const { manifest } = await prepareIllustration({
      dir: dataDir,
      front: a.file,
      back: b.file,
      profile: 'tshirt',
    });
    const framesSha256 = manifest.frames.map((x) => x.sha256);
    const framesDigest = hash(
      Buffer.concat(framesSha256.map((x) => Buffer.from(x, 'hex'))),
    );
    const item = {
      id,
      sku,
      version: 9,
      front: a.url,
      back: b.url,
      frontSha256: a.sha,
      backSha256: b.sha,
      framesDigest,
      profile: 'tshirt',
    };
    const planFile = join(dataDir, 'plan.json');
    const plan = async (...items) =>
      writeFile(planFile, JSON.stringify({ schemaVersion: 1, items }));
    const options = { dataDir, backupDir, planFile };
    const read = () =>
      JSON.parse(
        db.prepare('SELECT data FROM products WHERE id=?').get(id).data,
      );
    await plan({ ...item, framesSha256 });
    assert.equal(
      (await importDraftIllustrations(options)).results[0].status,
      'verified',
    );
    assert.deepEqual(read(), product);
    assert.deepEqual(await readdir(backupDir), []);
    await plan(item, { ...item, id: randomUUID(), sku: 'US-000002' });
    assert.equal(
      (await importDraftIllustrations({ ...options, apply: true })).applied,
      0,
    );
    assert.deepEqual(read(), product);
    await plan({ ...item, framesDigest: '0'.repeat(64), framesSha256 });
    assert.equal(
      (await importDraftIllustrations({ ...options, apply: true })).results[0]
        .status,
      'blocked',
    );
    await plan(item);
    const result = await importDraftIllustrations({ ...options, apply: true });
    assert.equal(result.applied, 1);
    assert.equal(read().version, 10);
    assert.deepEqual(read().images, product.images);
    assert.equal(read().published, false);
    assert.equal(read().illustration360.frames.length, 24);
    const snapshot = new DatabaseSync(result.backupPath, { readOnly: true });
    try {
      assert.deepEqual(
        JSON.parse(snapshot.prepare('SELECT data FROM products').get().data),
        product,
      );
    } finally {
      snapshot.close();
    }
    assert.equal(
      (await importDraftIllustrations({ ...options, apply: true })).results[0]
        .status,
      'unchanged',
    );
    assert.equal((await readdir(backupDir)).length, 1);
  } finally {
    db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
