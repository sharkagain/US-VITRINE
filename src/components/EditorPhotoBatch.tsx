import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { photoBackground } from '../../shared/photo';
import { ProductImage } from './ProductImage';
import { PhotoProcessor } from './PhotoProcessor';
import './editor-photo-batch.css';

type Result = {
  source: string;
  index: number;
  url?: string;
  baseMask?: string;
  reviewReason?: string;
  error?: string;
  needsReview?: boolean;
  hasNotice?: boolean;
};
type Update = { source: string; url: string };
const uploadPhoto = /^\/uploads\/[a-f0-9-]+\.webp$/;
const mustReview = new Set([
  'mask_review_required',
  'mask_uncertain',
  'mask_coverage',
]);
const usable = (image: string) =>
  uploadPhoto.test(image) && !/-a5\.webp$/.test(image);

export function EditorPhotoBatchButton({
  images,
  disabled,
  importedBatch,
  onApply,
}: {
  images: string[];
  disabled?: boolean;
  importedBatch?: { images: string[]; alignPair: boolean };
  onApply: (updates: Update[]) => void;
}) {
  const [snapshot, setSnapshot] = useState<{
    images: string[];
    alignPair: boolean;
  } | null>(null);
  useEffect(() => {
    if (importedBatch) setSnapshot(importedBatch);
  }, [importedBatch]);
  if (!snapshot && new Set(images.filter(usable)).size === 0) return null;
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        className="editor-photo-batch-open"
        onClick={() => setSnapshot({ images: [...images], alignPair: true })}
      >
        Обработать
      </button>
      {snapshot && (
        <EditorPhotoBatch
          images={snapshot.images}
          alignPair={snapshot.alignPair}
          onClose={() => setSnapshot(null)}
          onApply={(updates) => {
            onApply(updates);
            setSnapshot(null);
          }}
        />
      )}
    </>
  );
}

function EditorPhotoBatch({
  images,
  alignPair,
  onClose,
  onApply,
}: {
  images: string[];
  alignPair: boolean;
  onClose: () => void;
  onApply: (updates: Update[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [approved, setApproved] = useState<string[]>([]);
  const [output, setOutput] = useState<Result[]>([]);
  const [running, setRunning] = useState(false);
  const [started, setStarted] = useState(false);
  const [total, setTotal] = useState(0);
  const [centering, setCentering] = useState(false);
  const [repair, setRepair] = useState<Result | null>(null);
  const options = images
    .map((source, index) => ({ source, index }))
    .filter(({ source }, i) => usable(source) && images.indexOf(source) === i);

  useEffect(() => {
    dialog.current?.showModal();
    const auto =
      options.length <= 4
        ? setTimeout(() => {
            void process(options.map(({ source }) => source));
          }, 0)
        : undefined;
    return () => {
      clearTimeout(auto);
      controller.current?.abort();
    };
  }, []);
  const close = () => {
    controller.current?.abort();
    onClose();
  };
  const toggle = (values: string[], value: string) =>
    values.includes(value)
      ? values.filter((item) => item !== value)
      : [...values, value];

  const center = async (rows: Result[], signal?: AbortSignal) => {
    const candidates = rows.filter(
      (item) => item.baseMask && !item.needsReview,
    );
    if (!candidates.length) return rows;
    try {
      const response = await api<{
        results: { image: string; url?: string; warning?: string }[];
      }>('/api/admin/images/center-series', {
        method: 'POST',
        signal,
        body: JSON.stringify({
          images: candidates.map((item) => item.baseMask),
          matchPair:
            alignPair &&
            candidates[0]?.index === 0 &&
            candidates[1]?.index === 1,
        }),
      });
      return rows.map((item) => {
        if (!item.baseMask || item.needsReview) return item;
        const centered = response.results.find(
          ({ image }) => image === item.baseMask,
        );
        return centered?.url && !centered.warning
          ? { ...item, url: centered.url, reviewReason: undefined }
          : {
              ...item,
              needsReview: true,
              url: item.baseMask,
              reviewReason:
                'Не удалось надёжно выровнять кадр. Исходник останется в карточке.',
            };
      });
    } catch (e) {
      return rows.map((item) =>
        item.baseMask && !item.needsReview
          ? {
              ...item,
              needsReview: true,
              url: item.baseMask,
              reviewReason:
                'Не удалось выровнять серию. Исходник останется в карточке.',
            }
          : item,
      );
    }
  };
  const publishPreviews = (ready: Result[]) => {
    setOutput(ready);
    setApproved(
      ready
        .filter(({ url, needsReview }) => url && !needsReview)
        .map(({ source }) => source),
    );
  };
  const process = async (selection: string[]) => {
    if (controller.current || selection.length < 1 || selection.length > 4)
      return;
    const abort = new AbortController();
    controller.current = abort;
    setTotal(selection.length);
    setStarted(true);
    setRunning(true);
    const results: Result[] = [];
    const post = <T,>(kind: string, value: unknown) =>
      api<T>(`/api/admin/images/${kind}`, {
        method: 'POST',
        signal: abort.signal,
        body: JSON.stringify(value),
      });
    try {
      for (const item of options.filter(({ source }) =>
        selection.includes(source),
      )) {
        if (abort.signal.aborted) break;
        try {
          const metadata = await api<{
            hasMask?: boolean;
            warnings?: string[];
          }>(
            `/api/admin/images/source?image=${encodeURIComponent(item.source)}`,
            { signal: abort.signal },
          );
          if (abort.signal.aborted) break;
          const variant =
            metadata.hasMask && photoBackground(item.source) === 'stone'
              ? { url: item.source, warnings: metadata.warnings }
              : await post<{ url: string; warnings?: string[] }>(
                  metadata.hasMask ? 'refine' : 'process',
                  metadata.hasMask
                    ? {
                        image: item.source,
                        background: 'stone',
                        cleanup: 0,
                        strokes: [],
                      }
                    : { image: item.source, background: 'stone', cleanup: 0.4 },
                );
          if (abort.signal.aborted) break;
          const warnings = variant.warnings ?? metadata.warnings ?? [];
          const needsReview = warnings.some((warning) =>
            mustReview.has(warning),
          );
          results.push({
            ...item,
            baseMask: variant.url,
            url: needsReview ? variant.url : undefined,
            needsReview,
            hasNotice: warnings.length > 0,
          });
        } catch (error) {
          if (abort.signal.aborted) break;
          results.push({ ...item, error: (error as Error).message });
        }
        setOutput([...results]);
      }
      if (!abort.signal.aborted) {
        setCentering(true);
        const ready = await center(results, abort.signal);
        if (!abort.signal.aborted) publishPreviews(ready);
      }
    } finally {
      if (!abort.signal.aborted) {
        setCentering(false);
        setRunning(false);
      }
    }
  };
  const fix = async (url: string, target: Result) => {
    setRepair(null);
    if (url === target.source) return;
    // Recenter the series together after a hand-edited mask, preserving the
    // same scale relationship between the full item views.
    setRunning(true);
    setCentering(true);
    const rows = output.map((item) =>
      item.source === target.source
        ? {
            ...item,
            baseMask: url,
            url: undefined,
            needsReview: false,
            reviewReason: undefined,
          }
        : item,
    );
    const adjusted = await center(rows, controller.current?.signal);
    if (!controller.current?.signal.aborted) {
      publishPreviews(adjusted);
      setCentering(false);
      setRunning(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="photo-processor editor-photo-batch"
      aria-labelledby="editor-photo-batch-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className="filter-head">
        <h2 id="editor-photo-batch-title">Обработать фотографии</h2>
        <button
          type="button"
          aria-label="Закрыть обработку фотографий"
          onClick={close}
        >
          ×
        </button>
      </div>
      {!started && options.length > 4 && (
        <>
          <p>Выберите до 4 фотографий.</p>
          <div className="editor-photo-batch-select">
            {options.map(({ source, index }) => (
              <label key={source}>
                <ProductImage src={source} alt="" thumbnail />
                <span>
                  <input
                    type="checkbox"
                    checked={selected.includes(source)}
                    disabled={
                      selected.length >= 4 && !selected.includes(source)
                    }
                    onChange={() => setSelected(toggle(selected, source))}
                  />
                  Фото {index + 1}
                </span>
              </label>
            ))}
          </div>
          <button
            type="button"
            className="primary"
            disabled={!selected.length}
            onClick={() => void process(selected)}
          >
            Обработать
          </button>
        </>
      )}
      {started && (
        <>
          <p role="status">
            {centering
              ? 'Выравниваем кадры'
              : `Проверено ${output.length} из ${total}`}
          </p>
          {!running &&
            output.map((result) => (
              <article key={result.source}>
                <h3>Фото {result.index + 1}</h3>
                {result.url && (
                  <div className="editor-photo-batch-pair">
                    <figure>
                      <ProductImage
                        src={result.source}
                        alt={`Фото ${result.index + 1}: до обработки`}
                      />
                      <figcaption>До</figcaption>
                    </figure>
                    <figure>
                      <ProductImage
                        src={result.url}
                        alt={`Фото ${result.index + 1}: на US STONE`}
                      />
                      <figcaption>После</figcaption>
                    </figure>
                  </div>
                )}
                {result.error && <p>Фото не изменено. {result.error}</p>}
                {result.needsReview && (
                  <>
                    <p>
                      {result.reviewReason ??
                        'Маска сомнительна. Исходник останется в карточке.'}
                    </p>
                    {result.baseMask && !result.reviewReason && (
                      <button type="button" onClick={() => setRepair(result)}>
                        Исправить маску фото {result.index + 1}
                      </button>
                    )}
                  </>
                )}
                {result.url && !result.needsReview && (
                  <>
                    {result.hasNotice && (
                      <p>Перед применением проверьте края и мелкие детали.</p>
                    )}
                    <label>
                      <input
                        type="checkbox"
                        checked={approved.includes(result.source)}
                        onChange={() =>
                          setApproved(toggle(approved, result.source))
                        }
                      />
                      Применить фото {result.index + 1}
                    </label>
                  </>
                )}
              </article>
            ))}
          {!running && (
            <>
              <p>Сохраните карточку, чтобы обновить витрину.</p>
              <button
                type="button"
                className="primary"
                disabled={!approved.length}
                onClick={() =>
                  onApply(
                    output.flatMap(({ source, url, needsReview }) =>
                      url && !needsReview && approved.includes(source)
                        ? [{ source, url }]
                        : [],
                    ),
                  )
                }
              >
                Применить к карточке
              </button>
            </>
          )}
        </>
      )}
      {repair?.baseMask && (
        <PhotoProcessor
          image={repair.baseMask}
          onClose={() => setRepair(null)}
          onApply={(url) => void fix(url, repair)}
        />
      )}
    </dialog>
  );
}
