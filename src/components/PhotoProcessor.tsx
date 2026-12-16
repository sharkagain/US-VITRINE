import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { haptic } from '../platform';
import { ProductImage } from './ProductImage';
import { MaskCanvas } from './MaskCanvas';
import {
  photoBackground,
  type BrushStroke,
  type PhotoBackground,
} from '../../shared/photo';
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
    [mode, setMode] = useState<PhotoBackground>(
      photoBackground(image) === 'original' ? 'stone' : photoBackground(image),
    ),
    [busy, setBusy] = useState(false),
    [enabled, setEnabled] = useState(false),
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
      enabled: boolean;
      hasAlpha: boolean;
      hasMask?: boolean;
      warnings: string[];
    }>(`/api/admin/images/source?image=${encodeURIComponent(image)}`, {
      signal: abort.signal,
    })
      .then((v) => {
        setSource(v.source);
        setEnabled(v.enabled);
        setWarnings(v.warnings ?? []);
        if ((v.hasMask || v.hasAlpha) && image !== v.source) setMask(image);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => {
      abort.abort();
      controller.current?.abort();
    };
  }, [image]);
  const process = async (next: Exclude<PhotoBackground, 'original'>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setMode(next);
    controller.current = new AbortController();
    try {
      const value = await api<{ url: string; warnings: string[] }>(
        '/api/admin/images/process',
        {
          method: 'POST',
          signal: controller.current.signal,
          body: JSON.stringify({ image: source, background: next, cleanup: 0 }),
        },
      );
      setMask(value.url);
      setCleanup(0.4);
      setStrokes([]);
      setWarnings(value.warnings ?? []);
      haptic();
    } catch (e) {
      if (!controller.current.signal.aborted) setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    if (busy) return;
    setError('');
    if (mode === 'original' || !mask) {
      onApply(mode === 'original' ? source : image);
      onClose();
      return;
    }
    // Opening and confirming an existing mask without edits must not
    // regenerate it, duplicate a variant, or compound alpha refinement.
    if (
      mask === image &&
      mode === photoBackground(image) &&
      !cleanup &&
      !strokes.length
    ) {
      onApply(image);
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
          background: mode,
          cleanup,
          strokes,
        }),
      });
      onApply(result.url);
      haptic();
      onClose();
    } catch (e) {
      if (!controller.current.signal.aborted) setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const choose = (next: PhotoBackground) => {
    setTool(null);
    setMode(next);
    if (next !== 'original' && !mask && enabled) void process(next);
  };
  return (
    <dialog
      ref={dialog}
      className="photo-processor photo-editor"
      aria-label="Обработка фотографии"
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
      <div className="editor-backgrounds" aria-label="Фон фотографии">
        {(['stone', 'white', 'transparent', 'original'] as const).map((v) => (
          <button
            type="button"
            key={v}
            aria-pressed={mode === v}
            aria-label={
              v === 'white'
                ? 'Удалить фон — белый'
                : v === 'transparent'
                  ? 'Удалить фон — прозрачный'
                  : v === 'stone'
                    ? 'US STONE'
                    : 'Оригинал'
            }
            disabled={busy || (v !== 'original' && !mask && !enabled)}
            onClick={() => choose(v)}
          >
            {v === 'stone'
              ? 'US STONE'
              : v === 'white'
                ? 'Белый'
                : v === 'transparent'
                  ? 'Прозрачный'
                  : 'Оригинал'}
          </button>
        ))}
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
        <figure className={`editor-stage surface-${mode}`}>
          {mask && mode !== 'original' ? (
            <MaskCanvas
              source={source}
              mask={mask}
              cleanup={cleanup}
              strokes={strokes}
              tool={busy ? null : tool}
              radius={radius}
              background={mode}
              onStroke={(stroke) => setStrokes((v) => [...v, stroke])}
            />
          ) : (
            <ProductImage
              src={mode === 'original' ? source : image}
              alt="Результат обработки"
            />
          )}
          <figcaption>
            {busy
              ? 'Обрабатываем…'
              : mode === 'stone'
                ? 'US STONE'
                : mode === 'white'
                  ? 'Белый фон'
                  : mode === 'transparent'
                    ? 'Прозрачный фон'
                    : 'Оригинал'}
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
      {mask && mode !== 'original' && (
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
      {!enabled && (
        <p className="notice">
          Нейросеть выключена. Можно вернуть оригинал или исправить готовую
          маску.
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="editor-footer">
        <button
          type="button"
          disabled={busy || !enabled}
          onClick={() => void process(mode === 'original' ? 'stone' : mode)}
        >
          {mask ? 'Повторить удаление фона' : 'Удалить фон'}
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy}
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
