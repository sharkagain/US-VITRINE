import { it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../database';
import { SabyQueue } from './queue';
import { demoProducts } from '../../src/catalog';
import { makeBackup } from '../../scripts/backup';
import { restoreBackup } from '../../scripts/restore';
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});
function setup() {
  const directory = mkdtempSync(path.join(tmpdir(), 'saby-queue-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const store = new Store(directory);
  cleanups.push(() => store.close());
  return { directory, store, queue: new SabyQueue(store.db) };
}
it('сохраняет 300 уникальных заданий и прогресс при повторной постановке и перезапуске', () => {
  const { directory, store, queue } = setup();
  const run = queue.begin('full', 'selected-scope', 0);
  for (let i = 0; i < 300; i++)
    for (let repeat = 0; repeat < 2; repeat++)
      queue.enqueue(run, 'item', `product-${i}`, { externalRef: String(i) }, 0);
  expect(queue.progress(run)).toEqual([{ status: 'pending', count: 300 }]);
  for (let i = 0; i < 5; i++) {
    const job = queue.claim('worker-1', i * 10)!;
    expect(queue.complete(job, i * 10 + 1)).toBe(true);
  }
  store.close();
  const restarted = new Store(directory);
  cleanups.push(() => restarted.close());
  const other = new SabyQueue(restarted.db);
  expect(other.progress(run)).toEqual([
    { status: 'done', count: 5 },
    { status: 'pending', count: 295 },
  ]);
  for (let i = 0; i < 295; i++) {
    const job = other.claim('worker-2', 100 + i * 10)!;
    expect(other.complete(job, 101 + i * 10)).toBe(true);
  }
  expect(other.finish(run)).toBe(true);
  expect(other.claim('worker-2', 4000)).toBeNull();
});
it('сериализует разные циклы через две SQLite-сессии и блокирует устаревшие lease', () => {
  const { directory, queue } = setup();
  const run = queue.begin('full', 'scope');
  queue.enqueue(run, 'item', 'one', {}, 0);
  queue.enqueue(run, 'photo', 'two', {}, 0);
  const secondStore = new Store(directory);
  cleanups.push(() => secondStore.close());
  const second = new SabyQueue(secondStore.db);
  const first = queue.claim('one', 0, 1000)!;
  expect(second.claim('two', 1)).toBeNull();
  expect(queue.renew(first, 500, 1000)).toBe(true);
  expect(second.claim('two', 1100)).toBeNull();
  const recovered = second.claim('two', 1600, 1000)!;
  expect(recovered.id).toBe(first.id);
  expect(recovered.lease).not.toBe(first.lease);
  expect(queue.complete(first, 1700)).toBe(false);
  expect(second.complete(recovered, 1701)).toBe(true);
  expect(queue.claim('one', 1800)).not.toBeNull();
});
it('пауза, возобновление и отмена не теряют задания и не разблокируют активную работу раньше окончания', () => {
  const { queue } = setup();
  const run = queue.begin('test', 'scope', 0);
  queue.enqueue(run, 'photo', 'one', {}, 0);
  queue.enqueue(run, 'photo', 'two', {}, 0);
  queue.pause(run);
  expect(queue.claim('w', 0)).toBeNull();
  queue.resume(run);
  const job = queue.claim('w', 1)!;
  queue.cancel(run);
  const next = queue.begin('stock', 'scope', 2);
  queue.enqueue(next, 'stock', 'new', {}, 2);
  expect(queue.claim('w2', 3)).toBeNull();
  expect(queue.complete(job, 4)).toBe(false);
  expect(queue.claim('w2', 5)?.runId).toBe(next);
  expect(queue.finish(run)).toBe(false);
});
it('не освобождает чужую работу по неверному ID и приоритизирует остатки перед фото', () => {
  const { queue } = setup();
  const run = queue.begin('full', 'scope', 0);
  queue.enqueue(run, 'photo', 'image', {}, 0);
  queue.enqueue(run, 'stock', 'stock', {}, 0);
  const job = queue.claim('worker', 1)!;
  expect(job.kind).toBe('stock');
  expect(queue.complete({ ...job, id: 'wrong' }, 2)).toBe(false);
  expect(queue.claim('other', 3)).toBeNull();
  expect(queue.complete(job, 4)).toBe(true);
  expect(queue.claim('other', 5)?.kind).toBe('photo');
});
it('учитывает Retry-After и backoff, не считает ошибки полным каталогом, разрешает ручной повтор', () => {
  const { queue } = setup();
  const run = queue.begin('full', 'scope', 0);
  queue.enqueue(run, 'item', 'item', {}, 0);
  const first = queue.claim('w', 0)!;
  expect(queue.retry(first, 'rate_limit', 1, 60000)).toBe(true);
  expect(queue.claim('w', 60000)).toBeNull();
  let time = 60001;
  for (let i = 0; i < 4; i++) {
    const job = queue.claim('w', time)!;
    expect(queue.retry(job, 'schema', time + 1)).toBe(true);
    time += 300001;
  }
  expect(queue.progress(run)).toEqual([{ status: 'failed', count: 1 }]);
  expect(queue.finish(run)).toBe(false);
  queue.retryFailures(run, time);
  const again = queue.claim('w', time)!;
  expect(again.attempts).toBe(1);
  expect(queue.complete(again, time + 1)).toBe(true);
  expect(queue.finish(run)).toBe(true);
});
it('не хранит секреты или произвольные сообщения ошибок и не позволяет пересекающиеся активные scope', () => {
  const { queue } = setup();
  const run = queue.begin('full', 'scope', 0);
  expect(() => queue.begin('stock', 'scope')).toThrow();
  for (const field of [
    'app_secret',
    'secretKey',
    'access_token',
    'Authorization',
    'X-SBISAccessToken',
  ])
    expect(() =>
      queue.enqueue(run, 'item', field, {
        nested: { [field]: 'must-not-persist' },
      }),
    ).toThrow('Credentials');
  queue.enqueue(run, 'item', 'safe', {}, 0);
  const job = queue.claim('w', 1)!;
  expect(() => queue.retry(job, 'raw secret' as never, 2)).toThrow('redacted');
  expect(queue.complete(job, 3)).toBe(true);
});
it('добавочная схема сохраняет товары/настройки/v3, backup и восстановление незавершённой очереди', async () => {
  const { directory, store, queue } = setup();
  const original = store.write(
    { ...demoProducts[0] },
    'manual-product',
    undefined,
    'ORIGINAL-SKU',
  );
  store.setSetting('manager', 'original_manager');
  const run = queue.begin('test', 'scope', 0);
  queue.enqueue(run, 'photo', 'image', {}, 0);
  queue.pause(run);
  const backups = mkdtempSync(path.join(tmpdir(), 'saby-backups-'));
  cleanups.push(() => rmSync(backups, { recursive: true, force: true }));
  const snapshot = await makeBackup(directory, backups);
  const restoredDir = path.join(backups, 'restored');
  await restoreBackup(snapshot, restoredDir);
  const restored = new Store(restoredDir);
  cleanups.push(() => restored.close());
  const restoredQueue = new SabyQueue(restored.db);
  expect(restored.get(original.id)).toEqual(original);
  expect(restored.setting('manager')).toBe('original_manager');
  expect(restored.db.prepare('PRAGMA user_version').get()).toMatchObject({
    user_version: 3,
  });
  expect(restoredQueue.claim('w', 1)).toBeNull();
  restoredQueue.resume(run);
  expect(restoredQueue.claim('w', 2)?.runId).toBe(run);
});
