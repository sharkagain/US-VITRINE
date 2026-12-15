import { readFile, mkdir, cp, readdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
export async function restoreBackup(source: string, target: string) {
  const manifest = JSON.parse(
    await readFile(path.join(source, 'manifest.json'), 'utf8'),
  ) as { hashes: Record<string, string> };
  if (!manifest.hashes || !manifest.hashes['store.sqlite'])
    throw new Error('Манифест резервной копии повреждён');
  for (const [file, hash] of Object.entries(manifest.hashes)) {
    if (
      file !== 'store.sqlite' &&
      !/^uploads\/(?:[a-f0-9-]+\.webp|[a-f0-9]{64}-source\.bin)$/.test(file)
    )
      throw new Error('Недопустимый путь в резервной копии');
    const actual = createHash('sha256')
      .update(await readFile(path.join(source, file)))
      .digest('hex');
    if (actual !== hash) throw new Error(`Повреждён файл ${file}`);
  }
  await mkdir(target, { recursive: true });
  if ((await readdir(target)).length)
    throw new Error(
      'Восстановление разрешено только в пустой каталог. Сначала остановите сервис и сохраните текущие данные.',
    );
  await cp(
    path.join(source, 'store.sqlite'),
    path.join(target, 'store.sqlite'),
  );
  await cp(path.join(source, 'uploads'), path.join(target, 'uploads'), {
    recursive: true,
  });
  const db = new DatabaseSync(path.join(target, 'store.sqlite'));
  try {
    const result = db.prepare('PRAGMA integrity_check').get() as {
      integrity_check: string;
    };
    if (result.integrity_check !== 'ok')
      throw new Error('Проверка SQLite не пройдена');
    db.exec('DELETE FROM sessions');
  } finally {
    db.close();
  }
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const source = process.argv[2];
  if (!source) throw new Error('Укажите путь к копии');
  await restoreBackup(source, process.env.DATA_DIR ?? 'data');
  console.log('Данные восстановлены; сессии сотрудников сброшены');
}
