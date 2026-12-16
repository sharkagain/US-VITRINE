import './StoreV3.css';
import React, { useEffect, useState } from 'react';
import { api } from '../api';
import type { Product, Session } from '../../shared/types';
import type { StoreCollection, StoreSettings } from '../../shared/store';

type State = {
  value: StoreSettings;
  version: number;
  collections: StoreCollection[];
  baseUrl: string;
};
const fields = {
  city: 'Город',
  address: 'Адрес',
  yandexUrl: 'Яндекс Карты',
  gisUrl: '2ГИС',
  about: 'О магазине',
  hours: 'Часы',
  fitting: 'Примерка',
  delivery: 'Доставка',
  payment: 'Оплата',
  returns: 'Возврат',
  reviewsUrl: 'Отзывы',
  telegramUrl: 'Telegram',
  vkUrl: 'ВКонтакте',
  orderText: 'Под заказ',
} as const;
const empty = () => ({
  title: '',
  productIds: [] as string[],
  coverProductId: '',
  published: false,
  version: 0,
  id: undefined as string | undefined,
  createKey: globalThis.crypto?.randomUUID?.() as string | undefined,
});

export function StoreAdmin({ session }: { session: Session }) {
  const [state, setState] = useState<State | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [draft, setDraft] = useState(empty);
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState('');
  const [share, setShare] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([
      api<State>('/api/admin/store'),
      api<{ products: Product[] }>('/api/admin/products'),
    ])
      .then(([settings, { products }]) => {
        if (active) {
          setState(settings);
          setProducts(
            products.filter(
              (p) => !p.isDemo && !('archivedAt' in p && p.archivedAt),
            ),
          );
        }
      })
      .catch((error: Error) => {
        if (active) setNotice(error.message);
      });
    return () => {
      active = false;
    };
  }, [session.user?.id]);
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await action();
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : 'Не удалось сохранить.',
      );
    } finally {
      setBusy(false);
    }
  }
  if (!state)
    return <p role="status">{notice || 'Загрузка настроек магазина…'}</p>;
  const value = state.value;
  const set = (next: Partial<StoreSettings>) =>
    setState({ ...state, value: { ...value, ...next } });
  const selected = draft.productIds
    .map((id) => products.find((p) => p.id === id))
    .filter((p): p is Product => !!p);
  const visible = products
    .filter(
      (p) =>
        !draft.productIds.includes(p.id) &&
        [p.name, p.brand, p.sku]
          .join(' ')
          .toLocaleLowerCase('ru')
          .includes(search.trim().toLocaleLowerCase('ru')),
    )
    .slice(0, 20);
  return (
    <section aria-label="Настройки магазина и подборки" className="store-admin">
      <details>
        <summary>О магазине и контакты</summary>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const next = await api<Pick<State, 'value' | 'version'>>(
                '/api/admin/store',
                {
                  method: 'PUT',
                  body: JSON.stringify({ value, version: state.version }),
                },
              );
              setState((current) => current && { ...current, ...next });
              setNotice('Настройки сохранены.');
            });
          }}
        >
          {Object.entries(fields).map(([field, label]) => {
            const key = field as keyof typeof fields;
            return (
              <label key={field}>
                {label}
                <input
                  value={value[key] ?? ''}
                  maxLength={field.endsWith('Url') ? 512 : 120}
                  onChange={(e) => set({ [key]: e.target.value })}
                />
              </label>
            );
          })}
          <label>
            Порядок разделов (через запятую)
            <input
              value={value.sectionOrder?.join(',') ?? ''}
              onChange={(e) => set({ sectionOrder: e.target.value.split(',') })}
            />
          </label>
          <label>
            Новинки
            <select
              multiple
              value={value.newProductIds ?? []}
              onChange={(e) =>
                set({
                  newProductIds: Array.from(
                    e.target.selectedOptions,
                    (o) => o.value,
                  ),
                })
              }
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} · {p.name}
                </option>
              ))}
            </select>
          </label>
          <details>
            <summary>Соответствие категорий</summary>
            {[...new Set(products.map((p) => p.category).filter(Boolean))]
              .sort()
              .map((category) => {
                const mapping = value.categoryMapping?.[category];
                return (
                  <fieldset key={category}>
                    <legend>{category}</legend>
                    <select
                      aria-label={'Раздел для ' + category}
                      value={mapping?.group ?? ''}
                      onChange={(e) => {
                        const group = e.target.value as NonNullable<
                          StoreSettings['categoryMapping']
                        >[string]['group'];
                        const categoryMapping = { ...value.categoryMapping };
                        if (group)
                          categoryMapping[category] = { ...mapping, group };
                        else delete categoryMapping[category];
                        set({ categoryMapping });
                      }}
                    >
                      <option value="">Автоматически</option>
                      <option>Одежда</option>
                      <option>Обувь</option>
                      <option>Аксессуары</option>
                    </select>
                    {mapping && (
                      <>
                        <input
                          aria-label={'Тип для ' + category}
                          placeholder="Тип"
                          value={mapping.type ?? ''}
                          onChange={(e) =>
                            set({
                              categoryMapping: {
                                ...value.categoryMapping,
                                [category]: {
                                  ...mapping,
                                  type: e.target.value,
                                },
                              },
                            })
                          }
                        />
                        <select
                          aria-label={'Группа размеров для ' + category}
                          value={mapping.sizeGroup ?? ''}
                          onChange={(e) =>
                            set({
                              categoryMapping: {
                                ...value.categoryMapping,
                                [category]: {
                                  ...mapping,
                                  sizeGroup: (e.target.value ||
                                    undefined) as typeof mapping.sizeGroup,
                                },
                              },
                            })
                          }
                        >
                          <option value="">По типу</option>
                          <option value="top">Верх</option>
                          <option value="bottom">Низ</option>
                          <option value="shoes">Обувь</option>
                        </select>
                      </>
                    )}
                  </fieldset>
                );
              })}
          </details>
          <button type="submit" disabled={busy}>
            Сохранить настройки
          </button>
        </form>
      </details>
      <details>
        <summary>Подборки</summary>
        <button
          type="button"
          onClick={() => {
            setDraft(empty());
            setShare('');
          }}
        >
          Собрать образ
        </button>
        {state.collections.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => {
              setDraft({
                ...c,
                coverProductId: c.coverProductId ?? '',
                createKey: undefined,
              });
              setShare(c.published ? state.baseUrl + '/c/' + c.id : '');
            }}
          >
            {c.title} · {c.published ? 'опубликована' : 'черновик'}
          </button>
        ))}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const { collection } = await api<{ collection: StoreCollection }>(
                '/api/admin/store/collections',
                {
                  method: 'POST',
                  body: JSON.stringify({
                    ...draft,
                    coverProductId: draft.coverProductId || undefined,
                  }),
                },
              );
              setDraft({
                ...collection,
                createKey: undefined,
                coverProductId: collection.coverProductId ?? '',
              });
              setState(
                (current) =>
                  current && {
                    ...current,
                    collections: [
                      ...current.collections.filter(
                        (c) => c.id !== collection.id,
                      ),
                      collection,
                    ],
                  },
              );
              setShare(
                collection.published
                  ? state.baseUrl + '/c/' + collection.id
                  : '',
              );
              setNotice('Подборка сохранена.');
            });
          }}
        >
          <label>
            Название подборки
            <input
              required
              maxLength={120}
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          <label>
            Добавить товар
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Название, бренд или артикул"
            />
          </label>
          {visible.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() =>
                setDraft({ ...draft, productIds: [...draft.productIds, p.id] })
              }
            >
              ＋ {p.sku} {p.name}
            </button>
          ))}
          <ol>
            {selected.map((p, index) => (
              <li key={p.id}>
                {p.sku} {p.name}
                <button
                  type="button"
                  disabled={index === 0}
                  aria-label={'Поднять ' + p.sku}
                  onClick={() => {
                    const productIds = [...draft.productIds];
                    const i = productIds.indexOf(p.id);
                    if (i > 0) {
                      [productIds[i - 1], productIds[i]] = [
                        productIds[i],
                        productIds[i - 1],
                      ];
                      setDraft({ ...draft, productIds });
                    }
                  }}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={'Убрать ' + p.sku}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      productIds: draft.productIds.filter((id) => id !== p.id),
                      coverProductId:
                        draft.coverProductId === p.id
                          ? ''
                          : draft.coverProductId,
                    })
                  }
                >
                  ×
                </button>
              </li>
            ))}
          </ol>
          <label>
            Обложка
            <select
              value={draft.coverProductId}
              onChange={(e) =>
                setDraft({ ...draft, coverProductId: e.target.value })
              }
            >
              <option value="">Первый доступный товар</option>
              {selected.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} · {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={draft.published}
              onChange={(e) =>
                setDraft({ ...draft, published: e.target.checked })
              }
            />
            Опубликована
          </label>
          <button
            type="submit"
            disabled={busy || draft.productIds.length === 0}
          >
            Сохранить подборку
          </button>
        </form>
        {share && (
          <>
            <input
              aria-label="Ссылка на подборку"
              readOnly
              value={share}
              onFocus={(e) => e.target.select()}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await navigator.clipboard.writeText(share);
                  setNotice('Ссылка скопирована.');
                })
              }
            >
              Скопировать ссылку
            </button>
          </>
        )}
      </details>
      <p role="status">{notice}</p>
    </section>
  );
}
