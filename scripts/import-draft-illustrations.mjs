import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync, backup } from 'node:sqlite';
import {
  access,
  chmod,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
} from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { z } from 'zod';
import { prepareIllustration } from './prepare-illustration.mjs';

const digest = (b) => createHash('sha256').update(b).digest('hex');
const frameDigest = (rows) =>
  digest(Buffer.concat(rows.map((x) => Buffer.from(x, 'hex'))));
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const upload = z
  .string()
  .regex(/^\/uploads\/[0-9a-f-]{36}(?:-a[0-9]+)?\.webp$/);
const schema = z
  .object({
    schemaVersion: z.literal(1),
    items: z
      .array(
        z
          .object({
            id: z.uuid(),
            sku: z.string().regex(/^US-\d{6,}$/),
            version: z.number().int().positive(),
            front: upload,
            back: upload,
            frontSha256: hash,
            backSha256: hash,
            framesSha256: z.array(hash).length(24).optional(),
            framesDigest: hash.optional(),
            profile: z.enum(['sweatshirt', 'tshirt', 'hoodie', 'jacket']),
            confirmClosedJacket: z.literal(true).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(30),
  })
  .strict();

function candidate(db, r) {
  const row = db
    .prepare('SELECT data FROM products WHERE id=? AND sku=?')
    .get(r.id, r.sku);
  if (!row) throw Error('карточка не найдена');
  const p = JSON.parse(row.data);
  if (
    p.id !== r.id ||
    p.sku !== r.sku ||
    p.published !== false ||
    p.isDemo !== false ||
    p.archivedAt ||
    p.spin360 ||
    !p.images?.includes(r.front) ||
    !p.images?.includes(r.back)
  )
    throw Error('карточка не подходит или исходные фото заменены');
  if (p.illustration360) {
    const media = p.illustration360;
    if (
      media.kind === 'illustration' &&
      media.approved === true &&
      media.frames.length === 24 &&
      (() => {
        const approvedHashes = media.frames.map((url) => {
          const file = db
            .prepare(
              'SELECT bytes FROM illustration_frames WHERE product=? AND url=?',
            )
            .get(r.id, url);
          return file && digest(file.bytes);
        });
        return approvedHashes.every(Boolean) && checkFrames(r, approvedHashes);
      })()
    )
      return { p, unchanged: true };
    throw Error('другая сохранённая визуализация; не заменяю');
  }
  if (p.version !== r.version) throw Error('версия карточки изменилась');
  return { p, unchanged: false };
}

async function source(dir, url, sha) {
  const file = join(dir, basename(url));
  const info = await stat(file);
  if (
    (await realpath(file)) !== file ||
    !info.isFile() ||
    info.size > 8 * 1024 * 1024
  )
    throw Error('небезопасный путь к исходнику');
  if (digest(await readFile(file)) !== sha)
    throw Error('контрольная сумма исходного фото изменилась');
  return file;
}
function checkFrames(r, hashes) {
  return (
    (!r.framesSha256 || r.framesSha256.every((h, i) => h === hashes[i])) &&
    (!r.framesDigest || r.framesDigest === frameDigest(hashes))
  );
}
async function pack(tmp, r, a, b) {
  const prepared = await prepareIllustration({
    dir: tmp,
    front: a,
    back: b,
    profile: r.profile,
    surface: 'white',
    confirmClosedJacket: r.confirmClosedJacket,
  });
  const { manifest, directory } = prepared;
  if (
    manifest.inputs[0] !== r.frontSha256 ||
    manifest.inputs[1] !== r.backSha256 ||
    manifest.frameSize !== 640 ||
    manifest.frames.length !== 24
  )
    throw Error('пакет создан не из проверенных исходников');
  const hashes = [],
    seen = new Set(),
    frames = [];
  let bytes = 0;
  for (let i = 0; i < 24; i++) {
    const frame = manifest.frames[i],
      f = String(i).padStart(2, '0') + '.webp';
    const image = await readFile(join(directory, f));
    if (
      frame.angle !== i * 15 ||
      frame.file !== f ||
      frame.sha256 !== digest(image) ||
      image.length > 524288
    )
      throw Error('кадр отличается от проверенного пакета');
    const img = sharp(image, { limitInputPixels: 409600, failOn: 'warning' }),
      meta = await img.metadata();
    if (
      meta.width !== 640 ||
      meta.height !== 640 ||
      meta.format !== 'webp' ||
      (meta.pages ?? 1) !== 1
    )
      throw Error('неверный размер или формат кадра');
    seen.add(digest(await img.raw().toBuffer()));
    frames.push(image);
    hashes.push(frame.sha256);
    bytes += image.length;
  }
  if (!checkFrames(r, hashes))
    throw Error('Кадры отличаются от проверенной серии.');
  if (seen.size !== 24 || bytes > 4 * 1024 * 1024)
    throw Error('повтор кадров или превышен лимит размера');
  await rm(directory, { recursive: true, force: true });
  return { frames, bytes };
}

export async function importDraftIllustrations({
  dataDir,
  planFile,
  apply = false,
  backupDir,
}) {
  let planText;
  if (planFile === '-') {
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 500000) throw Error('План слишком большой.');
      chunks.push(chunk);
    }
    planText = Buffer.concat(chunks).toString('utf8');
  } else {
    if ((await stat(planFile)).size > 500000)
      throw Error('План слишком большой.');
    planText = await readFile(planFile, 'utf8');
  }
  const { items } = schema.parse(JSON.parse(planText));
  for (const key of ['id', 'sku'])
    if (new Set(items.map((x) => x[key])).size !== items.length)
      throw Error('План содержит дубли.');
  for (const r of items)
    if (
      r.front === r.back ||
      r.frontSha256 === r.backSha256 ||
      (!r.framesDigest && !r.framesSha256) ||
      (r.framesSha256 && new Set(r.framesSha256).size !== 24) ||
      (r.profile === 'jacket' && !r.confirmClosedJacket)
    )
      throw Error(r.sku + ': непроверенные исходники или кадры.');
  const uploads = await realpath(join(dataDir, 'uploads'));
  const path = join(dataDir, 'store.sqlite');
  await access(path);
  const reader = new DatabaseSync(path, { readOnly: true });
  const tmp = await mkdtemp(join(tmpdir(), 'vitrina-draft-spins-'));
  const results = [],
    queued = [];
  let backupPath;
  try {
    for (const r of items) {
      try {
        const { unchanged } = candidate(reader, r);
        const a = await source(uploads, r.front, r.frontSha256),
          b = await source(uploads, r.back, r.backSha256);
        if (unchanged) results.push({ sku: r.sku, status: 'unchanged' });
        else {
          queued.push({ r, ...(await pack(tmp, r, a, b)) });
          results.push({ sku: r.sku, status: 'verified' });
        }
      } catch (e) {
        results.push({ sku: r.sku, status: 'blocked', reason: e.message });
      }
    }
    if (!apply || !queued.length || results.some((x) => x.status === 'blocked'))
      return { applied: 0, results };
    if (!backupDir)
      throw Error(
        'Для записи укажите --backup-dir с существующей папкой бэкапов.',
      );
    const backupFolder = await realpath(backupDir);
    if (backupFolder === uploads || backupFolder.startsWith(uploads + '/'))
      throw Error('Нельзя хранить резервную копию в uploads.');
    backupPath = join(
      backupFolder,
      'before-draft-illustrations-' + randomUUID() + '.sqlite',
    );
    await backup(reader, backupPath);
    await chmod(backupPath, 0o600);
    const snapshot = new DatabaseSync(backupPath);
    try {
      if (
        snapshot
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='sessions'",
          )
          .get()
      )
        snapshot.exec(
          'DELETE FROM sessions; PRAGMA journal_mode=DELETE; VACUUM;',
        );
    } finally {
      snapshot.close();
    }
    const writer = new DatabaseSync(path, { timeout: 5000 });
    try {
      writer.exec('BEGIN IMMEDIATE');
      for (const r of items) {
        const checked = candidate(writer, r);
        if (
          checked.unchanged !==
          results.some((x) => x.sku === r.sku && x.status === 'unchanged')
        )
          throw Error(r.sku + ': состояние изменилось во время подготовки');
        await source(uploads, r.front, r.frontSha256);
        await source(uploads, r.back, r.backSha256);
      }
      writer.exec(`CREATE TABLE IF NOT EXISTS illustration_frames(
    url TEXT PRIMARY KEY,product TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE, bytes BLOB NOT NULL);
    CREATE INDEX IF NOT EXISTS illustration_product ON illustration_frames(product);`);
      const current = writer
        .prepare(
          'SELECT coalesce(sum(length(bytes)),0) AS size FROM illustration_frames',
        )
        .get().size;
      if (current + queued.reduce((a, x) => a + x.bytes, 0) > 1024 ** 3)
        throw Error('Хранилище визуализаций заполнено.');
      const insert = writer.prepare(
        'INSERT INTO illustration_frames(url,product,bytes) VALUES(?,?,?)',
      );
      const write = writer.prepare('UPDATE products SET data=? WHERE id=?');
      const audit = writer.prepare(
        "INSERT INTO audit(actor,action,target,createdAt) VALUES(0,'offline_approve_illustration',?,?)",
      );
      for (const { r, frames } of queued) {
        const { p } = candidate(writer, r),
          packId = randomUUID(),
          now = new Date().toISOString();
        const urls = frames.map((file, i) => {
          const url = '/api/illustrations/' + packId + '/' + i + '.webp';
          insert.run(url, r.id, file);
          return url;
        });
        write.run(
          JSON.stringify({
            ...p,
            version: p.version + 1,
            updatedAt: now,
            illustration360: {
              kind: 'illustration',
              approved: true,
              frames: urls,
            },
          }),
          r.id,
        );
        audit.run(r.id, now);
      }
      writer.exec('COMMIT');
      for (const row of results)
        if (row.status === 'verified') row.status = 'applied';
      return { applied: queued.length, backupPath, results };
    } catch (e) {
      if (writer.isTransaction) writer.exec('ROLLBACK');
      throw e;
    } finally {
      writer.close();
    }
  } finally {
    reader.close();
    await rm(tmp, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  basename(process.argv[1]) === 'import-draft-illustrations.mjs'
) {
  try {
    const { values } = parseArgs({
      options: {
        plan: { type: 'string' },
        'data-dir': { type: 'string' },
        'backup-dir': { type: 'string' },
        apply: { type: 'boolean' },
      },
    });
    if (!values.plan)
      throw Error(
        'Укажите --plan; запись требует --apply --backup-dir, по умолчанию проверка.',
      );
    const result = await importDraftIllustrations({
      dataDir: resolve(values['data-dir'] ?? process.env.DATA_DIR ?? 'data'),
      planFile: values.plan,
      apply: values.apply,
      backupDir: values['backup-dir'],
    });
    console.log(JSON.stringify(result, null, 2));
    if (result.results.some((x) => x.status === 'blocked'))
      process.exitCode = 1;
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
