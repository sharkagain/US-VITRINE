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
  const availableSpin =
    !spinFailed && product.images[0]
      ? validViewerFrames(product.spin360)
      : undefined;
  const photoAngles =
    !spinFailed &&
    !availableSpin &&
    product.photoAngles === true &&
    product.images[0] &&
    product.images[1] &&
    product.images[0] !== product.images[1]
      ? product.images.slice(0, 2)
      : undefined;
  const leadingSpinSlot = Boolean(
    (availableSpin || photoAngles) && product.images.length > 1,
  );
  const slotCount = product.images.length + Number(leadingSpinSlot);
  const slotIndex = Math.min(index, Math.max(0, slotCount - 1));
  const imageIndex = Math.max(0, slotIndex - Number(leadingSpinSlot));
  const imageSrc = product.images[imageIndex];
  const spinFrames =
    slotIndex === 0 ? (availableSpin ?? photoAngles) : undefined;
  const showAngles = slotIndex === 0 && Boolean(photoAngles);
  const frameSrc =
    frameIndex === null || spinFailed ? undefined : spinFrames?.[frameIndex];
  const displaySrc = frameSrc ?? imageSrc;
  const modelOnly =
    frameSrc && availableSpin
      ? product.spin360?.modelOnly
      : product.modelImages?.includes(displaySrc);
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
    if (slotCount < 2) return;
    setFrameIndex(null);
    setIndex((next + slotCount) % slotCount);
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
            select(slotIndex + 1);
          }
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            select(slotIndex - 1);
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
              select(slotIndex + (dx < 0 ? 1 : -1));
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
          {modelOnly && <span className="gallery-disclaimer">Фото модели</span>}
          <div className="gallery-zoom-controls">
            <button onClick={() => setZoom((z) => Math.max(1, z - 0.5))}>
              Уменьшить
            </button>
            <button onClick={() => setZoom((z) => Math.min(4, z + 0.5))}>
              Увеличить
            </button>
          </div>
        </dialog>
        {(product.isDemo || modelOnly) && (
          <span className="gallery-disclaimer">
            {product.isDemo ? 'Демо' : 'Фото модели'}
          </span>
        )}
        {slotCount > 1 && (
          <div className="gallery-controls">
            <button
              aria-label="Предыдущее фото"
              onClick={() => select(slotIndex - 1)}
            >
              <ChevronLeft size={18} />
            </button>
            <span aria-live="polite">
              {slotIndex + 1} / {slotCount}
            </span>
            <div className="gallery-dots">
              {Array.from({ length: slotCount }, (_, i) => (
                <button
                  key={i}
                  aria-label={
                    leadingSpinSlot && i === 0
                      ? photoAngles
                        ? 'Ракурсы'
                        : 'Кадр 360°'
                      : `Фото ${i + 1 - Number(leadingSpinSlot)}`
                  }
                  aria-pressed={i === slotIndex}
                  onClick={() => select(i)}
                />
              ))}
            </div>
            <button
              aria-label="Следующее фото"
              onClick={() => select(slotIndex + 1)}
            >
              <ArrowRight size={18} />
            </button>
          </div>
        )}
      </div>
      {spinFrames &&
        !spinFailed &&
        (showAngles ? (
          <div className="gallery-angle-control">
            <span aria-hidden="true">Ракурсы</span>
            <SpinSlider
              count={spinFrames.length}
              index={frameIndex ?? 0}
              select={setFrameIndex}
              staticAngles
            />
          </div>
        ) : (
          <SpinSlider
            count={spinFrames.length}
            index={frameIndex ?? 0}
            select={setFrameIndex}
          />
        ))}
      {spinFailed && (
        <span className="sr-only" role="status">
          Обзор недоступен. Показали обычное фото.
        </span>
      )}
    </>
  );
}
