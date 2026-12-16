import { useCallback, useEffect, useRef, useState } from 'react';
import './illustration-pilot.css';
import type { ShapeProfile } from '../illustration/profile-catalog.mjs';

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

export default function IllustrationPilot(props: {
  pair: [string, string];
  trusted: boolean;
  launchRequest?: IllustrationLaunchRequest;
  profile?: ShapeProfile;
  confirmClosedJacket?: boolean;
  onApproved?: (frames?: Blob[]) => void;
}) {
  return <Pilot key={JSON.stringify(props.pair)} {...props} />;
}

export type IllustrationLaunchRequest = {
  id: number;
  pair: [string, string];
  evidence: 'seller-confirmed' | 'exact-match-front-back';
  masks?: [string, string];
};

function Pilot({
  pair,
  trusted,
  launchRequest,
  profile = 'sweatshirt',
  confirmClosedJacket = false,
  onApproved,
}: {
  pair: [string, string];
  trusted: boolean;
  launchRequest?: IllustrationLaunchRequest;
  profile?: ShapeProfile;
  confirmClosedJacket?: boolean;
  onApproved?: (frames?: Blob[]) => void;
}) {
  const [approved, setApproved] = useState(false);
  const output = useRef<Blob[]>([]);
  const handler = useRef(onApproved);
  handler.current = onApproved;
  const [front, back] = pair.map(localUrl);
  const automatic =
    launchRequest &&
    (launchRequest.evidence === 'seller-confirmed' ||
      launchRequest.evidence === 'exact-match-front-back') &&
    Number.isSafeInteger(launchRequest.id) &&
    front &&
    back &&
    front !== back &&
    localUrl(launchRequest.pair[0]) === front &&
    localUrl(launchRequest.pair[1]) === back
      ? launchRequest
      : undefined;
  const [maskFront, maskBack] = automatic?.masks?.map(localUrl) ?? [];
  const allowedAutomatic =
    automatic &&
    (automatic.masks
      ? maskFront && maskBack && maskFront !== maskBack
      : automatic.evidence === 'seller-confirmed');
  const automaticId = allowedAutomatic ? automatic!.id : undefined;
  const lastAutomaticId = useRef<number | undefined>(undefined);
  const panel = useRef<HTMLElement>(null);
  const canRun = trusted || automaticId !== undefined;
  const fromSupplier =
    automaticId !== undefined &&
    automatic?.evidence === 'exact-match-front-back';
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

  const release = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    urls.current.forEach((url) => URL.revokeObjectURL(url));
    urls.current = [];
    gesture.current = null;
  }, []);
  useEffect(
    () => () => {
      release();
      handler.current?.();
    },
    [release],
  );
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

  const reset = useCallback(() => {
    release();
    handler.current?.();
    setApproved(false);
    output.current = [];
    setFrames([]);
    setIndex(0);
    setVisibleFrame(0);
    setMethod(undefined);
    setBusy(false);
    setError('');
  }, [release]);

  const run = useCallback(
    (auto: boolean) => {
      if (auto ? automaticId === undefined : !canRun && !confirmed) return;
      reset();
      if (profile === 'jacket' && !confirmClosedJacket) {
        setError(
          'Сначала подтвердите тип куртки кнопкой «Найти и обработать».',
        );
        return;
      }
      if (
        !front ||
        !back ||
        front === back ||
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
          output.current = data.frames;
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
        const originals = [front, back];
        job.postMessage({
          profile,
          confirmClosedJacket,
          inputs: auto
            ? maskFront && maskBack
              ? [maskFront, maskBack]
              : originals
            : masks[0] && masks[1]
              ? masks
              : maskFront && maskBack
                ? [maskFront, maskBack]
                : originals,
        });
      } catch {
        release();
        setBusy(false);
        setError('Не удалось запустить локальный расчёт.');
      }
    },
    [
      automaticId,
      profile,
      confirmClosedJacket,
      canRun,
      confirmed,
      front,
      back,
      maskFront,
      maskBack,
      masks,
      release,
      reset,
    ],
  );

  useEffect(() => {
    if (automaticId === undefined || lastAutomaticId.current === automaticId)
      return;
    // Defer until after effect setup; Strict Mode replays setup and its cleanup.
    const start = window.setTimeout(() => {
      lastAutomaticId.current = automaticId;
      panel.current?.scrollIntoView?.({ block: 'start' });
      run(true);
    }, 0);
    return () => window.clearTimeout(start);
  }, [automaticId, run]);

  if (!front || !back || front === back) return null;
  const sources = [front, back];

  return (
    <section
      className="illustration-pilot"
      ref={panel}
      aria-label="Локальная 3D-визуализация"
    >
      <strong>3D-визуализация · Боковые стороны приблизительные</strong>
      <p>
        {onApproved
          ? 'Без отметки ниже обзор останется только в редакторе.'
          : 'Только для проверки. Ничего не сохраняется и не показывается покупателям.'}
      </p>
      {fromSupplier && <p>Перед и спинка с фото поставщика.</p>}
      <div className="illustration-originals">
        {sources.map((src, i) => (
          <figure key={src}>
            <img
              src={src}
              loading="lazy"
              alt={
                canRun || confirmed
                  ? i
                    ? 'Исходная спинка'
                    : 'Исходный перед'
                  : 'Фото ' + (i + 1)
              }
            />
            <figcaption>
              {canRun || confirmed
                ? i
                  ? 'Спинка'
                  : 'Перед'
                : 'Фото ' + (i + 1)}
            </figcaption>
          </figure>
        ))}
      </div>
      {!canRun && (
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
        onClick={busy || frames.length ? reset : () => run(false)}
        disabled={
          (!canRun && !confirmed) ||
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
          {onApproved && (
            <label className="illustration-confirm">
              <input
                type="checkbox"
                checked={approved}
                onChange={(e) => {
                  setApproved(e.target.checked);
                  onApproved(e.target.checked ? output.current : undefined);
                }}
              />{' '}
              Добавить 3D-визуализацию при сохранении
            </label>
          )}
          <p className="illustration-mode">
            {method === 'estimated-volume'
              ? 'Объём оценён по двум фото; детали сбоку не подтверждены.'
              : '24 расчётных ракурса по двум исходным фото, не съёмка 360°.'}
          </p>
          <img
            className="illustration-stage"
            src={frames[visibleFrame]}
            alt="Приближённый вид товара"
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
