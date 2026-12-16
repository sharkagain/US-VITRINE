import { useEffect, useRef, useState } from 'react';
import { prepareExistingProductPhotos } from '../auto-product-photos';
import {
  cancelSabyPhotoRun,
  continueSabyPhotoRun,
  describeSabyError,
  getSabyPhotoRun,
  getSabyPhotoHistoryRun,
  postSabyPhotoRun,
  restoreSabyProductPhoto,
  retrySabyRateLimit,
  sabyPhotoIO,
  type SabyPhotoRun,
  type SabyPhotoRunState,
  type SabyRunEntry,
} from '../saby-photo-run';
import './saby-photo-runs.css';

const reasons: Record<string, string> = {
  no_photo: 'Нет фото',
  unchanged: 'Фото уже готовы',
  processing_failed: 'Не удалось обработать',
  needs_review: 'Маска требует проверки',
  unsafe_result: 'Исходник оставлен',
  cancelled: 'Отменено',
};

export function SabyPhotoRuns({ onChanged }: { onChanged: () => void }) {
  const [eligible, setEligible] = useState<number>();
  const [excluded, setExcluded] = useState<SabyPhotoRunState['excluded']>();
  const [history, setHistory] = useState<
    NonNullable<SabyPhotoRunState['history']>
  >([]);
  const [run, setRun] = useState<SabyPhotoRun | null>(null);
  const [working, setWorking] = useState<'processing' | 'undo' | 'cancel'>();
  const [message, setMessage] = useState('');
  const [current, setCurrent] = useState<string>();
  const [waiting, setWaiting] = useState(0);
  const alive = useRef(false);
  const busy = useRef<AbortController | undefined>(undefined);

  const refresh = async (signal?: AbortSignal) => {
    const next = await getSabyPhotoRun(signal);
    if (alive.current) {
      setEligible(next.eligible);
      setExcluded(next.excluded);
      setHistory(next.history ?? []);
      setRun(next.run);
    }
    return next.run;
  };
  useEffect(() => {
    alive.current = true;
    const init = new AbortController();
    void refresh(init.signal).catch((error) => {
      if (!init.signal.aborted) setMessage(describeSabyError(error));
    });
    return () => {
      alive.current = false;
      init.abort();
      busy.current?.abort();
      busy.current = undefined;
    };
  }, []);

  const action = async (
    kind: typeof working,
    work: (signal: AbortSignal) => Promise<void>,
  ) => {
    if (busy.current) return;
    const controller = new AbortController();
    busy.current = controller;
    setWorking(kind);
    setWaiting(0);
    setMessage('');
    const execute = async () => {
      if (navigator.locks?.request) {
        await navigator.locks.request(
          'vitrina-saby-photo-runs',
          { ifAvailable: true },
          async (lock) => {
            if (!lock) {
              if (alive.current)
                setMessage('Очередь уже открыта в другой вкладке.');
              return;
            }
            await work(controller.signal);
          },
        );
      } else {
        await work(controller.signal);
      }
    };
    try {
      await execute();
    } catch (error) {
      if (alive.current && !controller.signal.aborted)
        setMessage(describeSabyError(error));
    } finally {
      if (busy.current === controller) busy.current = undefined;
      if (alive.current) {
        setWorking(undefined);
        setCurrent(undefined);
        setWaiting(0);
        void refresh().catch(() => undefined);
      }
    }
  };

  const start = () =>
    action('processing', async (signal) => {
      // Read the latest state before continuing; a write from a previously
      // closed tab may have reached the server after its response was lost.
      const saved = await refresh(signal);
      const next =
        saved?.status === 'running'
          ? saved
          : (await postSabyPhotoRun('', {}, signal)).run;
      if (signal.aborted || !alive.current) return;
      setRun(next);
      const result = await continueSabyPhotoRun(
        next,
        sabyPhotoIO((images, photoSignal, retry) =>
          prepareExistingProductPhotos(images, {
            signal: photoSignal,
            strictWarnings: true,
            retry,
          }),
        ),
        signal,
        ({ run: updated, current: sku, waitingMs }) => {
          if (!alive.current) return;
          setRun(updated);
          setCurrent(sku);
          setWaiting(waitingMs ?? 0);
        },
      );
      if (!alive.current) return;
      setRun(result.run);
      if (result.outcome === 'finished') setMessage('Обработка завершена.');
      if (result.outcome === 'paused') setMessage('Очередь на паузе.');
      if (result.outcome === 'offline')
        setMessage('Не удалось продолжить обработку. Прогресс сохранён.');
      if (result.outcome === 'rate_limit')
        setMessage('Лимит обработки. Продолжите позже.');
      onChanged();
    });

  const undo = (historyId?: string) => {
    if (
      !window.confirm(
        'Вернуть прежние фотографии для товаров из этой очереди? Более свежие правки сохранятся.',
      )
    )
      return;
    void action('undo', async (signal) => {
      let latest: SabyPhotoRun | null = historyId
        ? (await getSabyPhotoHistoryRun(historyId, signal)).run
        : await refresh(signal);
      if (!latest || latest.status !== 'finished') return;
      const applied = latest.entries.filter(
        ({ status }) => status === 'applied',
      );
      if (!applied.length) {
        setMessage('В этой очереди нет применённых фото.');
        return;
      }
      for (const entry of applied) {
        if (signal.aborted) return;
        setCurrent(entry.sku);
        const snapshot: SabyPhotoRun = latest;
        const response = await retrySabyRateLimit<{ run: SabyPhotoRun }>(
          () => restoreSabyProductPhoto(snapshot, entry.id, signal),
          signal,
          setWaiting,
        );
        latest = response.run;
        if (!alive.current) return;
        if (!historyId) setRun(latest);
      }
      setMessage('Откат завершён. Конфликты отмечены в итогах.');
      onChanged();
    });
  };

  const cancel = () => {
    if (
      !run ||
      !window.confirm(
        'Отменить оставшиеся товары? Уже обновлённые фото сохранятся и их можно будет вернуть.',
      )
    )
      return;
    void action('cancel', async () => {
      const result = await cancelSabyPhotoRun(run);
      if (!alive.current) return;
      setRun(result.run);
      setMessage('Оставшиеся товары отменены.');
      onChanged();
    });
  };

  const totals = (run?.entries ?? []).reduce(
    (counts, entry) => ({
      ...counts,
      [entry.status]: counts[entry.status] + 1,
    }),
    { pending: 0, applied: 0, skipped: 0, conflict: 0, restored: 0 },
  );
  const remaining = run?.status === 'running';
  const review = (run?.entries ?? []).filter(
    ({ status }) => status === 'skipped' || status === 'conflict',
  );
  return (
    <details className="saby-photo-runs">
      <summary>Фото товаров СБИС</summary>
      <section>
        {run ? (
          <>
            <progress
              aria-label="Ход обработки фотографий СБИС"
              value={run.entries.length - totals.pending}
              max={run.entries.length || 1}
            />
            <p>
              Обработано {run.entries.length - totals.pending} из{' '}
              {run.entries.length}
            </p>
            <p>
              Обновлено: {totals.applied} · Пропущено: {totals.skipped}
              {totals.conflict ? ' · Конфликты: ' + totals.conflict : ''}
              {totals.restored ? ' · Возвращено: ' + totals.restored : ''}
            </p>
          </>
        ) : eligible !== undefined ? (
          <p>Подходящих карточек: {eligible}</p>
        ) : null}
        {!run &&
          excluded &&
          Boolean(excluded.noPhoto || excluded.noProvenance) && (
            <p>
              Без фото: {excluded.noPhoto} · Фото не подтверждены как
              импортированные: {excluded.noProvenance}
            </p>
          )}
        {working && (
          <p role="status">
            {waiting
              ? `Лимит обработки. Повтор примерно через ${Math.ceil(waiting / 1000)} с.`
              : current
                ? `Товар ${current}`
                : 'Подготавливаем очередь…'}
          </p>
        )}
        {message && <p role="status">{message}</p>}
        <div className="saby-photo-run-actions">
          {working === 'processing' || working === 'undo' ? (
            <button type="button" onClick={() => busy.current?.abort()}>
              Пауза
            </button>
          ) : (
            <button
              type="button"
              disabled={Boolean(working) || !(remaining || eligible)}
              onClick={() => void start()}
            >
              {remaining ? 'Продолжить обработку' : 'Обработать фото товаров'}
            </button>
          )}
          {remaining && !working && (
            <button type="button" onClick={cancel}>
              Отменить оставшиеся
            </button>
          )}
          {!remaining && totals.applied > 0 && (
            <button
              type="button"
              disabled={Boolean(working)}
              onClick={() => undo()}
            >
              Вернуть прежние фото
            </button>
          )}
        </div>
        {working === 'processing' && (
          <p>
            Оставьте вкладку открытой. После выхода обработку можно продолжить.
          </p>
        )}
        {!remaining &&
          history.some(
            (row) => row.id !== run?.id && row.status === 'finished',
          ) && (
            <details>
              <summary>Предыдущие очереди</summary>
              {history
                .filter(
                  (row) => row.id !== run?.id && row.status === 'finished',
                )
                .map((row, i) => (
                  <div key={row.id} className="saby-photo-run-actions">
                    <button
                      type="button"
                      disabled={Boolean(working)}
                      onClick={() => undo(row.id)}
                    >
                      Вернуть прежние фото ·{' '}
                      {new Date(row.created_at).toLocaleString('ru-RU')} (
                      {i + 1})
                    </button>
                  </div>
                ))}
            </details>
          )}
        {review.length > 0 && (
          <details>
            <summary>Почему пропущены ({review.length})</summary>
            <ul>
              {review
                .slice(-20)
                .reverse()
                .map((entry: SabyRunEntry) => (
                  <li key={entry.id}>
                    {entry.sku} ·{' '}
                    {entry.status === 'conflict'
                      ? 'Карточка изменилась'
                      : (reasons[entry.reason ?? ''] ?? 'Фото не изменено')}
                  </li>
                ))}
            </ul>
            {review.length > 20 && <p>Показаны последние 20.</p>}
          </details>
        )}
      </section>
    </details>
  );
}
