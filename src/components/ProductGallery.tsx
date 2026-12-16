import { useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, X, ZoomIn } from 'lucide-react';
import type { Product } from '../catalog';
import { haptic } from '../platform';
import { ProductImage } from './ProductImage';
import { SpinSlider, validViewerFrames } from './Spin360';

import './product-gallery.css';

export function ProductGallery({ product }: { product: Product }) {
  const [index, setIndex] = useState(0);
  const [frameIndex, setFrameIndex] = useState<number | null>(null);
  const [spinFailed, setSpinFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [zoomOpen, setZoomOpen] = useState(false);
  const zoomDialog = useRef<HTMLDialogElement>(null);
  const pinch = useRef(0);
  const swipe = useRef(false);
  const imageIndex = Math.min(index, Math.max(0, product.images.length - 1));
  const imageSrc = product.images[imageIndex];
  const spinFrames =
    imageIndex === 0 && imageSrc
      ? validViewerFrames(product.spin360)
      : undefined;
  const frameSrc =
    frameIndex === null || spinFailed ? undefined : spinFrames?.[frameIndex];
  const displaySrc = frameSrc ?? imageSrc;
  const distance = (touches: React.TouchList) =>
    Math.hypot(
      touches[0].clientX - touches[1].clientX,
      touches[0].clientY - touches[1].clientY,
    );
  function openZoom() {
    if (swipe.current) return;
    setZoom(1);
    zoomDialog.current?.showModal();
    setZoomOpen(true);
  }
  const touch = useRef<{ x: number; y: number } | null>(null);
  const select = (next: number) => {
    if (product.images.length < 2) return;
    setFrameIndex(null);
    setIndex((next + product.images.length) % product.images.length);
    haptic();
  };
  return (
    <>
      <div
        className="gallery"
        role="region"
        aria-label="Фотографии товара"
        tabIndex={0}
        onKeyDown={(e) => {
          if (zoomDialog.current?.open) return;
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            select(imageIndex + 1);
          }
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            select(imageIndex - 1);
          }
        }}
        onTouchStart={(e) => {
          swipe.current = e.touches.length > 1;
          const t = e.touches[0];
          touch.current =
            e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
        }}
        onTouchCancel={() => {
          touch.current = null;
        }}
        onTouchEnd={(e) => {
          const t = e.changedTouches[0];
          if (touch.current && !zoomDialog.current?.open) {
            const dx = t.clientX - touch.current.x,
              dy = t.clientY - touch.current.y;
            if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
              swipe.current = true;
              select(imageIndex + (dx < 0 ? 1 : -1));
            }
          }
          touch.current = null;
        }}
      >
        {displaySrc ? (
          <button
            className="gallery-image-button"
            aria-label="Увеличить фотографию"
            onClick={(event) => {
              if (event.detail === 0) swipe.current = false;
              openZoom();
              swipe.current = false;
            }}
          >
            <ProductImage
              src={displaySrc}
              onError={frameSrc ? () => setSpinFailed(true) : undefined}
              alt={`${product.name}, фото ${imageIndex + 1}`}
            />
            <span aria-hidden="true">
              <ZoomIn size={18} />
            </span>
          </button>
        ) : (
          <ProductImage src={imageSrc} alt={product.name} />
        )}
        <dialog
          className="gallery-zoom"
          ref={zoomDialog}
          aria-label="Увеличенное фото"
          onClose={() => setZoomOpen(false)}
          onCancel={(event) => {
            event.preventDefault();
            event.stopPropagation();
            zoomDialog.current?.close();
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            className="close-dialog"
            aria-label="Закрыть увеличенное фото"
            onClick={() => zoomDialog.current?.close()}
          >
            <X />
          </button>
          <div
            className="gallery-zoom-scroll"
            onTouchStart={(event) => {
              if (event.touches.length === 2)
                pinch.current = distance(event.touches);
            }}
            onTouchMove={(event) => {
              if (event.touches.length !== 2 || !pinch.current) return;
              const next = distance(event.touches);
              const ratio = next / pinch.current;
              pinch.current = next;
              setZoom((z) => Math.max(1, Math.min(4, z * ratio)));
            }}
            onTouchEnd={() => {
              pinch.current = 0;
            }}
            onTouchCancel={() => {
              pinch.current = 0;
            }}
          >
            {zoomOpen && displaySrc && (
              <div
                style={{ width: `${zoom * 100}%` }}
                onDoubleClick={() => setZoom((z) => (z === 1 ? 2 : 1))}
              >
                <ProductImage src={displaySrc} alt={product.name} />
              </div>
            )}
          </div>
          <div className="gallery-zoom-controls">
            <button onClick={() => setZoom((z) => Math.max(1, z - 0.5))}>
              Уменьшить
            </button>
            <button onClick={() => setZoom((z) => Math.min(4, z + 0.5))}>
              Увеличить
            </button>
          </div>
        </dialog>
        {product.isDemo && <span className="gallery-disclaimer">Демо</span>}
        {product.images.length > 1 && (
          <div className="gallery-controls">
            <button
              aria-label="Предыдущее фото"
              onClick={() => select(imageIndex - 1)}
            >
              <ChevronLeft size={18} />
            </button>
            <span aria-live="polite">
              {imageIndex + 1} / {product.images.length}
            </span>
            <div className="gallery-dots">
              {product.images.map((_, i) => (
                <button
                  key={i}
                  aria-label={`Фото ${i + 1}`}
                  aria-pressed={i === imageIndex}
                  onClick={() => select(i)}
                />
              ))}
            </div>
            <button
              aria-label="Следующее фото"
              onClick={() => select(imageIndex + 1)}
            >
              <ArrowRight size={18} />
            </button>
          </div>
        )}
      </div>
      {spinFrames && !spinFailed && (
        <SpinSlider
          count={spinFrames.length}
          index={frameIndex ?? 0}
          select={setFrameIndex}
        />
      )}
      {spinFailed && (
        <span className="sr-only" role="status">
          Обзор недоступен. Показали обычное фото.
        </span>
      )}
    </>
  );
}
