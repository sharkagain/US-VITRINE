import { useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Minus,
  Plus,
  ShoppingBag,
  X,
} from 'lucide-react';
import {
  NO_SIZE,
  type CartItem,
  type Product,
  type Quote,
} from '../../shared/types';
import { money, total } from '../catalog';
import { ProductImage } from './ProductImage';

type Props = {
  cart: CartItem[];
  products: Product[];
  quote: Quote | null;
  checking: boolean;
  managerConfigured: boolean;
  onOpen: (product: Product) => void;
  onChangeQuantity: (item: CartItem, quantity: number) => void;
  onRemove: (item: CartItem) => void;
  onAcceptPrices: () => void;
  onCheckout: () => unknown;
  onCopy: () => unknown;
  onPreview: () => unknown;
  onEmptyAction: () => void;
};
export function CartView({
  cart,
  products,
  quote,
  checking,
  managerConfigured,
  onOpen,
  onChangeQuantity,
  onRemove,
  onAcceptPrices,
  onCheckout,
  onCopy,
  onPreview,
  onEmptyAction,
}: Props) {
  const count = cart.reduce((sum, item) => sum + item.quantity, 0);
  const byId = new Map(products.map((product) => [product.id, product]));
  const [previewOpen, setPreviewOpen] = useState(false);
  return (
    <section className="collection">
      <h2>
        Корзина <sup>{count}</sup>
      </h2>
      {cart.length ? (
        <div className="cart-layout">
          <div>
            {cart.map((i) => {
              const p = byId.get(i.id);
              const available = p?.stock[p.hasSizes ? i.size : NO_SIZE] ?? 0;
              const name = p?.name ?? 'Товар недоступен';
              return (
                <article
                  className="cart-item"
                  key={JSON.stringify([i.id, i.size])}
                >
                  <button disabled={!p} onClick={() => p && onOpen(p)}>
                    <ProductImage src={p?.images[0]} alt={name} />
                  </button>
                  <div>
                    {p?.brand && p.brand.toLowerCase() !== 'не указан' && (
                      <span className="brand">{p.brand}</span>
                    )}
                    <h3>{name}</h3>
                    <p>
                      {p?.hasSizes === false || i.size === NO_SIZE
                        ? NO_SIZE
                        : `Размер: ${i.size}`}
                    </p>
                    <strong>
                      {money((p?.price ?? i.unitPrice ?? 0) * i.quantity)}
                    </strong>
                    <div className="quantity">
                      <button
                        aria-label={`Уменьшить количество ${name}`}
                        disabled={i.quantity === 1}
                        onClick={() => onChangeQuantity(i, i.quantity - 1)}
                      >
                        <Minus size={14} />
                      </button>
                      <span>{i.quantity}</span>
                      <button
                        aria-label={`Увеличить количество ${name}`}
                        disabled={i.quantity >= Math.min(99, available)}
                        onClick={() => onChangeQuantity(i, i.quantity + 1)}
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>
                  <button
                    aria-label={`Удалить ${name}`}
                    onClick={() => onRemove(i)}
                  >
                    <X size={18} />
                  </button>
                </article>
              );
            })}
          </div>
          <aside className="summary">
            <div>
              <span>Товары ({count})</span>
              <span>{money(total(cart, products))}</span>
            </div>
            <div className="summary-total">
              <strong>Итого</strong>
              <strong>{money(total(cart, products))}</strong>
            </div>
            <p>
              Оплата и доставка согласовываются лично с менеджером. Наличие
              требует подтверждения.
            </p>
            {quote && !quote.ok && (
              <div className="checkout-notice" role="alert">
                {quote.issues.map((issue, index) => (
                  <p key={index}>{issue.message}</p>
                ))}
                {quote.issues.some((i) => i.price !== undefined) && (
                  <button className="copy-order" onClick={onAcceptPrices}>
                    Принять актуальные цены
                  </button>
                )}
              </div>
            )}
            <button
              className="primary"
              disabled={!managerConfigured || checking}
              onClick={onCheckout}
            >
              {checking ? 'Проверяем наличие…' : 'Оформить заказ с менеджером'}
              <ArrowUpRight size={18} />
            </button>
            <button
              className="copy-order"
              onClick={() => {
                setPreviewOpen(true);
                void onCopy();
              }}
            >
              Скопировать текст заказа
            </button>
            <details
              className="order-preview"
              open={previewOpen}
              onToggle={(e) => setPreviewOpen(e.currentTarget.open)}
            >
              <summary
                onClick={() => {
                  if (!previewOpen) void onPreview();
                }}
              >
                Посмотреть текст заказа
              </summary>
              <textarea
                aria-label="Текст заказа"
                readOnly
                value={
                  quote?.message ??
                  cart
                    .map((i) => {
                      const p = byId.get(i.id);
                      return `${p?.name ?? 'Товар недоступен'} · ${p?.sku ?? i.id} · размер ${i.size} · ${i.quantity} шт.`;
                    })
                    .join('\n')
                }
              />
            </details>
            {!managerConfigured && (
              <p role="status">
                Менеджер ещё не подключён. Корзина сохранена на устройстве.
              </p>
            )}
          </aside>
        </div>
      ) : (
        <div className="empty">
          <ShoppingBag size={36} />
          <h3>Корзина пуста</h3>
          <p>Добавьте понравившиеся вещи из каталога.</p>
          <button className="primary" onClick={onEmptyAction}>
            Смотреть каталог <ArrowRight size={18} />
          </button>
        </div>
      )}
    </section>
  );
}
