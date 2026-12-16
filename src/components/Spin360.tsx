import { useRef, useState } from 'react';
import { ProductImage } from './ProductImage';

const localFrame = /^\/uploads\/[a-z\d_-]+\.(?:webp|jpe?g|png)$/i;
export function validViewerFrames(value: unknown): string[] | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    !('kind' in value) ||
    value.kind !== 'frames' ||
    !('frames' in value) ||
    !Array.isArray(value.frames)
  )
    return;
  const frames: unknown[] = value.frames;
  if (
    frames.length < 12 ||
    frames.length > 36 ||
    new Set(frames).size !== frames.length ||
    !frames.every(
      (url): url is string => typeof url === 'string' && localFrame.test(url),
    )
  )
    return;
  return frames;
}

export function Spin360({
  frames,
  poster,
  name,
  onFailure,
}: {
  frames: readonly string[];
  poster: string;
  name: string;
  onFailure: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState(false);
  const drag = useRef<{ id: number; x: number } | null>(null);
  return (
    <div className="gallery-spin" aria-label="Обзор товара на 360 градусов">
      <div
        className="gallery-spin-surface"
        onPointerDown={(e) => {
          if (failed || !e.isPrimary || e.button !== 0) return;
          drag.current = { id: e.pointerId, x: e.clientX };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const start = drag.current;
          if (!start || start.id !== e.pointerId) return;
          // Uneventful sub-pixel movement never issues another image request.
          const step = Math.trunc((e.clientX - start.x) / 18);
          if (!step) return;
          start.x += step * 18;
          setIndex(
            (n) =>
              (((n + step) % frames.length) + frames.length) % frames.length,
          );
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        {failed ? (
          <ProductImage src={poster} alt={name} />
        ) : (
          <img
            src={frames[index]}
            alt={name}
            draggable={false}
            decoding="async"
            onError={() => {
              setFailed(true);
              onFailure();
            }}
          />
        )}
      </div>
      {failed ? (
        <span className="gallery-spin-range" role="status">
          Обзор недоступен. Показали обычное фото.
        </span>
      ) : (
        <label className="gallery-spin-range">
          <span>Повернуть</span>
          <input
            type="range"
            min="0"
            max={frames.length - 1}
            step="1"
            value={index}
            aria-label="Повернуть товар"
            aria-valuetext={`Кадр ${index + 1} из ${frames.length}`}
            onChange={(e) => setIndex(e.currentTarget.valueAsNumber)}
          />
        </label>
      )}
    </div>
  );
}
