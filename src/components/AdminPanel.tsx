import { useEffect, useState, type FormEvent } from 'react';
import { NO_SIZE, type Product, type Session } from '../../shared/types';
import { api } from '../api';
import { money } from '../catalog';
import { ProductImage } from './ProductImage';
import { SabyPanel } from './SabyPanel';
import { WinterSettings } from './WinterSettings';
import { PhotoProcessor } from './PhotoProcessor';

type AdminData = {
  products: Product[];
  photoWarnings?: Record<string, string[]>;
  sources?: Record<
    string,
    {
      source: 'saby';
      localStock?: boolean;
      hidden: number;
      archived: number;
      issue: string | null;
    }
  >;
  brands: string[];
  categories: string[];
  manager: string;
  winterSnow?: boolean;
  localAutoPublish?: boolean;
};
type BulkAction = 'publish' | 'delete';
type BulkTarget = {
  action: BulkAction;
  items: { id: string; version: number }[];
};
function productCount(n: number) {
  const form =
    n % 100 >= 11 && n % 100 <= 14
      ? 'товаров'
      : n % 10 === 1
        ? 'товар'
        : n % 10 >= 2 && n % 10 <= 4
          ? 'товара'
          : 'товаров';
  return `${n} ${form}`;
}
type Draft = {
  name: string;
  brand: string;
  category: string;
  hasSizes: boolean;
  quantity: string;
  price: string;
  oldPrice: string;
  images: string[];
  sizes: { size: string; quantity: string }[];
  published: boolean;
  isDemo: boolean;
};
const initial: Draft = {
  name: '',
  brand: 'Не указан',
  category: 'Одежда',
  hasSizes: true,
  quantity: '1',
  price: '',
  oldPrice: '',
  images: [],
  sizes: [{ size: 'M', quantity: '1' }],
  published: false,
  isDemo: false,
};
export function AdminPanel({
  session,
  onClose,
}: {
  session: Session;
  onClose: () => void;
}) {
  const [processingPhoto, setProcessingPhoto] = useState<{
    image: string;
    index: number;
  } | null>(null);
  const [data, setData] = useState<AdminData>({
      products: [],
      brands: [],
      categories: [],
      manager: '',
    }),
    [tab, setTab] = useState('Товары'),
    [search, setSearch] = useState(''),
    [category, setCategory] = useState(''),
    [publication, setPublication] = useState(''),
    [photoFilter, setPhotoFilter] = useState('all'),
    [selecting, setSelecting] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [bulkTarget, setBulkTarget] = useState<BulkTarget | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [loading, setLoading] = useState(false),
    [editing, setEditing] = useState<Product | null | undefined>(undefined),
    [draft, setDraft] = useState<Draft>(initial),
    [stockTouched, setStockTouched] = useState(false),
    [publicationTouched, setPublicationTouched] = useState(false),
    [uploading, setUploading] = useState(false),
    [manager, setManager] = useState(''),
    [kind, setKind] = useState('brands'),
    [tag, setTag] = useState(''),
    [newTag, setNewTag] = useState('');
  const load = async () => {
    try {
      setLoading(true);
      const value = await api<AdminData>('/api/admin/products');
      setData(value);
      setManager(value.manager);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    if (session.isAdmin) void load();
  }, [session.isAdmin]);
  const run = async (action: () => Promise<unknown>, message = 'Сохранено') => {
    setError('');
    setNotice('');
    setLoading(true);
    try {
      await action();
      await load();
      window.dispatchEvent(new Event('catalog-updated'));
      setNotice(message);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setLoading(false);
    }
  };
  if (!session.isAdmin)
    return (
      <section className="admin">
        <h2>Доступ ограничен</h2>
        <p className="notice">
          Войдите через Telegram с аккаунтом сотрудника. Доступ проверяется
          сервером.
        </p>
        <button onClick={onClose}>В каталог</button>
      </section>
    );
  const open = (p?: Product) => {
    const locallyManaged = p && data.sources?.[p.id]?.localStock;
    setEditing(p ?? null);
    setStockTouched(false);
    setPublicationTouched(false);
    setError('');
    setNotice('');
    setDraft(
      p
        ? {
            name: p.name,
            brand: p.brand,
            category: p.category,
            hasSizes: p.hasSizes,
            quantity: String(p.stock[NO_SIZE] ?? (locallyManaged ? 0 : 1)),
            price: String(p.price),
            oldPrice: p.oldPrice ? String(p.oldPrice) : '',
            images: p.images,
            sizes: (p.hasSizes
              ? Object.entries(p.stock)
              : [['M', locallyManaged ? 0 : 1] as [string, number]]
            ).map(([size, n]) => ({
              size,
              quantity: String(n),
            })),
            published: p.published,
            isDemo: p.isDemo,
          }
        : { ...initial, images: [], sizes: [{ size: 'M', quantity: '1' }] },
    );
  };
  const localSource = editing ? data.sources?.[editing.id] : undefined;
  const localStock = Boolean(localSource?.localStock);
  const stockLocked = Boolean(localSource && !localStock);
  const draftStock = draft.hasSizes
    ? Object.fromEntries(
        draft.sizes.map((s) => [s.size.trim(), Number(s.quantity)]),
      )
    : { [NO_SIZE]: Number(draft.quantity) };
  const autoPublish =
    localStock &&
    stockTouched &&
    data.localAutoPublish === true &&
    (!localSource?.hidden || editing?.stockConfirmed === false) &&
    !localSource?.archived &&
    draft.category.trim() !== 'Без категории' &&
    Boolean(draft.category.trim()) &&
    draft.images.length > 0 &&
    Object.values(draftStock).some((n) => n > 0);
  const publishDraft = draft.published || (!publicationTouched && autoPublish);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (uploading || loading) return;
    if (
      draft.hasSizes &&
      new Set(draft.sizes.map((s) => s.size.trim())).size !== draft.sizes.length
    ) {
      setError('Размеры не должны повторяться');
      return;
    }
    const { price, oldPrice, sizes, quantity, ...rest } = draft;
    const input = {
      ...rest,
      price: Number(price),
      ...(oldPrice ? { oldPrice: Number(oldPrice) } : {}),
      stock: draftStock,
      published: publishDraft,
      ...(localStock && stockTouched ? { stockConfirmed: true } : {}),
      ...(editing ? { version: editing.version } : {}),
    };
    if (
      await run(
        () =>
          api(`/api/admin/products${editing ? `/${editing.id}` : ''}`, {
            method: editing ? 'PUT' : 'POST',
            body: JSON.stringify(input),
          }),
        'Товар сохранён',
      )
    )
      setEditing(undefined);
  };
  const upload = async (files: FileList | null) => {
    if (!files) return;
    setUploading(true);
    setError('');
    const selected = Array.from(files);
    const added: string[] = [];
    try {
      if (draft.images.length + selected.length > 8)
        throw new Error('Не более 8 фотографий');
      for (const file of selected) {
        const form = new FormData();
        form.append('image', file);
        const result = await api<{ url: string }>('/api/admin/images', {
          method: 'POST',
          body: form,
        });
        added.push(result.url);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDraft((d) => ({ ...d, images: [...d.images, ...added] }));
      setUploading(false);
    }
  };
  const movePhoto = (from: number, to: number) =>
    setDraft((d) => {
      const images = [...d.images];
      [images[from], images[to]] = [images[to], images[from]];
      return { ...d, images };
    });
  const priceControl = (p: Product) =>
    data.sources?.[p.id] ? (
      <p className="notice">
        {data.sources[p.id].localStock
          ? 'СБИС · Цена обновляется автоматически, наличие управляется вручную'
          : 'СБИС · Цена и остатки обновляются автоматически'}
        {data.sources[p.id].issue ? ` · ${data.sources[p.id].issue}` : ''}
      </p>
    ) : (
      <QuickPrice
        key={p.version}
        product={p}
        disabled={loading}
        onSave={(price, oldPrice) =>
          run(
            () =>
              api(`/api/admin/products/${p.id}/price`, {
                method: 'PATCH',
                body: JSON.stringify({ price, oldPrice, version: p.version }),
              }),
            'Цена обновлена',
          )
        }
      />
    );
  const list = data.products.filter(
    (p) =>
      `${p.name} ${p.sku} ${p.brand}`
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      (!category || p.category === category) &&
      (tab !== 'Товары' ||
        photoFilter === 'all' ||
        (photoFilter === 'with'
          ? p.images.length > 0
          : p.images.length === 0)) &&
      (!publication ||
        (publication === 'published'
          ? p.published
          : publication === 'hidden'
            ? !p.published
            : publication === 'demo'
              ? p.isDemo
              : p.availability === 'sold_out')),
  );
  const picked = list.filter((p) => selected.includes(p.id));
  const unpublished = data.products.filter((p) => !p.published);
  const resetSelection = () => {
    setSelected([]);
    setBulkTarget(null);
  };
  const prepareBulk = (action: BulkAction, products: Product[]) => {
    if (!products.length) return;
    setBulkTarget({
      action,
      items: products.map(({ id, version }) => ({ id, version })),
    });
  };
  const applyBulk = async () => {
    if (!bulkTarget || loading) return;
    const target = bulkTarget;
    if (target.items.length > 2000) {
      setError('Выберите не более 2000 товаров за одну операцию.');
      return;
    }
    let message = '';
    const ok = await run(async () => {
      const result = await api<{
        done: number;
        skipped: Record<string, number>;
      }>('/api/admin/products/bulk', {
        method: 'POST',
        body: JSON.stringify(target),
      });
      message = `${target.action === 'publish' ? 'Опубликовано' : 'Удалено'}: ${result.done}`;
      const skipped = Object.entries(result.skipped);
      if (skipped.length)
        message +=
          '. Пропущено: ' +
          skipped.map(([reason, count]) => `${reason} — ${count}`).join(', ');
    });
    if (ok) {
      setNotice(message);
      resetSelection();
      setSelecting(false);
    } else {
      setBulkTarget(null);
    }
  };
  return (
    <section className="admin">
      {processingPhoto && (
        <PhotoProcessor
          image={processingPhoto.image}
          onClose={() => setProcessingPhoto(null)}
          onApply={(url) =>
            setDraft((d) => ({
              ...d,
              images: d.images.map((image, index) =>
                index === processingPhoto.index ? url : image,
              ),
            }))
          }
        />
      )}
      <div className="admin-chrome">
        <div className="row admin-head">
          <h2>
            {editing !== undefined
              ? editing
                ? 'Редактирование'
                : 'Новый товар'
              : 'Управление'}
          </h2>
          <button
            disabled={uploading || loading}
            onClick={() =>
              editing !== undefined ? setEditing(undefined) : onClose()
            }
          >
            {editing !== undefined ? 'Отмена' : 'В каталог'}
          </button>
        </div>
        {editing === undefined && (
          <>
            {' '}
            <nav className="tabs" aria-label="Разделы управления">
              {[
                'Товары',
                'Наличие',
                'Справочники',
                'Настройки',
                'Интеграции',
              ].map((t) => (
                <button
                  key={t}
                  className={tab === t ? 'selected' : ''}
                  onClick={() => {
                    setTab(t);
                    setSelecting(false);
                    resetSelection();
                    setError('');
                    setNotice('');
                  }}
                >
                  {t}
                </button>
              ))}
            </nav>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {editing !== undefined ? (
        <form onSubmit={save}>
          <div className="row">
            <label className="upload-label">
              Из галереи
              <input
                aria-label="Фотографии товара"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,.heic,.heif"
                multiple
                disabled={uploading}
                onChange={(e) => {
                  void upload(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
            <label className="upload-label">
              Камера
              <input
                aria-label="Сфотографировать товар"
                type="file"
                accept="image/*"
                capture="environment"
                disabled={uploading}
                onChange={(e) => {
                  void upload(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
          {uploading && <p role="status">Обрабатываем фотографии…</p>}
          <div className="photo-list">
            {draft.images.map((image, index) => (
              <div key={image}>
                <ProductImage src={image} alt={`Фото ${index + 1}`} />
                <button
                  type="button"
                  onClick={() => setProcessingPhoto({ image, index })}
                  aria-label={`Обработать фото ${index + 1}`}
                >
                  Обработать
                </button>
                <button
                  type="button"
                  aria-label={`Удалить фото ${index + 1}`}
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      images: d.images.filter((_, i) => i !== index),
                    }))
                  }
                >
                  Удалить
                </button>
                <div className="photo-order">
                  <button
                    type="button"
                    aria-label={`Переместить фото ${index + 1} влево`}
                    disabled={index === 0}
                    onClick={() => movePhoto(index, index - 1)}
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    aria-label={`Переместить фото ${index + 1} вправо`}
                    disabled={index === draft.images.length - 1}
                    onClick={() => movePhoto(index, index + 1)}
                  >
                    →
                  </button>
                </div>
                {index > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        images: [
                          image,
                          ...d.images.filter((_, i) => i !== index),
                        ],
                      }))
                    }
                  >
                    Обложка
                  </button>
                )}
              </div>
            ))}
          </div>
          <label>
            Название
            <input
              required
              maxLength={180}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <div className="row">
            <label>
              Бренд
              <input
                required
                list="brands"
                maxLength={80}
                value={draft.brand}
                onChange={(e) => setDraft({ ...draft, brand: e.target.value })}
              />
              <datalist id="brands">
                {data.brands.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </label>
          </div>
          <label>
            Категория
            <input
              required
              list="categories"
              value={draft.category}
              maxLength={80}
              onChange={(e) => setDraft({ ...draft, category: e.target.value })}
            />
            <datalist id="categories">
              {data.categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
          <div className="row">
            <label>
              Цена, ₽
              <input
                required
                type="number"
                min="1"
                max="100000000"
                value={draft.price}
                readOnly={Boolean(localSource)}
                onChange={(e) => setDraft({ ...draft, price: e.target.value })}
              />
            </label>
            <label>
              Старая цена, ₽
              <input
                type="number"
                min="1"
                max="100000000"
                value={draft.oldPrice}
                readOnly={Boolean(localSource)}
                onChange={(e) =>
                  setDraft({ ...draft, oldPrice: e.target.value })
                }
              />
            </label>
          </div>
          {editing && <p className="notice">Артикул: {editing.sku}</p>}
          <label className="check">
            <input
              type="checkbox"
              checked={draft.hasSizes}
              disabled={stockLocked}
              onChange={(e) => {
                if (localStock) setStockTouched(true);
                setDraft({ ...draft, hasSizes: e.target.checked });
              }}
            />
            У товара есть размеры
          </label>
          {!draft.hasSizes && (
            <label>
              Количество
              <input
                required
                type="number"
                min="0"
                max="99999"
                value={draft.quantity}
                readOnly={stockLocked}
                onChange={(e) => {
                  if (localStock) setStockTouched(true);
                  setDraft({ ...draft, quantity: e.target.value });
                }}
              />
            </label>
          )}
          {draft.hasSizes && (
            <>
              <h3>Размеры и остатки</h3>
              {draft.sizes.map((s, index) => (
                <div className="row" key={index}>
                  <label>
                    Размер
                    <input
                      required
                      maxLength={24}
                      value={s.size}
                      readOnly={stockLocked}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          sizes: d.sizes.map((x, i) =>
                            i === index ? { ...x, size: e.target.value } : x,
                          ),
                        }))
                      }
                    />
                  </label>
                  <label>
                    Количество
                    <input
                      required
                      type="number"
                      min="0"
                      max="99999"
                      value={s.quantity}
                      readOnly={stockLocked}
                      onChange={(e) => {
                        if (localStock) setStockTouched(true);
                        setDraft((d) => ({
                          ...d,
                          sizes: d.sizes.map((x, i) =>
                            i === index
                              ? { ...x, quantity: e.target.value }
                              : x,
                          ),
                        }));
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    aria-label={`Удалить размер ${index + 1}`}
                    disabled={stockLocked || draft.sizes.length === 1}
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        sizes: d.sizes.filter((_, i) => i !== index),
                      }))
                    }
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                type="button"
                disabled={stockLocked || draft.sizes.length >= 30}
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    sizes: [
                      ...d.sizes,
                      { size: '', quantity: localStock ? '0' : '1' },
                    ],
                  }))
                }
              >
                Добавить размер
              </button>
            </>
          )}
          {localStock &&
            editing?.stockConfirmed === false &&
            (stockTouched ? (
              <p className="notice">
                Введённое наличие будет подтверждено при сохранении.
              </p>
            ) : (
              <button type="button" onClick={() => setStockTouched(true)}>
                Подтвердить введённое наличие
              </button>
            ))}
          <label className="check">
            <input
              type="checkbox"
              checked={publishDraft}
              onChange={(e) => {
                setPublicationTouched(true);
                setDraft({ ...draft, published: e.target.checked });
              }}
            />
            Опубликовать в каталоге
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={draft.isDemo}
              onChange={(e) => setDraft({ ...draft, isDemo: e.target.checked })}
            />
            Демонстрационный товар
          </label>
          <button
            className="primary"
            disabled={
              loading || uploading || (publishDraft && !draft.images.length)
            }
          >
            {loading ? 'Сохраняем…' : 'Сохранить товар'}
          </button>
        </form>
      ) : (
        <>
          {(tab === 'Товары' || tab === 'Наличие') && (
            <>
              <div className="admin-search">
                <input
                  aria-label="Поиск в админ-панели"
                  placeholder="Поиск, артикул, бренд"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    resetSelection();
                  }}
                />
                <button
                  aria-label="Обновить ассортимент"
                  title="Обновить"
                  onClick={() => void load()}
                  disabled={loading}
                >
                  ↻
                </button>
              </div>
              <div className="row">
                <select
                  aria-label="Категория в админ-панели"
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value);
                    resetSelection();
                  }}
                >
                  <option value="">Все категории</option>
                  {data.categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <select
                  aria-label="Статус товара"
                  value={publication}
                  onChange={(e) => {
                    setPublication(e.target.value);
                    resetSelection();
                  }}
                >
                  <option value="">Все статусы</option>
                  <option value="published">В каталоге</option>
                  <option value="hidden">Скрытые</option>
                  <option value="sold">Нет в наличии</option>
                  <option value="demo">Демо</option>
                </select>
              </div>
              {tab === 'Товары' && (
                <div className="admin-bulk">
                  <div
                    className="admin-photo-filter"
                    role="group"
                    aria-label="Фотографии товаров"
                  >
                    {[
                      ['all', 'Все товары', data.products.length],
                      [
                        'with',
                        'С фото',
                        data.products.filter((p) => p.images.length > 0).length,
                      ],
                      [
                        'without',
                        'Без фото',
                        data.products.filter((p) => !p.images.length).length,
                      ],
                    ].map(([value, name, count]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={photoFilter === value}
                        onClick={() => {
                          setPhotoFilter(String(value));
                          resetSelection();
                        }}
                      >
                        {name}
                        <span>{count}</span>
                      </button>
                    ))}
                  </div>
                  {!selecting ? (
                    <>
                      <button className="primary" onClick={() => open()}>
                        Добавить товар
                      </button>
                      <div className="admin-bulk-grid">
                        <button
                          disabled={loading || !list.length}
                          onClick={() => {
                            resetSelection();
                            setSelecting(true);
                          }}
                        >
                          Выбрать товары
                        </button>
                        <button
                          disabled={loading || !unpublished.length}
                          onClick={() => prepareBulk('publish', unpublished)}
                        >
                          Опубликовать все
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="admin-selection-heading">
                        <strong>Выбрано: {picked.length}</strong>
                        <button
                          onClick={() => {
                            setSelecting(false);
                            resetSelection();
                          }}
                        >
                          Отмена
                        </button>
                      </div>
                      <div className="admin-bulk-grid">
                        <button
                          disabled={loading || !list.length}
                          onClick={() => {
                            setBulkTarget(null);
                            setSelected(
                              picked.length === list.length
                                ? []
                                : list.map((p) => p.id),
                            );
                          }}
                        >
                          {picked.length === list.length && list.length
                            ? 'Снять выделение'
                            : 'Выбрать все показанные'}
                        </button>
                        <button
                          disabled={loading || !picked.length}
                          onClick={() => prepareBulk('publish', picked)}
                        >
                          Опубликовать выбранные
                        </button>
                        <button
                          className="admin-danger"
                          disabled={loading || !picked.length}
                          onClick={() => prepareBulk('delete', picked)}
                        >
                          Удалить выбранные
                        </button>
                        <button
                          className="admin-danger"
                          disabled={loading || !data.products.length}
                          onClick={() => prepareBulk('delete', data.products)}
                        >
                          Удалить все товары
                        </button>
                      </div>
                    </>
                  )}
                  {bulkTarget && (
                    <div
                      className="admin-bulk-confirm"
                      role="group"
                      aria-label="Подтверждение массового действия"
                    >
                      <strong>
                        {bulkTarget.action === 'delete'
                          ? 'Удалить'
                          : 'Опубликовать'}{' '}
                        {productCount(bulkTarget.items.length)}?
                      </strong>
                      <p>
                        {bulkTarget.action === 'delete'
                          ? 'Товары исчезнут из нашей витрины. В СБИС данные останутся.'
                          : 'Без фото, категории или подтверждённого наличия товары останутся скрытыми.'}
                      </p>
                      <button
                        className={
                          bulkTarget.action === 'delete'
                            ? 'admin-danger'
                            : 'primary'
                        }
                        disabled={loading}
                        onClick={() => void applyBulk()}
                      >
                        {bulkTarget.action === 'delete'
                          ? 'Подтвердить удаление'
                          : 'Подтвердить публикацию'}
                      </button>
                      <button
                        disabled={loading}
                        onClick={() => setBulkTarget(null)}
                      >
                        Отмена действия
                      </button>
                    </div>
                  )}
                </div>
              )}
              {tab === 'Наличие' &&
                list.some(
                  (p) =>
                    data.sources?.[p.id]?.localStock &&
                    p.stockConfirmed === false,
                ) && (
                  <button
                    disabled={loading}
                    onClick={() =>
                      void run(
                        () =>
                          api('/api/admin/saby/availability', {
                            method: 'POST',
                            body: JSON.stringify({
                              action: 'confirm',
                              items: list
                                .filter(
                                  (p) =>
                                    data.sources?.[p.id]?.localStock &&
                                    p.stockConfirmed === false,
                                )
                                .slice(0, 500)
                                .map((p) => ({ id: p.id, version: p.version })),
                            }),
                          }),
                        'Наличие показанных товаров подтверждено',
                      )
                    }
                  >
                    Подтвердить наличие показанных товаров (по 1 шт.)
                  </button>
                )}
              {list.map((p) =>
                tab === 'Наличие' ? (
                  <StockCard
                    key={`${p.id}-${p.version}`}
                    product={p}
                    priceControl={
                      <>
                        {priceControl(p)}
                        {data.sources?.[p.id]?.localStock && (
                          <>
                            <p>
                              {p.stockConfirmed === false
                                ? 'Наличие не подтверждено'
                                : 'Локальное наличие'}
                            </p>
                            <button
                              disabled={loading}
                              onClick={() =>
                                void run(
                                  () =>
                                    api('/api/admin/saby/availability', {
                                      method: 'POST',
                                      body: JSON.stringify({
                                        action: 'sold',
                                        items: [
                                          { id: p.id, version: p.version },
                                        ],
                                      }),
                                    }),
                                  'Отмечено: продано',
                                )
                              }
                            >
                              Продано
                            </button>
                          </>
                        )}
                      </>
                    }
                    disabled={
                      loading ||
                      (Boolean(data.sources?.[p.id]) &&
                        !data.sources?.[p.id]?.localStock)
                    }
                    onSave={(stock) =>
                      run(
                        () =>
                          api(`/api/admin/products/${p.id}/stock`, {
                            method: 'PATCH',
                            body: JSON.stringify({ stock, version: p.version }),
                          }),
                        'Остатки обновлены',
                      )
                    }
                  />
                ) : (
                  <article
                    className={`admin-card product-admin-card${selecting && selected.includes(p.id) ? ' admin-card-selected' : ''}`}
                    key={p.id}
                  >
                    <div className="row">
                      {selecting && (
                        <label className="admin-item-select">
                          <input
                            type="checkbox"
                            aria-label={`Выбрать ${p.sku}`}
                            checked={selected.includes(p.id)}
                            onChange={(e) => {
                              setBulkTarget(null);
                              setSelected((ids) =>
                                e.target.checked
                                  ? [...ids, p.id]
                                  : ids.filter((id) => id !== p.id),
                              );
                            }}
                          />
                        </label>
                      )}
                      <ProductImage
                        style={{
                          width: 64,
                          height: 64,
                          flex: '0 0 64px',
                          background: 'white',
                          borderRadius: 4,
                        }}
                        src={p.images[0]}
                        alt={p.name}
                      />
                      <div>
                        <h3>{p.name}</h3>
                        <p>
                          {p.sku} · {money(p.price)}
                          {p.images.some((image) =>
                            data.photoWarnings?.[image]?.some(
                              (w) => w !== 'interior_repaired',
                            ),
                          ) && (
                            <span className="photo-warning">
                              Проверить маску фото
                            </span>
                          )}
                          <br />
                          {p.published ? 'Опубликован' : 'Скрыт'} ·{' '}
                          {p.isDemo
                            ? 'Демо'
                            : data.sources?.[p.id]
                              ? 'СБИС'
                              : 'Вручную'}
                          {!p.images.length && ' · Без фото'}
                        </p>
                      </div>
                    </div>
                    {!selecting && (
                      <div className="row">
                        <button onClick={() => open(p)}>Редактировать</button>
                        <details className="admin-more">
                          <summary
                            aria-label={`Дополнительные действия: ${p.name}`}
                          >
                            ⋯
                          </summary>
                          <div className="admin-more-menu">
                            <button
                              disabled={loading}
                              onClick={() => {
                                const {
                                  id,
                                  sku,
                                  sizes,
                                  availability,
                                  createdAt,
                                  updatedAt,
                                  ...input
                                } = p;
                                void run(() =>
                                  api(`/api/admin/products/${p.id}`, {
                                    method: 'PUT',
                                    body: JSON.stringify({
                                      ...input,
                                      published: !p.published,
                                    }),
                                  }),
                                );
                              }}
                            >
                              {p.published ? 'Скрыть' : 'Опубликовать'}
                            </button>
                            <button
                              disabled={loading}
                              onClick={() => {
                                if (window.confirm(`Удалить «${p.name}»?`))
                                  void run(
                                    () =>
                                      api(`/api/admin/products/${p.id}`, {
                                        method: 'DELETE',
                                        body: JSON.stringify({
                                          version: p.version,
                                        }),
                                      }),
                                    'Товар удалён',
                                  );
                              }}
                            >
                              Удалить
                            </button>
                          </div>
                        </details>
                      </div>
                    )}
                    {!selecting && priceControl(p)}
                  </article>
                ),
              )}
              {!list.length && <p className="notice">Товары не найдены</p>}
            </>
          )}
          {tab === 'Интеграции' && <SabyPanel />}
          {tab === 'Настройки' && (
            <>
              <WinterSettings enabled={data?.winterSnow !== false} save={run} />
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(
                    () =>
                      api('/api/admin/settings', {
                        method: 'PUT',
                        body: JSON.stringify({
                          manager: manager.trim().replace(/^@/, ''),
                        }),
                      }),
                    'Менеджер обновлён',
                  );
                }}
              >
                <label>
                  Telegram-username менеджера
                  <input
                    value={manager}
                    maxLength={32}
                    placeholder="Без @"
                    onChange={(e) => setManager(e.target.value)}
                  />
                </label>
                <p className="notice">
                  Покупатели увидят изменение без повторного развёртывания.
                </p>
                <button className="primary" disabled={loading}>
                  Сохранить настройки
                </button>
              </form>
            </>
          )}
          {tab === 'Справочники' && (
            <>
              <label>
                Справочник
                <select
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value);
                    setTag('');
                    setNewTag('');
                  }}
                >
                  <option value="brands">Бренды</option>
                  <option value="categories">Категории</option>
                </select>
              </label>
              <label>
                Текущее значение
                <select
                  value={tag}
                  onChange={(e) => {
                    setTag(e.target.value);
                    setNewTag(e.target.value);
                  }}
                >
                  <option value="">Новое значение</option>
                  {(kind === 'brands' ? data.brands : data.categories).map(
                    (t) => (
                      <option key={t}>{t}</option>
                    ),
                  )}
                </select>
              </label>
              <label>
                Название
                <input
                  value={newTag}
                  maxLength={80}
                  onChange={(e) => setNewTag(e.target.value)}
                />
              </label>
              <div className="row">
                <button
                  disabled={loading || !newTag.trim()}
                  onClick={() =>
                    void run(() =>
                      api(`/api/admin/tags/${kind}`, {
                        method: tag ? 'PUT' : 'POST',
                        body: JSON.stringify(
                          tag
                            ? { name: tag, newName: newTag }
                            : { name: newTag },
                        ),
                      }),
                    )
                  }
                >
                  {tag ? 'Переименовать' : 'Добавить'}
                </button>
                {tag && (
                  <button
                    disabled={loading}
                    onClick={() =>
                      void run(() =>
                        api(`/api/admin/tags/${kind}`, {
                          method: 'DELETE',
                          body: JSON.stringify({ name: tag }),
                        }),
                      )
                    }
                  >
                    Удалить значение
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
function StockCard({
  product: p,
  disabled,
  priceControl,
  onSave,
}: {
  product: Product;
  disabled: boolean;
  priceControl: React.ReactNode;
  onSave: (stock: Record<string, number>) => Promise<boolean>;
}) {
  const [stock, setStock] = useState(p.stock);
  return (
    <article className="admin-card">
      <h3>{p.name}</h3>
      <p>
        {p.sku} · {p.published ? 'Опубликован' : 'Скрыт'}
      </p>
      {Object.entries(stock).map(([size, n]) => (
        <label className="stock-size" key={size}>
          <span>{p.hasSizes ? size : 'Всего'}</span>
          <input
            aria-label={`Остаток ${p.sku} ${size}`}
            type="number"
            min="0"
            max="99999"
            value={n}
            onChange={(e) =>
              setStock({ ...stock, [size]: Number(e.target.value) })
            }
          />
        </label>
      ))}
      <button disabled={disabled} onClick={() => void onSave(stock)}>
        Сохранить остатки
      </button>
      {priceControl}
    </article>
  );
}

function QuickPrice({
  product: p,
  disabled,
  onSave,
}: {
  product: Product;
  disabled: boolean;
  onSave: (price: number, oldPrice: number | null) => Promise<boolean>;
}) {
  const [price, setPrice] = useState(String(p.price)),
    [oldPrice, setOldPrice] = useState(p.oldPrice ? String(p.oldPrice) : '');
  return (
    <details className="quick-price">
      <summary>Цена и скидка</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSave(Number(price), oldPrice ? Number(oldPrice) : null);
        }}
      >
        <div className="row">
          <label>
            Цена, ₽
            <input
              aria-label={`Цена ${p.sku}`}
              type="number"
              required
              min="1"
              max="100000000"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
          <label>
            Старая цена, ₽
            <input
              aria-label={`Старая цена ${p.sku}`}
              type="number"
              min="1"
              max="100000000"
              value={oldPrice}
              onChange={(e) => setOldPrice(e.target.value)}
            />
          </label>
        </div>
        <button disabled={disabled}>Сохранить цену</button>
      </form>
    </details>
  );
}
