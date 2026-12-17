import { useId } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { displayName, money, type Product } from '../catalog';
import { ProductImage } from './ProductImage';
import './sale-hero.css';

export function saleHeroEligible(
  p: Product,
): p is Product & { oldPrice: number } {
  return (
    p.published &&
    !p.isDemo &&
    !p.archivedAt &&
    p.availability === 'available' &&
    Boolean(p.images[0]) &&
    Number.isFinite(p.price) &&
    p.price > 0 &&
    typeof p.oldPrice === 'number' &&
    Number.isFinite(p.oldPrice) &&
    p.oldPrice > p.price
  );
}

const percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
function discountLabel(oldPrice: number, price: number) {
  const tenths = Math.floor(((oldPrice - price) / oldPrice) * 1000 + 1e-8);
  return tenths ? `−${percent.format(tenths / 10)}%` : '<0,1%';
}

export function SaleHero({
  product,
  onOpen,
}: {
  product: Product;
  onOpen: () => void;
}) {
  const pricingId = useId();
  if (!saleHeroEligible(product)) return null;
  const name = displayName(product);
  return (
    <button
      type="button"
      className="sale-hero"
      onClick={onOpen}
      aria-label={`Открыть товар со скидкой: ${name}`}
      aria-describedby={pricingId}
      data-testid="sale-hero"
    >
      <span className="sale-hero-copy">
        <span className="sale-hero-label">SALE</span>
        <span className="sale-hero-title">{name}</span>
        <span id={pricingId} className="sale-hero-prices">
          <span className="sr-only">Цена со скидкой:</span>
          <strong>{money(product.price)}</strong>
          <span className="sale-hero-comparison">
            <span className="sr-only">Старая цена:</span>
            <del>{money(product.oldPrice)}</del>
            <span className="sr-only">Скидка:</span>
            <span className="sale-hero-discount">
              {discountLabel(product.oldPrice, product.price)}
            </span>
          </span>
        </span>
      </span>
      <span className="sale-hero-image">
        <ProductImage src={product.images[0]} alt="" />
        <span aria-hidden="true" className="sale-hero-arrow">
          <ArrowUpRight size={17} strokeWidth={1.8} />
        </span>
      </span>
    </button>
  );
}
