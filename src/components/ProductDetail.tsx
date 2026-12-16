import { useState } from 'react';
import { ArrowUpRight, Heart, Share2, ShoppingBag, X } from 'lucide-react';
import { NO_SIZE, type Product } from '../../shared/types';
import { money } from '../catalog';
import { publicProductUrl } from '../deepLinks';
import { ProductGallery } from './ProductGallery';

const known = (value?: string) =>
  !!value?.trim() && value.trim().toLowerCase() !== 'не указан';

export function initialProductSize(product: Product) {
  if (!product.hasSizes) return NO_SIZE;
  const available = product.sizes.filter(
    (size) => (product.stock[size] ?? 0) > 0,
  );
  return available.length === 1 ? available[0] : '';
}

type Props = {
  product: Product;
  size: string;
  favorite: boolean;
  checking: boolean;
  canContact: boolean;
  inquiryDraft: string;
  onSize: (size: string) => void;
  onFavorite: () => void;
  onAdd: () => void;
  onAsk: () => unknown;
  onClose: () => void;
  onToast: (message: string) => void;
};

export function ProductDetail({
  product,
  size,
  favorite,
  checking,
  canContact,
  inquiryDraft,
  onSize,
  onFavorite,
  onAdd,
  onAsk,
  onClose,
  onToast,
}: Props) {
  const [shareFallback, setShareFallback] = useState('');
  async function copy(value: string, success: string) {
    await navigator.clipboard.writeText(value);
    onToast(success);
  }
  async function share() {
    const url = publicProductUrl(product.id, product.isDemo);
    if (navigator.share) {
      try {
        await navigator.share({ title: product.name, url });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return;
      }
    }
    try {
      await copy(url, 'Ссылка скопирована');
    } catch {
      setShareFallback(url);
      onToast('Выделите ссылку для копирования');
    }
  }
  return (
    <div className="detail">
      <button
        className="close-dialog"
        aria-label="Закрыть товар"
        onClick={onClose}
      >
        <X />
      </button>
      <ProductGallery key={product.id} product={product} />
      <div className="detail-info">
        {known(product.brand) &&
          !product.name
            .toLocaleLowerCase('ru')
            .includes(product.brand.trim().toLocaleLowerCase('ru')) && (
            <span className="brand">{product.brand}</span>
          )}
        <h2 id="product-title">{product.name}</h2>
        <div className="prices">
          <strong>{money(product.price)}</strong>
          {product.oldPrice != null && product.oldPrice > product.price && (
            <del>{money(product.oldPrice)}</del>
          )}
        </div>
        <p>Артикул: {product.sku}</p>
        {known(product.color) && <p>Цвет: {product.color}</p>}
        {product.hasSizes && (
          <div
            className="size-options"
            role="group"
            aria-label="Выберите размер"
          >
            {product.sizes.map((option) => (
              <button
                key={option}
                disabled={!(product.stock[option] > 0)}
                aria-pressed={size === option}
                className={size === option ? 'selected' : ''}
                onClick={() => onSize(option)}
              >
                {option}
              </button>
            ))}
          </div>
        )}
        <button
          className="primary"
          aria-label={size ? 'Добавить в корзину' : 'Выберите размер'}
          disabled={!size || !(product.stock[size] > 0)}
          onClick={onAdd}
        >
          {size
            ? product.hasSizes
              ? `Добавить в корзину · ${size}`
              : 'Добавить в корзину'
            : 'Выберите размер'}
          <ShoppingBag size={18} />
        </button>
        <button
          className="details-manager"
          disabled={!canContact || checking}
          onClick={() => void onAsk()}
        >
          Узнать детали у менеджера <ArrowUpRight size={17} />
        </button>
        <button
          className="detail-favorite"
          aria-pressed={favorite}
          onClick={onFavorite}
        >
          <Heart size={17} fill={favorite ? 'currentColor' : 'none'} />
          {favorite ? 'В избранном' : 'Сохранить в избранное'}
        </button>
        <button className="detail-favorite" onClick={() => void share()}>
          <Share2 size={17} />
          Поделиться
        </button>
        {shareFallback && (
          <input
            readOnly
            aria-label="Ссылка на товар"
            value={shareFallback}
            onFocus={(event) => event.currentTarget.select()}
          />
        )}
        {inquiryDraft && (
          <details className="order-preview">
            <summary>Текст сообщения менеджеру</summary>
            <textarea
              aria-label="Текст сообщения менеджеру"
              readOnly
              value={inquiryDraft}
              onFocus={(event) => event.currentTarget.select()}
            />
            <button
              className="copy-order"
              onClick={() =>
                void copy(inquiryDraft, 'Сообщение скопировано').catch(() =>
                  onToast('Выделите текст сообщения для копирования'),
                )
              }
            >
              Скопировать сообщение
            </button>
          </details>
        )}
      </div>
    </div>
  );
}
