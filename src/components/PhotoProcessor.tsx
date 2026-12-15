import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { haptic } from '../platform';
import { ProductImage } from './ProductImage';
export function PhotoProcessor({
  image,
  onApply,
  onClose,
}: {
  image: string;
  onApply: (url: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [source, setSource] = useState(image),
    [preview, setPreview] = useState(image),
    [mode, setMode] = useState<'original' | 'white' | 'transparent'>(
      image.endsWith('-a1.webp')
        ? 'white'
        : image.endsWith('-a2.webp')
          ? 'transparent'
          : 'original',
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [enabled, setEnabled] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    dialog.current?.showModal();
    void api<{ source: string; enabled: boolean }>(
      `/api/admin/images/source?image=${encodeURIComponent(image)}`,
      { signal: abort.signal },
    )
      .then((value) => {
        setSource(value.source);
        setEnabled(value.enabled);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => {
      abort.abort();
      controller.current?.abort();
    };
  }, [image]);
  const process = async (next: 'white' | 'transparent') => {
    if (busy) return;
    setMode(next);
    setBusy(true);
    setError('');
    controller.current = new AbortController();
    try {
      const result = await api<{ url: string }>('/api/admin/images/process', {
        method: 'POST',
        signal: controller.current.signal,
        body: JSON.stringify({ image: source, background: next }),
      });
      setPreview(result.url);
      haptic();
    } catch (e) {
      if (!controller.current.signal.aborted) {
        setError((e as Error).message);
        setMode('original');
        setPreview(source);
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="photo-processor"
      aria-label="Обработка фотографии"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="filter-head">
        <h2>Фотография</h2>
        <button type="button" aria-label="Закрыть обработку" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="photo-comparison">
        <figure>
          <ProductImage src={source} alt="Оригинал фотографии" />
          <figcaption>Оригинал</figcaption>
        </figure>
        <figure className={mode === 'transparent' ? 'alpha-preview' : ''}>
          <ProductImage src={preview} alt="Результат обработки" />
          <figcaption>
            {busy
              ? 'Обрабатываем…'
              : mode === 'original'
                ? 'Без обработки'
                : mode === 'white'
                  ? 'Белый фон'
                  : 'Прозрачный фон'}
          </figcaption>
        </figure>
      </div>
      <div className="processor-options">
        <button
          type="button"
          aria-pressed={mode === 'original'}
          disabled={busy}
          onClick={() => {
            setMode('original');
            setPreview(source);
            setError('');
          }}
        >
          Оригинал
        </button>
        <button
          type="button"
          aria-pressed={mode === 'white'}
          disabled={busy || !enabled}
          onClick={() => void process('white')}
        >
          Удалить фон — белый
        </button>
        <button
          type="button"
          aria-pressed={mode === 'transparent'}
          disabled={busy || !enabled}
          onClick={() => void process('transparent')}
        >
          Удалить фон — прозрачный
        </button>
      </div>
      {!enabled && (
        <p className="notice">
          Локальная обработка выключена. Можно использовать оригинал.
        </p>
      )}
      {busy && <p role="status">Удаляем только фон. Оригинал сохранён.</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <p className="notice">
        Внутреннее тестирование ИИ. Результат можно сохранить в черновик; для
        публикации используйте оригинал.
      </p>
      <p className="muted">
        Проверьте края, логотипы и мелкие детали. Результат применяется только
        после подтверждения.
      </p>
      <button
        type="button"
        className="primary"
        disabled={busy}
        onClick={() => {
          onApply(preview);
          haptic();
          onClose();
        }}
      >
        Применить фотографию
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
    </dialog>
  );
}
