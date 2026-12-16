import { ApiError, api } from './api';

export type SabyRunEntry = {
  id: string;
  name: string;
  sku: string;
  color?: string;
  version: number;
  previousImages: string[];
  status: 'pending' | 'applied' | 'skipped' | 'conflict' | 'restored';
  appliedVersion?: number;
  reason?: string;
};
export type SabyPhotoRun = {
  id: string;
  status: 'running' | 'finished';
  createdAt: string;
  entries: SabyRunEntry[];
};
export type SabyPhotoHistory = {
  id: string;
  created_at: string;
  status: SabyPhotoRun['status'];
};
export type SabyPhotoRunState = {
  eligible: number;
  run: SabyPhotoRun | null;
  excluded?: {
    archived: number;
    manual: number;
    noPhoto: number;
    noProvenance: number;
  };
  history?: SabyPhotoHistory[];
};
type Preparation = {
  images: string[];
  failed: number;
  status: 'ready' | 'incomplete' | 'no_match';
  warnings: string[];
};
export type RetryPhotoStep = <T>(fn: () => Promise<T>) => Promise<T>;
type Advance = { run: SabyPhotoRun };
type IO = {
  prepare: (
    images: readonly string[],
    signal: AbortSignal,
    retry: RetryPhotoStep,
  ) => Promise<Preparation>;
  apply: (
    run: SabyPhotoRun,
    item: SabyRunEntry,
    images: string[],
    signal: AbortSignal,
  ) => Promise<Advance>;
  skip: (
    run: SabyPhotoRun,
    item: SabyRunEntry,
    reason: string,
    signal: AbortSignal,
  ) => Promise<Advance>;
  finish: (run: SabyPhotoRun, signal: AbortSignal) => Promise<Advance>;
  delay?: (ms: number, signal: AbortSignal) => Promise<void>;
};
type Progress = { run: SabyPhotoRun; current?: string; waitingMs?: number };
const maxRetries = 2;
const waitDefault = 61_000;
const maxWait = 90_000;
const variant = /^\/uploads\/[a-f0-9-]+-a5\.webp$/;
const aborted = () => new DOMException('Aborted', 'AbortError');

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(aborted());
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    function stop() {
      clearTimeout(timer);
      reject(aborted());
    }
    signal.addEventListener('abort', stop, { once: true });
  });
}
function statusOf(error: unknown) {
  return typeof error === 'object' && error && 'status' in error
    ? error.status
    : undefined;
}
export async function retrySabyRateLimit<T>(
  task: () => Promise<T>,
  signal: AbortSignal,
  onWait: (ms: number) => void,
  delay = sleep,
) {
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) throw aborted();
    try {
      return await task();
    } catch (error) {
      if (signal.aborted) throw aborted();
      if (statusOf(error) !== 429 || attempt >= maxRetries) throw error;
      const hint =
        typeof error === 'object' && error && 'retryAfterMs' in error
          ? Number(error.retryAfterMs)
          : NaN;
      // Do not ignore a server wait larger than our short retry budget.
      if (Number.isFinite(hint) && hint > maxWait) throw error;
      const wait = Number.isFinite(hint) ? Math.max(1000, hint) : waitDefault;
      onWait(wait);
      await delay(wait, signal);
      onWait(0);
    }
  }
}

function safeImages(previous: readonly string[], next: readonly string[]) {
  // For this owner operation, an old slot may only stay the same or acquire
  // a centered derivative. The server independently verifies actual ancestry.
  if (!previous.length || previous.length !== next.length) return false;
  return next.every((url, i) => url === previous[i] || variant.test(url));
}

export async function continueSabyPhotoRun(
  initial: SabyPhotoRun,
  io: IO,
  signal: AbortSignal,
  notify: (progress: Progress) => void,
): Promise<{
  run: SabyPhotoRun;
  outcome: 'finished' | 'paused' | 'rate_limit' | 'offline';
}> {
  let run = initial;
  let consecutiveFailures = 0;
  let previousPending = run.entries.filter(
    ({ status }) => status === 'pending',
  ).length;
  try {
    while (run.status === 'running') {
      if (signal.aborted) return { run, outcome: 'paused' };
      const entry = run.entries.find(({ status }) => status === 'pending');
      if (!entry) {
        const finished = await retrySabyRateLimit(
          () => io.finish(run, signal),
          signal,
          (waitingMs) => notify({ run, waitingMs }),
          io.delay,
        );
        run = finished.run;
        notify({ run });
        break;
      }
      const current = entry.sku;
      const retry = <T>(fn: () => Promise<T>) =>
        retrySabyRateLimit(
          fn,
          signal,
          (waitingMs) => notify({ run, current, waitingMs }),
          io.delay,
        );
      notify({ run, current });
      const result = entry.previousImages.length
        ? await io.prepare(entry.previousImages, signal, retry)
        : undefined;
      if (signal.aborted) return { run, outcome: 'paused' };
      const original = entry.previousImages;
      const good = Boolean(result && safeImages(original, result.images));
      const changed = Boolean(
        good && result?.images.some((url, i) => url !== original[i]),
      );
      const reason = !original.length
        ? 'no_photo'
        : !good
          ? 'unsafe_result'
          : result?.failed
            ? 'processing_failed'
            : result?.warnings.length
              ? 'needs_review'
              : 'unchanged';
      let advance: Advance;
      if (changed && result) {
        try {
          advance = await retry(() =>
            io.apply(run, entry, result.images, signal),
          );
        } catch (error) {
          if (signal.aborted || ![400, 422].includes(Number(statusOf(error))))
            throw error;
          // The server may reject a suspected replacement that looks valid
          // to the browser. Preserve the old gallery and move to the next item.
          advance = await retry(() =>
            io.skip(run, entry, 'unsafe_result', signal),
          );
        }
      } else {
        advance = await retry(() => io.skip(run, entry, reason, signal));
      }
      run = advance.run;
      notify({ run });
      // If the server rejected advancement, avoid repeatedly resubmitting
      // the same work until the owner refreshes/resumes.
      const pending = run.entries.filter(
        ({ status }) => status === 'pending',
      ).length;
      if (run.status === 'running' && pending >= previousPending)
        return { run, outcome: 'paused' };
      previousPending = pending;
      consecutiveFailures =
        reason === 'processing_failed' && !changed
          ? consecutiveFailures + 1
          : 0;
      if (consecutiveFailures >= 3 && pending)
        return { run, outcome: 'offline' };
    }
    return { run, outcome: 'finished' };
  } catch (error) {
    return {
      run,
      outcome: signal.aborted
        ? 'paused'
        : statusOf(error) === 429
          ? 'rate_limit'
          : 'offline',
    };
  }
}

const root = '/api/admin/saby-photo-runs';
export const getSabyPhotoRun = (signal?: AbortSignal) =>
  api<SabyPhotoRunState>(root, { signal });
export const getSabyPhotoHistoryRun = (id: string, signal?: AbortSignal) =>
  api<{ run: SabyPhotoRun }>(root + '/' + encodeURIComponent(id), { signal });
export const postSabyPhotoRun = <T = Advance>(
  path: string,
  body: unknown,
  signal?: AbortSignal,
) =>
  api<T>(root + path, { method: 'POST', signal, body: JSON.stringify(body) });
const key = (run: SabyPhotoRun) => '/' + encodeURIComponent(run.id);
function withEntry(run: SabyPhotoRun, entry: SabyRunEntry): Advance {
  return {
    run: {
      ...run,
      entries: run.entries.map((row) => (row.id === entry.id ? entry : row)),
    },
  };
}
const compact = async (
  run: SabyPhotoRun,
  action: string,
  value: unknown,
  signal: AbortSignal,
) =>
  withEntry(
    run,
    (
      await postSabyPhotoRun<{ entry: SabyRunEntry }>(
        key(run) + action + '?compact=1',
        value,
        signal,
      )
    ).entry,
  );
export const sabyPhotoIO = (prepare: IO['prepare']): IO => ({
  prepare,
  apply: (run, item, images, signal) =>
    compact(
      run,
      '/apply',
      {
        id: item.id,
        version: item.version,
        previousImages: item.previousImages,
        images,
      },
      signal,
    ),
  skip: (run, item, reason, signal) =>
    compact(run, '/skip', { id: item.id, reason }, signal),
  finish: (run, signal) => postSabyPhotoRun(key(run) + '/finish', {}, signal),
});
export const cancelSabyPhotoRun = (run: SabyPhotoRun) =>
  postSabyPhotoRun(key(run) + '/finish', { cancelPending: true });
export const restoreSabyProductPhoto = (
  run: SabyPhotoRun,
  id: string,
  signal: AbortSignal,
) => compact(run, '/restore', { id }, signal);
export const describeSabyError = (error: unknown) =>
  error instanceof ApiError && error.status === 403
    ? 'Управлять очередью может только владелец.'
    : 'Не удалось обновить очередь. Попробуйте ещё раз.';
