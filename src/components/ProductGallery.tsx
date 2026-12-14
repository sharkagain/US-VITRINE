import { useRef, useState } from 'react';
import { ArrowRight, ChevronLeft } from 'lucide-react';
import type { Product } from '../catalog';
import { haptic } from '../platform';
import { ProductImage } from './ProductImage';

export function ProductGallery({ product }: { product: Product }) {
  const [index, setIndex] = useState(0);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const select = (next: number) => {
    setIndex((next + product.images.length) % product.images.length);
    haptic();
  };
  return (
    <div
      className="gallery"
      role="region"
      aria-label="Фотографии товара"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          select(index + 1);
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          select(index - 1);
        }
      }}
      onTouchStart={(e) => {
        const t = e.touches[0];
        touch.current =
          e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
      }}
      onTouchCancel={() => {
        touch.current = null;
      }}
      onTouchEnd={(e) => {
        const t = e.changedTouches[0];
        if (touch.current) {
          const dx = t.clientX - touch.current.x,
            dy = t.clientY - touch.current.y;
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5)
            select(index + (dx < 0 ? 1 : -1));
        }
        touch.current = null;
      }}
    >
      <ProductImage
        src={product.images[index]}
        alt={`${product.name}, фото ${index + 1}`}
      />
      <span className="gallery-disclaimer">Демо · фото иллюстративные</span>
      {product.images.length > 1 && (
        <div className="gallery-controls">
          <button
            aria-label="Предыдущее фото"
            onClick={() => select(index - 1)}
          >
            <ChevronLeft size={18} />
          </button>
          <span aria-live="polite">
            {index + 1} / {product.images.length}
          </span>
          <div className="gallery-dots">
            {product.images.map((_, i) => (
              <button
                key={i}
                aria-label={`Фото ${i + 1}`}
                aria-pressed={i === index}
                onClick={() => select(i)}
              />
            ))}
          </div>
          <button aria-label="Следующее фото" onClick={() => select(index + 1)}>
            <ArrowRight size={18} />
          </button>
        </div>
      )}
    </div>
  );
}
