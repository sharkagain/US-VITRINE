import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { ProductImage } from './ProductImage';
import type { Product } from '../../shared/types';
import './photo-batch.css';

type Entry = {
  id: string;
  name: string;
  sku: string;
  before: string;
  after?: string;
  warnings?: string[];
  status: 'pending' | 'ready' | 'error' | 'applied' | 'restored' | 'conflict';
};
type Job = { id: string; paused: boolean; entries: Entry[] };
const route = '/api/admin/photo-batch';
const labels: Record<Entry['status'], string> = {
  pending: 'Ожидает',
  ready: 'Готово к просмотру',
  error: 'Ошибка. Обложка не изменена',
  applied: 'Применено',
  restored: 'Восстановлено',
  conflict: 'Карточка изменилась. Фото не заменено',
};
export function PhotoBatch({
  products,
  onChanged,
}: {
  products: Product[];
  onChanged: () => void;
}) {
  const [job, setJob] = useState<Job | null>(null);
  const [history, setHistory] = useState<Job[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [approved, setApproved] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [message, setMessage] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState(false);
  const mounted = useRef(false);

  const refresh = async () => {
    const data = await api<{
      job: Job | null;
      history: Job[];
      working: boolean;
    }>(route);
    if (mounted.current) {
      setJob(data.job);
      setHistory(data.history);
      setLoaded(true);
      setWorking(data.working);
    }
  };
  useEffect(() => {
    mounted.current = true;
    void refresh().catch((e: Error) => setMessage(e.message));
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!working || busy) return;
    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const data = await api<{
          job: Job | null;
          history: Job[];
          working: boolean;
        }>(route);
        if (!cancelled) {
          setJob(data.job);
          setHistory(data.history);
          setWorking(data.working);
        }
      } catch (e) {
        if (!cancelled) setMessage((e as Error).message);
      }
      if (!cancelled) timeout = setTimeout(poll, 800);
    };
    timeout = setTimeout(poll, 800);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [working, busy]);
  const post = (suffix: string, value: unknown) =>
    api<{ job: Job | null; working?: boolean }>(route + suffix, {
      method: 'POST',
      body: JSON.stringify(value),
    });
  const action = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    try {
      await fn();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const setPaused = (paused: boolean) => {
    if (!job || busy) return;
    return action(async () => {
      const result = await post('/' + job.id + '/pause', { paused });
      setJob(result.job);
      setWorking(Boolean(result.working));
    });
  };
  const items = products.filter((p) => {
    const first = p.images[0];
    const query = filter.toLocaleLowerCase().trim();
    return (
      !p.isDemo &&
      !(p as Product & { archivedAt?: string }).archivedAt &&
      !!first &&
      /^\/uploads\/[a-f0-9-]+\.webp$/.test(first) &&
      !/-a3\.webp$/.test(first) &&
      (p.name + ' ' + p.brand + ' ' + p.sku).toLocaleLowerCase().includes(query)
    );
  });
  const toggle = (ids: string[], id: string) =>
    ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id];
  const changePhotos = (
    target: Job,
    mode: 'apply' | 'restore',
    ids: string[],
  ) =>
    action(async () => {
      await post('/' + target.id + '/' + mode, { ids });
      setApproved([]);
      await refresh();
      onChanged();
    });
  return (
    <details className="photo-batch">
      <summary>Обложки US STONE</summary>
      <p>
        Выберите до восьми обложек. Предпросмотр не меняет витрину; исходные
        фото остаются. Подготовка продолжается после выхода из настроек.
      </p>
      {message && <p role="status">{message}</p>}
      {loaded && !job && (
        <>
          <label>
            Найти обложки по товару или артикулу
            <input value={filter} onChange={(e) => setFilter(e.target.value)} />
          </label>
          <div className="photo-batch-selection">
            {items.slice(0, 30).map((p) => (
              <label key={p.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(p.id)}
                  disabled={selected.length >= 8 && !selected.includes(p.id)}
                  onChange={() => setSelected(toggle(selected, p.id))}
                />
                {p.sku} · {p.name}
              </label>
            ))}
            {!items.length && <p>Подходящих обложек нет.</p>}
            {items.length > 30 && (
              <p>Сузьте поиск, чтобы увидеть остальные товары.</p>
            )}
          </div>
          <button
            type="button"
            disabled={busy || !selected.length}
            onClick={() =>
              void action(async () => {
                setJob((await post('', { ids: selected })).job);
                setSelected([]);
              })
            }
          >
            Создать очередь ({selected.length})
          </button>
        </>
      )}
      {job && (
        <>
          <p role="status">
            Просмотрено{' '}
            {job.entries.filter((v) => v.status !== 'pending').length} из{' '}
            {job.entries.length}
          </p>
          {job.entries.some((v) => v.status === 'pending') && (
            <>
              <button
                type="button"
                disabled={busy || !job.paused}
                onClick={() => void setPaused(false)}
              >
                Готовить предпросмотр
              </button>
              <button
                type="button"
                disabled={busy || job.paused}
                onClick={() => void setPaused(true)}
              >
                Пауза
              </button>
            </>
          )}
          {job.entries.map((entry) => (
            <article key={entry.id}>
              <h4>
                {entry.sku} · {entry.name}
              </h4>
              <p>{labels[entry.status]}</p>
              {entry.after && (
                <div className="photo-batch-pair">
                  <ProductImage src={entry.before} alt="Прежняя обложка" />
                  <ProductImage src={entry.after} alt="Обложка US STONE" />
                </div>
              )}
              {!!entry.warnings?.length && (
                <p>Проверьте края и мелкие детали перед подтверждением.</p>
              )}
              {entry.status === 'ready' && (
                <label>
                  <input
                    type="checkbox"
                    checked={approved.includes(entry.id)}
                    onChange={() => setApproved(toggle(approved, entry.id))}
                  />{' '}
                  Подтвердить эту обложку
                </label>
              )}
            </article>
          ))}
          <button
            type="button"
            disabled={busy || working || !approved.length}
            onClick={() => void changePhotos(job, 'apply', approved)}
          >
            Заменить отмеченные обложки ({approved.length})
          </button>
          <button
            type="button"
            disabled={busy || working}
            onClick={() =>
              void action(async () => {
                await api(route + '/' + job.id, { method: 'DELETE' });
                setApproved([]);
                await refresh();
              })
            }
          >
            Закрыть очередь
          </button>
        </>
      )}
      {[...(job ? [job] : []), ...history]
        .filter((v) => v.entries.some((e) => e.status === 'applied'))
        .map((record) => (
          <details key={record.id}>
            <summary>
              Вернуть прежние обложки (
              {record.entries.filter((v) => v.status === 'applied').length})
            </summary>
            {record.entries
              .filter((v) => v.status === 'applied')
              .map((entry) => (
                <button
                  type="button"
                  key={entry.id}
                  disabled={busy || working}
                  onClick={() =>
                    void changePhotos(record, 'restore', [entry.id])
                  }
                >
                  Восстановить {entry.sku} · {entry.name}
                </button>
              ))}
          </details>
        ))}
    </details>
  );
}
