import { useEffect, useRef, useState } from 'react';
import './illustration-pilot.css';

const wrap = (i: number) => ((i % 24) + 24) % 24;

function localUrl(value: string) {
  try {
    const url = new URL(value, location.href);
    return url.origin === location.origin && /^https?:$/.test(url.protocol)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export default function IllustrationPilot({
  pair,
  trusted,
}: {
  pair: [string, string];
  trusted: boolean;
}) {
  const sources = pair.map(localUrl);
  const [confirmed, setConfirmed] = useState(false);
  const [masks, setMasks] = useState<[File | null, File | null]>([null, null]);
  const [frames, setFrames] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [visibleFrame, setVisibleFrame] = useState(0);
  const [method, setMethod] = useState<string>();
  const timer = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const worker = useRef<Worker | null>(null);
  const urls = useRef<string[]>([]);
  const gesture = useRef<{
    id: number;
    x: number;
    y: number;
    start: number;
    axis?: 'x' | 'y';
  } | null>(null);

  function release() {
    worker.current?.terminate();
    worker.current = null;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    urls.current.forEach((url) => URL.revokeObjectURL(url));
    urls.current = [];
    gesture.current = null;
  }
  useEffect(() => () => release(), []);
  useEffect(() => {
    const src = frames[index];
    if (!src || index === visibleFrame) return;
    let active = true;
    const pending = new Image();
    pending.src = src;
    void pending.decode().then(
      () => {
        if (active) setVisibleFrame(index);
      },
      () => {
        if (active) setError('Не удалось показать следующий ракурс.');
      },
    );
    return () => {
      active = false;
    };
  }, [index, visibleFrame, frames]);

  function reset() {
    release();
    setFrames([]);
    setIndex(0);
    setVisibleFrame(0);
    setMethod(undefined);
    setBusy(false);
    setError('');
  }

  function run() {
    if (!trusted && !confirmed) return;
    reset();
    if (
      !sources[0] ||
      !sources[1] ||
      !window.Worker ||
      !window.OffscreenCanvas
    ) {
      setError(
        'На этом устройстве расчёт недоступен. Исходные фото не изменились.',
      );
      return;
    }
    try {
      const job = new Worker(
        new URL('../illustration/pilot.worker.mjs', import.meta.url),
        { type: 'module' },
      );
      worker.current = job;
      setBusy(true);
      const finish = (data: {
        frames?: Blob[];
        error?: string;
        method?: string;
      }) => {
        if (worker.current !== job) return;
        job.terminate();
        worker.current = null;
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = null;
        setBusy(false);
        if (!data.frames || data.frames.length !== 24) {
          setError(data.error || 'Расчёт не завершён.');
          return;
        }
        urls.current = data.frames.map((blob) => URL.createObjectURL(blob));
        setMethod(data.method);
        setFrames(urls.current);
      };
      job.onmessage = ({ data }) => finish(data);
      job.onerror = () => finish({ error: 'Ошибка локального расчёта.' });
      timer.current = window.setTimeout(
        () => finish({ error: 'Расчёт занял слишком много времени.' }),
        24000,
      );
      job.postMessage(masks[0] && masks[1] ? masks : sources);
    } catch {
      release();
      setBusy(false);
      setError('Не удалось запустить локальный расчёт.');
    }
  }

  if (!sources[0] || !sources[1]) return null;

  return (
    <section
      className="illustration-pilot"
      aria-label="Локальная 3D-визуализация"
    >
      <strong>3D-визуализация · Боковые стороны приблизительные</strong>
      <p>
        Только для проверки. Ничего не сохраняется и не показывается
        покупателям.
      </p>
      <div className="illustration-originals">
        {sources.map((src, i) => (
          <figure key={src}>
            <img
              src={src!}
              loading="lazy"
              alt={
                trusted || confirmed
                  ? i
                    ? 'Исходная спинка'
                    : 'Исходный перед'
                  : 'Фото ' + (i + 1)
              }
            />
            <figcaption>
              {trusted || confirmed
                ? i
                  ? 'Спинка'
                  : 'Перед'
                : 'Фото ' + (i + 1)}
            </figcaption>
          </figure>
        ))}
      </div>
      {!trusted && (
        <label className="illustration-confirm">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => {
              reset();
              setConfirmed(event.currentTarget.checked);
            }}
          />{' '}
          Подтверждаю: первое фото — перед, второе — спинка
        </label>
      )}
      <details>
        <summary>Подставить прозрачные маски той же пары</summary>
        <p>
          Если у исходников нет прозрачности, выберите две PNG/WebP-маски этих
          же фото. Файлы не загружаются на сервер.
        </p>
        {(['Маска переда', 'Маска спинки'] as const).map((label, i) => (
          <label key={label}>
            {label}
            <input
              type="file"
              accept="image/png,image/webp"
              onChange={(event) => {
                reset();
                const file = event.currentTarget.files?.[0] ?? null;
                setMasks((prev) => (i ? [prev[0], file] : [file, prev[1]]));
              }}
            />
          </label>
        ))}
      </details>
      <button
        type="button"
        onClick={busy || frames.length ? reset : run}
        disabled={
          (!trusted && !confirmed) ||
          (!busy && !frames.length && Boolean(masks[0]) !== Boolean(masks[1]))
        }
      >
        {busy
          ? 'Отменить расчёт'
          : frames.length
            ? 'Оставить фото'
            : 'Рассчитать локально'}
      </button>
      {busy && <p role="status">Рассчитываем 24 ракурса…</p>}
      {error && <p role="alert">{error} Исходные фото не изменились.</p>}
      {frames.length > 0 && (
        <>
          <p className="illustration-mode">
            {method === 'estimated-volume'
              ? 'Объём оценён по двум фото; детали сбоку не подтверждены.'
              : '24 расчётных ракурса по двум исходным фото.'}
          </p>
          <img
            className="illustration-stage"
            src={frames[visibleFrame]}
            alt="Приближённый вид свитшота"
            draggable={false}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return;
              gesture.current = {
                id: e.pointerId,
                x: e.clientX,
                y: e.clientY,
                start: index,
              };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const g = gesture.current;
              if (!g || g.id !== e.pointerId) return;
              const dx = e.clientX - g.x,
                dy = e.clientY - g.y;
              if (!g.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= 8)
                g.axis = Math.abs(dx) > 1.25 * Math.abs(dy) ? 'x' : 'y';
              if (g.axis === 'x')
                setIndex(
                  wrap(
                    g.start +
                      Math.round((dx * 24) / e.currentTarget.clientWidth),
                  ),
                );
            }}
            onPointerUp={() => {
              gesture.current = null;
            }}
            onPointerCancel={() => {
              gesture.current = null;
            }}
            onLostPointerCapture={() => {
              gesture.current = null;
            }}
          />
          <input
            type="range"
            min={0}
            max={23}
            value={index}
            aria-label="Угол 3D-визуализации"
            aria-valuetext={index * 15 + '°'}
            onChange={(e) => setIndex(Number(e.currentTarget.value))}
          />
        </>
      )}
    </section>
  );
}
