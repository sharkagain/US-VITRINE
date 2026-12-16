import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { haptic } from '../platform';
import { ProductImage } from './ProductImage';
import { MaskCanvas } from './MaskCanvas';
import type { BrushStroke } from '../../shared/photo';
const warningText: Record<string, string> = {
  mask_uncertain:
    'Модель не уверена в силуэте. Оригинал сохранён: уточните маску кистями.',
  mask_coverage: 'Проверьте силуэт и края: площадь маски необычна.',
  edges_uncertain:
    'Много неопределённых краёв. Проверьте светлую ткань и мелкие детали.',
  mask_review_required:
    'Сравните с оригиналом: проверьте края, патчи и тонкие детали. Если маска обрезала вещь, верните участок кистью или оставьте оригинал.',
  interior_repaired:
    'Восстановлены небольшие участки внутри силуэта. Проверьте патчи, просветы и логотипы.',
};
export function PhotoProcessor({
  image,
  onApply,
  onClose,
}: {
  image: string;
  onApply: (url: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    controller = useRef<AbortController | null>(null);
  const [source, setSource] = useState(image),
    [mask, setMask] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [warnings, setWarnings] = useState<string[]>([]),
    [cleanup, setCleanup] = useState(0),
    [radius, setRadius] = useState(0.025),
    [tool, setTool] = useState<'restore' | 'erase' | null>(null),
    [strokes, setStrokes] = useState<BrushStroke[]>([]),
    [compare, setCompare] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    dialog.current?.showModal();
    void api<{
      source: string;
      maskSource?: string;
      hasMask?: boolean;
      warnings: string[];
    }>(`/api/admin/images/source?image=${encodeURIComponent(image)}`, {
      signal: abort.signal,
    })
      .then((v) => {
        setSource(v.source);
        setWarnings(v.warnings ?? []);
        if (v.maskSource) setMask(v.maskSource);
        else if (v.hasMask && image !== v.source) setMask(image);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => {
      abort.abort();
      controller.current?.abort();
    };
  }, [image]);
  const apply = async () => {
    if (busy) return;
    setError('');
    if (!mask) return;
    if (!cleanup && !strokes.length) {
      onClose();
      return;
    }
    setBusy(true);
    controller.current = new AbortController();
    try {
      const result = await api<{ url: string }>('/api/admin/images/refine', {
        method: 'POST',
        signal: controller.current.signal,
        body: JSON.stringify({
          image: mask,
          background: 'stone',
          cleanup,
          strokes,
        }),
      });
      if (/-a5\.webp$/.test(image)) {
        const centered = await api<{
          results: { url?: string; warning?: string }[];
        }>('/api/admin/images/center-series', {
          method: 'POST',
          signal: controller.current.signal,
          body: JSON.stringify({ images: [result.url] }),
        });
        const final = centered.results[0];
        if (!final?.url || final.warning)
          throw new Error('Снимок не выровнен. Оставили прежний вариант.');
        onApply(final.url);
      } else {
        onApply(result.url);
      }
      haptic();
      onClose();
    } catch (e) {
      if (!controller.current.signal.aborted) setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="photo-processor photo-editor"
      aria-label="Кисть для маски фотографии"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="filter-head">
        <div>
          <span className="editor-eyebrow">US STUDIO</span>
          <h2>Фотография</h2>
        </div>
        <button type="button" aria-label="Закрыть обработку" onClick={onClose}>
          ×
        </button>
      </div>
      <button
        className="editor-compare"
        type="button"
        aria-pressed={compare}
        onClick={() => setCompare((v) => !v)}
      >
        Сравнить оригинал и результат
      </button>
      <div className={`photo-comparison ${compare ? '' : 'single'}`}>
        {compare && (
          <figure>
            <ProductImage src={source} alt="Оригинал фотографии" />
            <figcaption>Оригинал</figcaption>
          </figure>
        )}
        <figure className="editor-stage surface-stone">
          {mask ? (
            <MaskCanvas
              source={source}
              mask={mask}
              cleanup={cleanup}
              strokes={strokes}
              tool={busy ? null : tool}
              radius={radius}
              background="stone"
              onStroke={(stroke) => setStrokes((v) => [...v, stroke])}
            />
          ) : (
            <ProductImage src={source} alt="Результат обработки" />
          )}
          <figcaption>
            {busy ? 'Обрабатываем…' : mask ? 'US STONE' : 'Исходник'}
          </figcaption>
        </figure>
      </div>
      {warnings.length > 0 && (
        <div className="editor-warning" role="status">
          {warnings.map((w) => (
            <p key={w}>
              {warningText[w] ??
                'Проверьте края и мелкие детали перед применением.'}
            </p>
          ))}
        </div>
      )}
      {mask && (
        <>
          <label className="editor-slider">
            Очистка краёв <output>{Math.round(cleanup * 100)}%</output>
            <input
              aria-label="Интенсивность очистки краёв"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={cleanup}
              onChange={(e) => setCleanup(Number(e.target.value))}
              disabled={busy}
            />
          </label>
          <div className="editor-tools">
            {(['restore', 'erase'] as const).map((v) => (
              <button
                type="button"
                key={v}
                aria-pressed={tool === v}
                disabled={busy}
                onClick={() => setTool(tool === v ? null : v)}
              >
                {v === 'restore' ? 'Восстановить' : 'Удалить фон кистью'}
              </button>
            ))}
            <button
              type="button"
              disabled={busy || !strokes.length}
              onClick={() => setStrokes((v) => v.slice(0, -1))}
            >
              Отменить штрих
            </button>
          </div>
          {tool && (
            <label className="editor-slider">
              Размер кисти
              <input
                aria-label="Размер кисти"
                type="range"
                min={0.005}
                max={0.1}
                step={0.005}
                value={radius}
                onChange={(e) => setRadius(Number(e.target.value))}
              />
            </label>
          )}
          <p className="muted">
            Кисти изменяют только маску. Цвет и детали берутся из оригинала.{' '}
            {strokes.length}/80 штрихов.
          </p>
        </>
      )}
      {!mask && (
        <p className="notice">Готовой маски нет. Исходник не изменён.</p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="editor-footer">
        {source !== image && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              onApply(source);
              onClose();
            }}
          >
            Вернуть оригинал
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={busy || !mask || (!cleanup && !strokes.length)}
          onClick={() => void apply()}
        >
          {busy ? 'Обрабатываем…' : 'Применить фотографию'}
        </button>
        <button
          type="button"
          className="reset"
          onClick={() => {
            controller.current?.abort();
            onClose();
          }}
        >
          Отмена
        </button>
      </div>
    </dialog>
  );
}
