import { DatabaseSync } from 'node:sqlite';
import { constants } from 'node:fs';
import {
  copyFile,
  lstat,
  readFile,
  mkdir,
  statfs,
  mkdtemp,
  rm,
} from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { makeBackup } from '../../scripts/backup';
import {
  catalogueRecord,
  defaultConfig,
  digest,
  imageUrl,
  SabyError,
} from './contracts';
import type { SabyService } from './service';

// Caller stops the app. Never attaches/replaces the production database.
export async function adoptSavedCatalogue(
  service: SabyService,
  sourceDir: string,
  backupDir: string,
) {
  const target = service.store;
  if (path.resolve(sourceDir) === path.resolve(target.directory))
    throw new SabyError('adopt_same_database');
  for (const name of [
    sourceDir,
    path.join(sourceDir, 'uploads'),
    path.join(sourceDir, 'store.sqlite'),
    path.join(target.directory, 'uploads'),
  ]) {
    if ((await lstat(name)).isSymbolicLink())
      throw new SabyError('adopt_symlink');
  }
  // A WAL database may need writable -shm even for a read-only connection.
  // Copy metadata/sidecars to private tmp; originals/photos remain mounted read-only.
  const snapshot = await mkdtemp('/tmp/vitrina-saby-metadata-');
  let source: DatabaseSync | undefined;
  try {
    let bytes = 0;
    for (const file of [
      'store.sqlite',
      'store.sqlite-wal',
      'store.sqlite-shm',
    ]) {
      const from = path.join(sourceDir, file);
      try {
        const stat = await lstat(from);
        if (
          !stat.isFile() ||
          stat.isSymbolicLink() ||
          (bytes += stat.size) > 64 * 1024 * 1024
        )
          throw new SabyError('adopt_metadata_file');
        await copyFile(
          from,
          path.join(snapshot, file),
          constants.COPYFILE_EXCL,
        );
      } catch (e) {
        if (
          file === 'store.sqlite' ||
          (e as NodeJS.ErrnoException).code !== 'ENOENT'
        )
          throw e;
      }
    }
    source = new DatabaseSync(path.join(snapshot, 'store.sqlite'), {
      readOnly: true,
    });
    if (Object.values(source.prepare('PRAGMA quick_check').get()!)[0] !== 'ok')
      throw new SabyError('adopt_integrity');
    const run = source
      .prepare(
        "SELECT m.id,m.config FROM saby_meta m JOIN saby_runs r ON r.id=m.id WHERE m.intent='full' AND r.scope='saby-data' AND r.status='completed' ORDER BY m.created DESC LIMIT 1",
      )
      .get() as { id: string; config: string } | undefined;
    if (
      !run ||
      (
        source
          .prepare(
            "SELECT COUNT(*) n FROM saby_runs WHERE status IN ('running','paused')",
          )
          .get() as { n: number }
      ).n
    )
      throw new SabyError('adopt_source_incomplete');
    const scope = JSON.parse(run.config);
    if (scope.companyId !== 259 || scope.warehouseId !== 291)
      throw new SabyError('adopt_source_scope');
    const records = (
      source
        .prepare(
          'SELECT data FROM saby_stage WHERE run_id=? ORDER BY external_id',
        )
        .all(run.id) as { data: string }[]
    ).map((row) => catalogueRecord.parse(JSON.parse(row.data)));
    if (
      !records.length ||
      records.length > 10000 ||
      records.some((r) => r.isParent || !r.externalId) ||
      new Set(records.map((r) => r.id)).size !== records.length ||
      new Set(records.map((r) => r.externalId)).size !== records.length
    )
      throw new SabyError('adopt_source_records');
    const marker = 'saby_adoption_' + digest([run.id, records]);
    const existing = target.setting(marker);
    if (existing)
      return { ...JSON.parse(existing), alreadyQueued: true, copiedFiles: 0 };
    const backup = await makeBackup(target.directory, backupDir);
    const media = source
      .prepare(
        'SELECT key,url,original,optimized,etag,modified FROM saby_media',
      )
      .all() as {
      key: string;
      url: string;
      original: string;
      optimized: string;
      etag: string | null;
      modified: string | null;
    }[];
    let copied = 0;
    for (const row of media) {
      if (imageUrl(row.url) !== row.url || digest(row.url) !== row.key)
        throw new SabyError('adopt_media_identity');
      for (const field of ['original', 'optimized'] as const) {
        const fragment = row[field];
        if (!/^\/uploads\/[a-f0-9-]+(?:-source\.bin|\.webp)$/.test(fragment))
          throw new SabyError('adopt_media_path');
        const from = path.join(sourceDir, fragment.slice(1)),
          to = path.join(target.directory, fragment.slice(1));
        const stat = await lstat(from);
        if (
          !stat.isFile() ||
          stat.isSymbolicLink() ||
          stat.size > 32 * 1024 * 1024
        )
          throw new SabyError('adopt_media_file');
        const bytes = await readFile(from),
          hash = createHash('sha256').update(bytes).digest('hex');
        if (
          field === 'original' &&
          !path.basename(fragment).startsWith(hash + '-')
        )
          throw new SabyError('adopt_original_digest');
        let exists = false;
        try {
          const dest = await lstat(to);
          if (!dest.isFile() || dest.isSymbolicLink())
            throw new SabyError('adopt_target_file');
          exists = true;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        }
        if (exists) {
          if (
            createHash('sha256')
              .update(await readFile(to))
              .digest('hex') !== hash
          )
            throw new SabyError('adopt_media_conflict');
        } else {
          const disk = await statfs(target.directory);
          if (
            Number(disk.bavail) * Number(disk.bsize) <
            576 * 1024 * 1024 + bytes.length
          )
            throw new SabyError('storage');
          await mkdir(path.dirname(to), { recursive: true });
          await copyFile(from, to, constants.COPYFILE_EXCL);
          copied++;
        }
      }
    }
    // Existing work is retained in the backup; cancel old Saby work before changing its mode.
    for (const r of target.db
      .prepare("SELECT id FROM saby_runs WHERE status IN ('running','paused')")
      .all() as { id: string }[])
      service.queue.cancel(r.id);
    target.db.exec('BEGIN IMMEDIATE');
    try {
      service.saveConfig({
        ...service.config(),
        inventoryMode: 'catalogue',
        catalogueMode: 'general',
        folder: null,
        pagination: 'page',
        firstPage: 0,
        arrayPaths: {
          ...service.config().arrayPaths,
          ...defaultConfig().arrayPaths,
        },
        outcomePath: ['outcome', 'hasMore'],
        arrayEncoding: 'json',
        costUnit: 'rubles',
        imageAuth: scope.imageAuth ?? 'sbis-token',
        sizeRule: scope.sizeRule ?? defaultConfig().sizeRule,
        colorRule: scope.colorRule ?? defaultConfig().colorRule,
        companyId: 259,
        warehouseId: 291,
        paused: false,
        enabled: true,
        autoImport: true,
      });
      const config = { ...service.config(), confirmed: true };
      target.setSetting('saby_config', JSON.stringify(config));
      for (const folder of source
        .prepare('SELECT id,parent,name FROM saby_folders')
        .all() as { id: number; parent: number | null; name: string }[])
        target.db
          .prepare(
            'INSERT OR IGNORE INTO saby_folders(id,parent,name) VALUES(?,?,?)',
          )
          .run(folder.id, folder.parent, folder.name);
      for (const m of media) {
        target.db
          .prepare(
            'INSERT OR IGNORE INTO saby_media(key,url,original,optimized,etag,modified) VALUES(?,?,?,?,?,?)',
          )
          .run(m.key, m.url, m.original, m.optimized, m.etag, m.modified);
        target.db
          .prepare('INSERT OR IGNORE INTO media(path,createdAt) VALUES(?,?)')
          .run(m.optimized, new Date().toISOString());
      }
      const id = service.begin('prices');
      // Seed the normal queue from the proven complete snapshot, with no new API scan.
      target.db
        .prepare(
          "UPDATE saby_jobs SET status='done',kind='reconciliation',dedupe_key='saved-catalogue' WHERE run_id=? AND status='pending'",
        )
        .run(id);
      for (const record of records)
        target.db
          .prepare(
            'INSERT INTO saby_stage(run_id,external_id,data) VALUES(?,?,?)',
          )
          .run(id, record.externalId!, JSON.stringify(record));
      target.setSetting('saby_last_full', String(Date.now()));
      target.setSetting('saby_last_catalogue', String(Date.now()));
      const result = {
        backup,
        run: id,
        records: records.length,
        cachedPhotos: media.length,
        copiedFiles: copied,
        mode: 'catalogue',
      };
      target.setSetting(marker, JSON.stringify(result));
      target.db.exec('COMMIT');
      return result;
    } catch (e) {
      target.db.exec('ROLLBACK');
      throw e;
    }
  } finally {
    source?.close();
    await rm(snapshot, { recursive: true, force: true });
  }
}
