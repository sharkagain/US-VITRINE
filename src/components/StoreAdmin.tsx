import './StoreV3.css';
import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { StoreSaleAdmin } from './StoreSaleAdmin';
import type { Product, Session } from '../../shared/types';
import type { StoreSettings } from '../../shared/store';

type State = {
  value: StoreSettings;
  version: number;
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
export function StoreAdmin({ session }: { session: Session }) {
  const [state, setState] = useState<State | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [notice, setNotice] = useState('');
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
  return (
    <section aria-label="Настройки магазина" className="store-admin">
      <StoreSaleAdmin />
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
      <p role="status">{notice}</p>
    </section>
  );
}
