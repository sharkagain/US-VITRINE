import { useState } from 'react';
import { wholeSalePercent } from '../../shared/money';
import { api } from '../api';
import { MoneyInput } from './MoneyInput';

type SaleProduct = {
  id: string;
  sku: string;
  name: string;
  price: number;
  oldPrice?: number;
  version: number;
  priceLocked: boolean;
  images?: string[];
};
type SaleState = {
  productId: string | null;
  image?: string;
  version: number;
  products: SaleProduct[];
};

export function StoreSaleAdmin() {
  const [state, setState] = useState<SaleState>();
  const [candidate, setCandidate] = useState('');
  const [image, setImage] = useState('');
  const [query, setQuery] = useState('');
  const [price, setPrice] = useState('');
  const [oldPrice, setOldPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const applySelection = (id: string, value: SaleState) => {
    const item = value.products.find((p) => p.id === id);
    setCandidate(item?.id ?? '');
    setImage(
      value.productId === id &&
        value.image &&
        item?.images?.includes(value.image)
        ? value.image
        : '',
    );
    setPrice(item ? String(item.price) : '');
    setOldPrice(item?.oldPrice === undefined ? '' : String(item.oldPrice));
  };
  const load = async () => {
    setBusy(true);
    setError('');
    try {
      const value = await api<SaleState>('/api/admin/store/sale');
      setState(value);
      applySelection(value.productId ?? '', value);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const selected = state?.products.find((p) => p.id === candidate);
  const valid = Number(price) > 0 && Number(oldPrice) > Number(price);
  const discount = valid
    ? wholeSalePercent(Number(oldPrice), Number(price))
    : 0;
  const save = async (clear: boolean) => {
    if (!state || busy || (!clear && (!selected || !valid))) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const value = await api<SaleState>('/api/admin/store/sale', {
        method: 'PUT',
        body: JSON.stringify(
          clear
            ? { productId: null, version: state.version }
            : {
                productId: selected!.id,
                productVersion: selected!.version,
                version: state.version,
                ...(image ? { image } : {}),
                ...(!selected!.priceLocked ? { price: Number(price) } : {}),
                oldPrice: Number(oldPrice),
              },
        ),
      });
      setState(value);
      applySelection(value.productId ?? '', value);
      setNotice(
        clear ? 'Блок SALE скрыт. Цены не изменились.' : 'Блок SALE сохранён.',
      );
      window.dispatchEvent(new Event('catalog-updated'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const q = query.trim().toLocaleLowerCase('ru');
  const choices = state?.products.filter(
    (p) =>
      p.id === candidate ||
      (p.sku + ' ' + p.name).toLocaleLowerCase('ru').includes(q),
  );
  return (
    <details
      className="admin-store-sale"
      onToggle={(e) => {
        if (e.currentTarget.open && !state && !busy) void load();
      }}
    >
      <summary>Товар в блоке SALE</summary>
      {error && <p role="alert">{error}</p>}
      {error && (
        <button type="button" disabled={busy} onClick={() => void load()}>
          Обновить список
        </button>
      )}
      {notice && <p role="status">{notice}</p>}
      {!state && busy && <p role="status">Загружаем товары…</p>}
      {state && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(false);
          }}
        >
          {state.productId &&
            !state.products.some((p) => p.id === state.productId) && (
              <p>Выбранный товар сейчас недоступен. Блок скрыт.</p>
            )}
          <label>
            Поиск товара для SALE
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Название или артикул"
            />
          </label>
          <label>
            Товар для SALE
            <select
              value={candidate}
              disabled={busy}
              onChange={(e) => applySelection(e.target.value, state)}
            >
              <option value="">Выберите товар</option>
              {choices?.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.sku} · {p.name}
                </option>
              ))}
            </select>
          </label>
          {selected && (
            <>
              {!!selected.images?.length && (
                <label>
                  Фото блока SALE
                  <select
                    value={image}
                    disabled={busy}
                    onChange={(e) => setImage(e.target.value)}
                  >
                    <option value="">Главное фото товара</option>
                    {selected.images.map((url, index) => (
                      <option key={index} value={url}>
                        Фото {index + 1}
                      </option>
                    ))}
                  </select>
                  <img
                    src={image || selected.images[0]}
                    alt="Предпросмотр фото SALE"
                    width={80}
                    height={80}
                    style={{ objectFit: 'cover' }}
                  />
                </label>
              )}
              <label>
                Старая цена SALE, ₽
                <MoneyInput
                  min={1}
                  max={100000000}
                  disabled={busy}
                  value={oldPrice}
                  onChange={(e) => setOldPrice(e.target.value)}
                />
              </label>
              <label>
                Актуальная цена SALE, ₽
                <MoneyInput
                  min={1}
                  max={100000000}
                  disabled={busy || selected.priceLocked}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </label>
              {valid && <p>Скидка {discount > 0 ? discount : '<1'}%</p>}
              {selected.priceLocked ? (
                <p>
                  Актуальная цена берётся из СБИС. Старую цену для скидки можно
                  указать здесь.
                </p>
              ) : (
                <p>Актуальная цена станет ценой товара и в корзине.</p>
              )}
            </>
          )}
          <div className="admin-store-sale-actions">
            <button
              type="submit"
              className="primary"
              disabled={!selected || !valid || busy}
            >
              Сохранить SALE
            </button>
            {state.productId && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void save(true)}
              >
                Скрыть блок SALE
              </button>
            )}
          </div>
        </form>
      )}
    </details>
  );
}
