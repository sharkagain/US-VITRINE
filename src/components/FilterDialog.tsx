import { useEffect, useRef, useState } from 'react';
import { X, ArrowRight } from 'lucide-react';
import { NO_SIZE } from '../../shared/types';
import {
  availableSizes,
  defaultFilters,
  filterProducts,
  money,
  type Filters,
  type MySizes,
  type Product,
} from '../catalog';
export function FilterDialog({
  open,
  focusSizes,
  value,
  products,
  onClose,
  onApply,
  mySizes,
  onMySizesChange,
}: {
  mySizes: MySizes;
  onMySizesChange: (sizes: MySizes) => void;
  open: boolean;
  focusSizes: boolean;
  value: Filters;
  products: Product[];
  onClose: () => void;
  onApply: (value: Filters) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const sizing = useRef<HTMLFieldSetElement>(null);
  const [draft, setDraft] = useState(value);
  const [draftSizes, setDraftSizes] = useState(mySizes);
  useEffect(() => {
    if (open && !dialog.current?.open) {
      setDraft(value);
      setDraftSizes(mySizes);
      dialog.current?.showModal();
      if (focusSizes) sizing.current?.focus();
    } else if (!open) dialog.current?.close();
  }, [open, value, mySizes, focusSizes]);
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
          value={draft.sort}
          onChange={(e) =>
            setDraft({ ...draft, sort: e.target.value as Filters['sort'] })
          }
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
          {[
            ...new Set(
              products
                .map((p) => p.brand)
                .filter((b) => b && b.toLowerCase() !== 'не указан'),
            ),
          ].map((b) => (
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
              ...products.flatMap(availableSizes),
              ...(draft.size ? [draft.size] : []),
            ]),
          ].map((s) => (
            <option key={s} value={s}>
              {s === NO_SIZE ? 'Без размера' : s}
            </option>
          ))}
        </select>
      </label>
      <label>
        Цена: {draft.price === null ? 'любая' : `до ${money(draft.price)}`}
        <input
          aria-label="Максимальная цена"
          type="number"
          min="0"
          step="0.01"
          inputMode="decimal"
          placeholder="Без ограничения"
          value={draft.price ?? ''}
          onChange={(e) =>
            setDraft({
              ...draft,
              price:
                e.target.value === ''
                  ? null
                  : Math.max(0, e.target.valueAsNumber),
            })
          }
        />
      </label>
      <fieldset className="my-sizes" ref={sizing} tabIndex={-1}>
        <legend>Мой размер</legend>
        {(
          [
            ['top', 'Верх'],
            ['bottom', 'Низ'],
            ['shoes', 'Обувь'],
          ] as const
        ).map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              maxLength={24}
              placeholder="Не выбран"
              value={draftSizes[key]}
              onChange={(e) =>
                setDraftSizes({ ...draftSizes, [key]: e.target.value })
              }
            />
          </label>
        ))}
        <button
          type="button"
          className="reset"
          onClick={() => setDraftSizes({ top: '', bottom: '', shoes: '' })}
        >
          Выключить «Мой размер»
        </button>
      </fieldset>
      <button
        className="primary"
        onClick={() => {
          onMySizesChange(draftSizes);
          onApply(draft);
        }}
      >
        Показать ({filterProducts(products, draft).length}){' '}
        <ArrowRight size={18} />
      </button>
      <button className="reset" onClick={() => setDraft(defaultFilters)}>
        Сбросить фильтры
      </button>
    </dialog>
  );
}
