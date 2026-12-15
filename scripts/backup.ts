import { DatabaseSync, backup } from 'node:sqlite';
import {
  mkdir,
  cp,
  rename,
  writeFile,
  rm,
  readFile,
  readdir,
  access,
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

// SQLite online backup includes committed WAL data. Uploaded media are immutable
// and retained after product deletion, so the subsequent copy contains every reference.
export async function makeBackup(dataDir: string, targetDir: string) {
  await mkdir(targetDir, { recursive: true });
  const name =
    new Date().toISOString().replaceAll(':', '-') + '-' + process.pid;
  const staging = path.join(targetDir, `.partial-${name}`),
    destination = path.join(targetDir, name);
  await mkdir(staging, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'store.sqlite'));
  try {
    await backup(db, path.join(staging, 'store.sqlite'));
    // Session cookies and CSRF tokens must not survive a restoration.
    const snapshot = new DatabaseSync(path.join(staging, 'store.sqlite'));
    snapshot.exec('DELETE FROM sessions; PRAGMA journal_mode=DELETE;');
    const references = (
      snapshot.prepare('SELECT data FROM products').all() as { data: string }[]
    ).flatMap((row) =>
      (JSON.parse(row.data).images as string[]).filter((image) =>
        image.startsWith('/uploads/'),
      ),
    );
    if (
      snapshot
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='cart_snapshots'",
        )
        .get()
    ) {
      for (const row of snapshot
        .prepare('SELECT data FROM cart_snapshots')
        .all() as { data: string }[]) {
        references.push(
          ...JSON.parse(row.data).items.flatMap((item: { images: string[] }) =>
            item.images.filter((image) => image.startsWith('/uploads/')),
          ),
        );
      }
    }
    if (
      snapshot
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE name='saby_media' AND type='table'",
        )
        .get()
    ) {
      for (const row of snapshot
        .prepare('SELECT original,optimized,ai_path FROM saby_media')
        .all() as {
        original: string;
        optimized: string;
        ai_path: string | null;
      }[])
        references.push(
          row.original,
          row.optimized,
          ...(row.ai_path ? [row.ai_path] : []),
        );
    }
    snapshot.close();
    await cp(path.join(dataDir, 'uploads'), path.join(staging, 'uploads'), {
      recursive: true,
      filter: (source) => !path.basename(source).endsWith('.tmp'),
    });
    for (const image of references)
      await access(path.join(staging, image.slice(1)));
    const files = [
      'store.sqlite',
      ...(await readdir(path.join(staging, 'uploads'))).map(
        (f) => `uploads/${f}`,
      ),
    ];
    const hashes: Record<string, string> = {};
    for (const file of files)
      hashes[file] = createHash('sha256')
        .update(await readFile(path.join(staging, file)))
        .digest('hex');
    await writeFile(
      path.join(staging, 'manifest.json'),
      JSON.stringify({ createdAt: new Date().toISOString(), hashes }, null, 2),
    );
    await rename(staging, destination);
    return destination;
  } catch (e) {
    await rm(staging, { recursive: true, force: true });
    throw e;
  } finally {
    db.close();
  }
}
if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(
    await makeBackup(
      process.env.DATA_DIR ?? 'data',
      process.env.BACKUP_DIR ?? 'backups',
    ),
  );
}
