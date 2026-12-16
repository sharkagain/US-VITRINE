import './StoreV3.css';
import React, { useEffect, useState } from 'react';
import { api } from '../api';
import type { Product } from '../../shared/types';
import { ProductImage } from './ProductImage';

type PublicCollection = {
  id: string;
  title: string;
  products: Product[];
  coverProductId?: string;
};

export function CollectionView({
  id,
  onProduct,
  onClose,
}: {
  id: string;
  onProduct: (product: Product) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<{
    id: string;
    collection?: PublicCollection;
    error?: string;
  }>();
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    api<{ collection: PublicCollection }>(
      '/api/collections/' + encodeURIComponent(id),
    )
      .then(({ collection }) => {
        if (active) setState({ id, collection });
      })
      .catch((error: Error) => {
        if (active) setState({ id, error: error.message });
      });
    return () => {
      active = false;
    };
  }, [id, attempt]);
  const result = state?.id === id ? state : undefined;
  const collection = result?.collection;
  const [shareFallback, setShareFallback] = useState('');
  const cover = collection?.products.find(
    (p) => p.id === collection.coverProductId,
  );
  async function share() {
    const url = new URL('/c/' + encodeURIComponent(id), window.location.origin)
      .href;
    setShareFallback('');
    if (navigator.share) {
      try {
        await navigator.share({ title: collection?.title, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError')
          return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Ссылка скопирована.');
    } catch {
      setShareFallback(url);
      setNotice('Выделите ссылку для копирования.');
    }
  }
  return (
    <section aria-label="Подборка" className="store-collection">
      <button type="button" onClick={onClose}>
        В каталог
      </button>
      {!result && <p role="status">Загрузка подборки…</p>}
      {result?.error && (
        <>
          <p role="status">{result.error}</p>
          <button
            type="button"
            onClick={() => {
              setState(undefined);
              setAttempt(attempt + 1);
            }}
          >
            Повторить
          </button>
        </>
      )}
      {collection && (
        <>
          <h1>{collection.title}</h1>
          <button type="button" onClick={() => void share()}>
            Поделиться
          </button>
          <span role="status">{notice}</span>
          {shareFallback && (
            <input
              aria-label="Ссылка на подборку"
              readOnly
              value={shareFallback}
              onFocus={(event) => event.target.select()}
            />
          )}
          {cover && (
            <figure className="store-collection-cover">
              <ProductImage
                src={cover.images[0]}
                alt={'Обложка: ' + cover.name}
              />
            </figure>
          )}
          {collection.products.length === 0 && (
            <p>В этой подборке пока нет доступных вещей.</p>
          )}
          <div className="store-collection-grid">
            {collection.products.map((product) => (
              <button
                type="button"
                key={product.id}
                onClick={() => onProduct(product)}
              >
                <ProductImage src={product.images[0]} alt={product.name} />
                <span>
                  {product.brand &&
                  !product.name
                    .toLocaleLowerCase('ru')
                    .includes(product.brand.toLocaleLowerCase('ru'))
                    ? product.brand + ' '
                    : ''}
                  {product.name}
                </span>
                <span>
                  {new Intl.NumberFormat('ru-RU', {
                    style: 'currency',
                    currency: 'RUB',
                    minimumFractionDigits: Number.isInteger(product.price)
                      ? 0
                      : 2,
                  }).format(product.price)}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
