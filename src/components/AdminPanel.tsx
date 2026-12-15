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
};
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
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [loading, setLoading] = useState(false),
    [editing, setEditing] = useState<Product | null | undefined>(undefined),
    [draft, setDraft] = useState<Draft>(initial),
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
    setEditing(p ?? null);
    setError('');
    setNotice('');
    setDraft(
      p
        ? {
            name: p.name,
            brand: p.brand,
            category: p.category,
            hasSizes: p.hasSizes,
            quantity: String(p.stock[NO_SIZE] ?? 1),
            price: String(p.price),
            oldPrice: p.oldPrice ? String(p.oldPrice) : '',
            images: p.images,
            sizes: (p.hasSizes
              ? Object.entries(p.stock)
              : [['M', 1] as [string, number]]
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
      stock: draft.hasSizes
        ? Object.fromEntries(
            sizes.map((s) => [s.size.trim(), Number(s.quantity)]),
          )
        : { [NO_SIZE]: Number(quantity) },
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
        СБИС · Цена и остатки обновляются автоматически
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
      (!publication ||
        (publication === 'published'
          ? p.published
          : publication === 'hidden'
            ? !p.published
            : publication === 'demo'
              ? p.isDemo
              : p.availability === 'sold_out')),
  );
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
              onChange={(e) =>
                setDraft({ ...draft, hasSizes: e.target.checked })
              }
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
                onChange={(e) =>
                  setDraft({ ...draft, quantity: e.target.value })
                }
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
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          sizes: d.sizes.map((x, i) =>
                            i === index
                              ? { ...x, quantity: e.target.value }
                              : x,
                          ),
                        }))
                      }
                    />
                  </label>
                  <button
                    type="button"
                    aria-label={`Удалить размер ${index + 1}`}
                    disabled={draft.sizes.length === 1}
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
                disabled={draft.sizes.length >= 30}
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    sizes: [...d.sizes, { size: '', quantity: '1' }],
                  }))
                }
              >
                Добавить размер
              </button>
            </>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={draft.published}
              onChange={(e) =>
                setDraft({ ...draft, published: e.target.checked })
              }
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
              loading || uploading || (draft.published && !draft.images.length)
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
                  onChange={(e) => setSearch(e.target.value)}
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
                  onChange={(e) => setCategory(e.target.value)}
                >
                  <option value="">Все категории</option>
                  {data.categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <select
                  aria-label="Статус товара"
                  value={publication}
                  onChange={(e) => setPublication(e.target.value)}
                >
                  <option value="">Все статусы</option>
                  <option value="published">В каталоге</option>
                  <option value="hidden">Скрытые</option>
                  <option value="sold">Нет в наличии</option>
                  <option value="demo">Демо</option>
                </select>
              </div>
              {tab === 'Товары' && (
                <button className="primary" onClick={() => open()}>
                  Добавить товар
                </button>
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
                  <article className="admin-card product-admin-card" key={p.id}>
                    <div className="row">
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
                        </p>
                      </div>
                    </div>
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
                    {priceControl(p)}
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
