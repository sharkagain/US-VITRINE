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
  productsForCategory,
  category,
  categories,
  onClose,
  onApply,
  mySizes,
}: {
  mySizes: MySizes;
  open: boolean;
  focusSizes: boolean;
  value: Filters;
  productsForCategory: (category: string, sizes: MySizes) => Product[];
  category: string;
  categories: string[];
  onClose: () => void;
  onApply: (value: Filters, category: string, sizes: MySizes) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const sizing = useRef<HTMLFieldSetElement>(null);
  const [draft, setDraft] = useState(value);
  const [draftSizes, setDraftSizes] = useState(mySizes);
  const [draftCategory, setDraftCategory] = useState(category);
  const [categoryTouched, setCategoryTouched] = useState(false);
  const hasMySizes = Object.values(draftSizes).some((size) => size.trim());
  const selectedCategory =
    focusSizes && !categoryTouched && hasMySizes
      ? 'Мой размер'
      : draftCategory === 'Мой размер' && !hasMySizes
        ? 'Всё'
        : draftCategory;
  const products = productsForCategory(selectedCategory, draftSizes);
  useEffect(() => {
    if (open && !dialog.current?.open) {
      setDraft(value);
      setDraftSizes(mySizes);
      setDraftCategory(category);
      setCategoryTouched(false);
      dialog.current?.showModal();
      if (focusSizes) sizing.current?.focus();
    } else if (!open) dialog.current?.close();
  }, [open, value, mySizes, focusSizes, category]);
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
      <div className="filter-fields">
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
            <option value="new">Сначала новые</option>
            <option value="asc">Сначала дешевле</option>
            <option value="desc">Сначала дороже</option>
          </select>
        </label>
        <label>
          Категория
          <select
            aria-label="Категория"
            value={selectedCategory}
            onChange={(e) => {
              setDraftCategory(e.target.value);
              setCategoryTouched(true);
            }}
          >
            {categories
              .filter((item) => item !== 'Мой размер' || hasMySizes)
              .map((item) => (
                <option value={item} key={item}>
                  {item === 'Всё' ? 'Все категории' : item}
                </option>
              ))}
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
              ...new Set([
                ...products
                  .map((p) => p.brand)
                  .filter((b) => b && b.toLowerCase() !== 'не указан'),
                ...(draft.brand ? [draft.brand] : []),
              ]),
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
        {(draft.color || products.some((p) => p.color?.trim())) && (
          <label>
            Цвет
            <select
              aria-label="Цвет"
              value={draft.color ?? ''}
              onChange={(e) => setDraft({ ...draft, color: e.target.value })}
            >
              <option value="">Любой цвет</option>
              {[
                ...new Set([
                  ...products.map((p) => p.color?.trim()),
                  draft.color,
                ]),
              ]
                .filter(Boolean)
                .map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label className="discount-only">
          <input
            type="checkbox"
            checked={Boolean(draft.sale)}
            onChange={(e) => setDraft({ ...draft, sale: e.target.checked })}
          />
          Только со скидкой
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
      </div>
      <div className="filter-actions">
        <button
          className="primary"
          onClick={() => onApply(draft, selectedCategory, draftSizes)}
        >
          Показать ({filterProducts(products, draft).length}){' '}
          <ArrowRight size={18} />
        </button>
        <button
          className="reset"
          onClick={() => {
            setDraft(defaultFilters);
            setDraftCategory('Всё');
            setCategoryTouched(true);
          }}
        >
          Сбросить фильтры
        </button>
      </div>
    </dialog>
  );
}
