import { useEffect, useRef, useState } from 'react';
import { X, ArrowRight } from 'lucide-react';
import { NO_SIZE } from '../../shared/types';
import { money, type Product } from '../catalog';
export type Filters = { brand: string; size: string; price: number };
export const defaultFilters: Filters = {
  brand: '',
  size: '',
  price: 100000000,
};

export function FilterDialog({
  open,
  value,
  products,
  onClose,
  onApply,
  sort,
  onSortChange,
}: {
  sort: string;
  onSortChange: (sort: string) => void;
  open: boolean;
  value: Filters;
  products: Product[];
  onClose: () => void;
  onApply: (value: Filters) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    if (open) {
      setDraft(value);
      dialog.current?.showModal();
    } else dialog.current?.close();
  }, [open, value]);
  return (
    <dialog
      className="filter-dialog"
      ref={dialog}
      aria-labelledby="filter-title"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="filter-head">
        <h2 id="filter-title">Фильтры</h2>
        <button aria-label="Закрыть фильтры" onClick={onClose}>
          <X />
        </button>
      </div>
      <label>
        Сортировка
        <select
          aria-label="Сортировка"
          value={sort}
          onChange={(e) => onSortChange(e.target.value)}
        >
          <option value="edit">По умолчанию</option>
          <option value="asc">Сначала дешевле</option>
          <option value="desc">Сначала дороже</option>
        </select>
      </label>
      <label>
        Бренд
        <select
          aria-label="Бренд"
          value={draft.brand}
          onChange={(e) => setDraft({ ...draft, brand: e.target.value })}
        >
          <option value="">Все бренды</option>
          {[...new Set(products.map((p) => p.brand))].map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
      </label>
      <label>
        Размер
        <select
          aria-label="Размер"
          value={draft.size}
          onChange={(e) => setDraft({ ...draft, size: e.target.value })}
        >
          <option value="">Все размеры</option>
          {[
            ...new Set([
              ...products.flatMap((p) =>
                (p.hasSizes ? p.sizes : [NO_SIZE]).filter(
                  (s) => p.availability === 'available' && p.stock[s] > 0,
                ),
              ),
              ...(draft.size ? [draft.size] : []),
            ]),
          ].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <label>
        Цена: {draft.price === 100000000 ? 'любая' : `до ${money(draft.price)}`}
        <input
          aria-label="Максимальная цена"
          type="range"
          min="5000"
          max={Math.max(30000, ...products.map((p) => p.price))}
          step="100"
          value={draft.price}
          onChange={(e) =>
            setDraft({ ...draft, price: Number(e.target.value) })
          }
        />
      </label>
      <button className="primary" onClick={() => onApply(draft)}>
        Показать товары <ArrowRight size={18} />
      </button>
      <button className="reset" onClick={() => setDraft(defaultFilters)}>
        Сбросить фильтры
      </button>
    </dialog>
  );
}
