import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Search,
  SlidersHorizontal,
  Heart,
  ShoppingBag,
  User,
  ArrowUpRight,
  ArrowRight,
  X,
  Plus,
  Minus,
  Grid2X2,
  Check,
} from 'lucide-react';
import {
  money,
  matchesCategory,
  storefrontCategories,
  total,
  managerUrl,
  orderText,
  type Product,
  type CartItem,
} from './catalog';
import { telegram, haptic, isManagerConfigured, useTelegram } from './platform';
import { readSaved, validCart, validFavorites, save } from './storage';
import { ProductImage } from './components/ProductImage';
import { ProductGallery } from './components/ProductGallery';
import {
  FilterDialog,
  defaultFilters,
  type Filters,
} from './components/FilterDialog';
import { useCatalog } from './hooks/useCatalog';
import { useSession } from './hooks/useSession';
import { AdminPanel } from './components/AdminPanel';
import { api } from './api';
import { NO_SIZE, type Quote } from '../shared/types';
import './style.css';
import { Snowfall } from './components/Snowfall';
import { Wordmark } from './components/Wordmark';
import { readDestination } from './deepLinks';
import { OrderSnapshot } from './components/OrderSnapshot';
type View =
  'Каталог' | 'Избранное' | 'Корзина' | 'Профиль' | 'Управление' | 'Заявка';
const routes: Record<View, string> = {
  Каталог: 'catalog',
  Избранное: 'favorites',
  Корзина: 'cart',
  Профиль: 'profile',
  Управление: 'admin',
  Заявка: 'order',
};
const routeView = (): View =>
  (Object.entries(routes).find(
    ([, route]) => route === location.hash.slice(1),
  )?.[0] as View) ?? 'Каталог';
function App() {
  const [view, setView] = useState<View>(routeView),
    [query, setQuery] = useState(''),
    [category, setCategory] = useState('Всё'),
    [filters, setFilters] = useState(false),
    [sort, setSort] = useState('edit'),
    [active, setActive] = useState<Product | null>(null),
    [size, setSize] = useState(''),
    [toast, setToast] = useState('');
  const [mode, setMode] = useState<'demo' | 'commercial'>(() =>
    new URLSearchParams(location.search).get('mode') === 'demo' ||
    import.meta.env.VITE_CATALOG_MODE === 'demo'
      ? 'demo'
      : 'commercial',
  );
  const { products, status, retry, settings, loadedMode } = useCatalog(mode);
  const managerConfigured = isManagerConfigured(settings.manager);
  const [quote, setQuote] = useState<Quote | null>(null),
    [checking, setChecking] = useState(false);
  const deepLink = useRef('');
  const [orderId, setOrderId] = useState('');
  const app = useTelegram();
  const { session, error: authError, logout } = useSession(app?.initData);
  useEffect(() => {
    const back = () => {
      const destination = readDestination(location.search, app?.initData);
      if (!location.hash && destination?.kind === 'order') {
        setOrderId(destination.id);
        setView('Заявка');
      } else setView(routeView());
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [app?.initData]);
  useEffect(() => {
    const destination = readDestination(location.search, app?.initData);
    if (!destination) return;
    const key = `${destination.kind}:${destination.id}`;
    if (deepLink.current === key) return;
    deepLink.current = key;
    if (destination.kind === 'order') {
      setOrderId(destination.id);
      setView('Заявка');
    } else {
      void api<Product>(`/api/products/${encodeURIComponent(destination.id)}`)
        .then((p) => {
          setMode(p.isDemo ? 'demo' : 'commercial');
          setSize(p.hasSizes ? '' : NO_SIZE);
          setActive(p);
        })
        .catch((e) => setToast(e.message));
    }
  }, [app?.initData]);
  const [appliedFilters, setAppliedFilters] = useState<Filters>(defaultFilters);
  const { brand, size: sizeFilter, price } = appliedFilters;
  const [favorites, setFavorites] = useState(() =>
      readSaved('vitrina:favorites:v1', [], validFavorites),
    ),
    [cart, setCart] = useState<CartItem[]>(() =>
      readSaved('vitrina:cart:v1', [], validCart),
    );
  useEffect(() => {
    if (!active || status !== 'ready' || loadedMode !== mode) return;
    const next = products.find((p) => p.id === active.id);
    if (!next && active.isDemo !== (mode === 'demo')) return;
    if (!next) {
      setActive(null);
      setToast('Товар больше недоступен');
      return;
    }
    if (next.version > active.version) {
      setActive(next);
      if (!next.hasSizes) setSize(NO_SIZE);
      else if (!next.stock[size]) setSize('');
    }
  }, [products, status, active, size, mode, loadedMode]);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => setQuote(null), [cart]);
  useEffect(() => {
    if (!save('vitrina:favorites:v1', favorites))
      setToast('Не удалось сохранить избранное на устройстве');
  }, [favorites]);
  useEffect(() => {
    if (!save('vitrina:cart:v1', cart))
      setToast('Не удалось сохранить корзину на устройстве');
  }, [cart]);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(''), 3500);
      return () => clearTimeout(t);
    }
  }, [toast]);
  useEffect(() => {
    const d = dialog.current;
    if (active) d?.showModal();
    else d?.close();
  }, [active]);
  useEffect(() => {
    if (active || filters) {
      const previous = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = previous;
      };
    }
  }, [active, filters]);
  useEffect(() => {
    if (!active && !filters && view === 'Каталог') return;
    const back = () => {
      const panel = document.querySelector<HTMLDialogElement>('dialog[open]');
      if (panel) {
        panel.dispatchEvent(new Event('cancel', { cancelable: true }));
        return;
      }
      setActive(null);
      setFilters(false);
      if (!active && !filters) {
        setView('Каталог');
        history.replaceState(null, '', '#catalog');
      }
    };
    const b = app?.BackButton;
    b?.show();
    b?.onClick(back);
    return () => {
      b?.offClick(back);
      b?.hide();
    };
  }, [active, filters, app, view]);
  const navigate = (v: View) => {
    haptic();
    if (v !== view) {
      reset();
    }
    setView(v);
    history.pushState(null, '', `#${routes[v]}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const favorite = (id: string) => {
    haptic();
    setFavorites((f) =>
      f.includes(id) ? f.filter((x) => x !== id) : [...f, id],
    );
  };
  const open = (p: Product) => {
    haptic();
    setActive(p);
    setSize(p.hasSizes ? '' : NO_SIZE);
  };
  const add = () => {
    if (!active || !size || !active.stock[size]) return;
    const existing = cart.find(
      (i) =>
        i.id === active.id &&
        (active.hasSizes
          ? i.size === size
          : ['Единый', NO_SIZE].includes(i.size)),
    );
    if (existing && existing.quantity >= Math.min(99, active.stock[size])) {
      setToast('Больше нет в наличии');
      return;
    }
    haptic();
    setCart((c) => {
      const exists = c.find(
        (i) =>
          i.id === active.id &&
          (active.hasSizes
            ? i.size === size
            : ['Единый', NO_SIZE].includes(i.size)),
      );
      return exists
        ? c.map((i) =>
            i === exists ? { ...i, quantity: Math.min(99, i.quantity + 1) } : i,
          )
        : [...c, { id: active.id, size, quantity: 1, unitPrice: active.price }];
    });
    setToast('Товар добавлен в корзину');
    setActive(null);
  };
  const reset = () => {
    setAppliedFilters(defaultFilters);
    setQuery('');
    setCategory('Всё');
  };
  const filtered = products
    .filter(
      (p) =>
        (view !== 'Избранное' || favorites.includes(p.id)) &&
        matchesCategory(p, category) &&
        `${p.brand} ${p.name} ${p.sku}`
          .toLowerCase()
          .includes(query.trim().toLowerCase()) &&
        (!brand || p.brand === brand) &&
        (!sizeFilter ||
          (p.availability === 'available' &&
            p.stock[sizeFilter] > 0 &&
            (p.hasSizes
              ? p.sizes.includes(sizeFilter)
              : sizeFilter === NO_SIZE))) &&
        p.price <= price,
    )
    .sort((a, b) =>
      sort === 'asc'
        ? a.price - b.price
        : sort === 'desc'
          ? b.price - a.price
          : 0,
    );
  const count = cart.reduce((s, i) => s + i.quantity, 0),
    filterCount =
      Number(!!brand) + Number(!!sizeFilter) + Number(price < 100000000);
  const checkQuote = async (snapshot = false) =>
    api<Quote>(snapshot ? '/api/cart/checkout' : '/api/cart/quote', {
      method: 'POST',
      body: JSON.stringify({
        items: cart.map((i) => ({
          ...i,
          expectedPrice:
            i.unitPrice ?? products.find((p) => p.id === i.id)?.price,
          unitPrice: undefined,
        })),
      }),
    });
  const copyOrder = async () => {
    try {
      const result = await checkQuote();
      setQuote(result);
      if (!result.ok) {
        setToast('Заказ требует проверки. Посмотрите уведомления в корзине.');
        return;
      }
      try {
        await navigator.clipboard.writeText(result.message);
        haptic();
        setToast('Текст заказа скопирован');
      } catch {
        setToast('Копирование недоступно. Выделите текст заказа ниже.');
      }
    } catch (e) {
      setToast(
        e instanceof Error
          ? e.message
          : 'Копирование недоступно. Выделите текст заказа ниже.',
      );
    }
  };
  const checkout = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const result = await checkQuote(true);
      setQuote(result);
      if (!result.ok) {
        setToast('Проверьте изменения цены и наличия');
        return;
      }
      if (!result.url) {
        setToast('Менеджер ещё не подключён');
        return;
      }
      haptic();
      if (telegram()?.openTelegramLink)
        telegram()?.openTelegramLink(result.url);
      else window.location.assign(result.url);
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setChecking(false);
    }
  };
  const askDetails = async () => {
    if (!active || checking) return;
    setChecking(true);
    try {
      const result = await api<{ url: string | null }>(
        `/api/products/${active.id}/inquiry`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...(active.hasSizes && size ? { size } : {}),
          }),
        },
      );
      if (!result.url) {
        setToast('Менеджер ещё не подключён');
        return;
      }
      haptic();
      if (telegram()?.openTelegramLink)
        telegram()?.openTelegramLink(result.url);
      else window.location.assign(result.url);
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setChecking(false);
    }
  };
  const customOrder = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const result = await api<{ url: string | null }>('/api/contact', {
        method: 'POST',
        body: JSON.stringify({ query: query.slice(0, 300) }),
      });
      if (!result.url) {
        setToast('Менеджер ещё не подключён');
        return;
      }
      haptic();
      if (telegram()?.openTelegramLink)
        telegram()?.openTelegramLink(result.url);
      else window.location.assign(result.url);
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setChecking(false);
    }
  };
  const missing = (id: string): Product => ({
    id,
    sku: id,
    name: 'Товар недоступен',
    brand: '',
    category: '',
    price: 0,
    sizes: [],
    stock: {},
    hasSizes: true,
    images: ['/placeholder.svg'],
    published: false,
    isDemo: false,
    availability: 'sold_out',
    createdAt: '',
    updatedAt: '',
    version: 0,
  });
  return (
    <>
      {view !== 'Управление' &&
        status === 'ready' &&
        settings.winterSnow !== false && <Snowfall />}
      {view !== 'Управление' && (
        <header>
          <button
            className="wordmark"
            aria-label="ВИТРИНА US?"
            onClick={() => navigate('Каталог')}
          >
            <Wordmark />
          </button>

          <div className="header-actions">
            <button
              aria-label="Избранное"
              onClick={() => navigate('Избранное')}
            >
              <Heart size={20} />
            </button>
            <button aria-label="Корзина" onClick={() => navigate('Корзина')}>
              <ShoppingBag size={20} />
              <span className="counter" key={count}>
                {count}
              </span>
            </button>
          </div>
        </header>
      )}
      <main
        key={view}
        className={view === 'Управление' ? 'admin-screen' : undefined}
      >
        {(view === 'Каталог' || view === 'Избранное') && (
          <section id="collection" className="collection">
            <h1 className="sr-only">
              {view === 'Каталог' ? 'Каталог' : 'Избранное'}
            </h1>
            {view === 'Избранное' && (
              <h2 className="screen-title">
                Избранное <sup>{favorites.length}</sup>
              </h2>
            )}
            <div className="toolbar">
              <label className="search">
                <Search size={18} />
                <input
                  aria-label="Поиск товаров"
                  placeholder="Название или бренд"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && (
                  <button
                    aria-label="Очистить поиск"
                    onClick={() => setQuery('')}
                  >
                    <X size={15} />
                  </button>
                )}
              </label>
              <button
                className={`filter-button ${filterCount ? 'has-filters' : ''}`}
                onClick={() => setFilters(true)}
              >
                <SlidersHorizontal size={17} />
                Фильтры{filterCount > 0 && ` (${filterCount})`}
              </button>
            </div>
            <div className="category-row">
              {storefrontCategories(products).map((c) => (
                <button
                  key={c}
                  aria-pressed={category === c}
                  className={category === c ? 'selected' : ''}
                  onClick={() => {
                    haptic();
                    setCategory(c);
                  }}
                >
                  {c}
                  {c === 'SALE' && <span className="sale-dot" />}
                </button>
              ))}
            </div>
            <div className="results-line">
              {(filterCount > 0 || query || category !== 'Всё') && (
                <button onClick={reset}>
                  Сбросить всё <X size={12} />
                </button>
              )}
            </div>
            {view === 'Каталог' && (
              <button
                className="sourcing-tile"
                onClick={() => void customOrder()}
                disabled={checking}
              >
                <Search size={23} />
                <span>
                  <strong>Не нашли то, что искали?</strong>
                  <small>Привезём нужный товар под заказ</small>
                </span>
                <ArrowUpRight size={22} />
              </button>
            )}
            <div className="product-grid" aria-busy={status === 'loading'}>
              {status === 'loading' &&
                !products.length &&
                Array.from({ length: 4 }, (_, i) => (
                  <div
                    className="product-card skeleton"
                    key={`skeleton-${i}`}
                    aria-hidden="true"
                  >
                    <div className="product-visual" />
                    <div className="skeleton-line" />
                    <div className="skeleton-line short" />
                  </div>
                ))}
              {filtered.map((p, index) => (
                <article
                  key={p.id}
                  className="product-card"
                  style={{ animationDelay: `${Math.min(index, 4) * 40}ms` }}
                >
                  <div className="product-visual">
                    <button
                      className="image-button"
                      aria-label={`Открыть ${p.name}`}
                      onClick={() => open(p)}
                    >
                      <ProductImage
                        src={p.images[0]}
                        alt={p.name}
                        loading="lazy"
                      />
                    </button>
                    <span className="product-tag">
                      {p.isDemo
                        ? 'ДЕМО'
                        : p.availability === 'sold_out'
                          ? 'НЕТ В НАЛИЧИИ'
                          : p.oldPrice
                            ? 'SALE'
                            : 'В НАЛИЧИИ'}
                    </span>
                    <button
                      className={`favorite ${favorites.includes(p.id) ? 'is-favorite' : ''}`}
                      aria-label={`${favorites.includes(p.id) ? 'Убрать из избранного' : 'Добавить в избранное'}: ${p.name}`}
                      onClick={() => favorite(p.id)}
                    >
                      <Heart
                        size={20}
                        fill={
                          favorites.includes(p.id) ? 'currentColor' : 'none'
                        }
                      />
                    </button>
                  </div>
                  <button className="product-info" onClick={() => open(p)}>
                    {p.brand && p.brand.toLowerCase() !== 'не указан' && (
                      <span className="brand">{p.brand}</span>
                    )}
                    <h3>{p.name}</h3>
                    <span className="sizes">
                      {p.availability === 'sold_out'
                        ? 'Нет в наличии'
                        : p.hasSizes
                          ? p.sizes.filter((s) => p.stock[s] > 0).join(' · ')
                          : 'Без размера'}
                    </span>
                    <div className="prices">
                      <strong>{money(p.price)}</strong>
                      {p.oldPrice && <del>{money(p.oldPrice)}</del>}
                    </div>
                  </button>
                  <button
                    className="choose-size"
                    disabled={p.availability === 'sold_out'}
                    onClick={() => open(p)}
                    aria-label={`${p.hasSizes ? 'Выбрать размер' : 'Открыть товар'}: ${p.name}`}
                  >
                    {p.hasSizes ? 'Выбрать размер' : 'Смотреть товар'}{' '}
                    <Plus size={16} />
                  </button>
                </article>
              ))}
            </div>
            {status === 'loading' && (
              <div className="catalog-status" role="status">
                Загружаем коллекцию…
              </div>
            )}
            {status === 'error' && (
              <div className="empty" role="alert">
                <h3>Не удалось загрузить каталог</h3>
                <p>Попробуйте ещё раз.</p>
                <button className="primary" onClick={retry}>
                  Повторить загрузку
                </button>
              </div>
            )}
            {status === 'ready' && !filtered.length && (
              <div className="empty">
                <Heart size={32} />
                <h3>
                  {view === 'Избранное' && !favorites.length
                    ? 'Сохраните то, что нравится'
                    : view === 'Каталог'
                      ? 'Не нашли нужный товар?'
                      : 'Ничего не найдено'}
                </h3>
                <p>
                  {view === 'Каталог'
                    ? 'Даже если товара нет в нашем каталоге, мы можем привезти его специально для вас'
                    : 'Попробуйте другие параметры или загляните в каталог.'}
                </p>
                <button
                  className="primary"
                  onClick={() => {
                    if (view === 'Каталог') {
                      void customOrder();
                      return;
                    }
                    reset();
                    navigate('Каталог');
                  }}
                >
                  {view === 'Каталог'
                    ? 'Заказать через менеджера'
                    : 'Перейти в каталог'}{' '}
                  <ArrowRight size={18} />
                </button>
              </div>
            )}
            {view === 'Каталог' &&
              status === 'ready' &&
              filtered.length > 0 && (
                <div className="sourcing-end">
                  <span className="brand">ВИТРИНА US? / ПОД ЗАКАЗ</span>
                  <h3>Любой бренд. Любая модель.</h3>
                  <p>
                    Не ограничивайтесь нашим ассортиментом. Найдём, выкупим и
                    привезём нужную вам вещь под заказ
                  </p>
                  <button
                    className="primary"
                    disabled={checking}
                    onClick={() => void customOrder()}
                  >
                    Связаться с менеджером <ArrowUpRight size={18} />
                  </button>
                </div>
              )}
          </section>
        )}
        {view === 'Заявка' && (
          <OrderSnapshot
            id={
              orderId || new URLSearchParams(location.search).get('order') || ''
            }
          />
        )}
        {view === 'Корзина' && (
          <section className="collection">
            <h2>
              Корзина <sup>{count}</sup>
            </h2>
            {cart.length ? (
              <div className="cart-layout">
                <div>
                  {cart.map((i) => {
                    const p =
                      products.find((p) => p.id === i.id) ?? missing(i.id);
                    return (
                      <article className="cart-item" key={i.id + i.size}>
                        <button onClick={() => open(p)}>
                          <ProductImage src={p.images[0]} alt={p.name} />
                        </button>
                        <div>
                          {p.brand && p.brand.toLowerCase() !== 'не указан' && (
                            <span className="brand">{p.brand}</span>
                          )}
                          <h3>{p.name}</h3>
                          <p>
                            {p.hasSizes ? `Размер: ${i.size}` : 'Без размера'}
                          </p>
                          <strong>{money(p.price * i.quantity)}</strong>
                          <div className="quantity">
                            <button
                              aria-label={`Уменьшить количество ${p.name}`}
                              disabled={i.quantity === 1}
                              onClick={() =>
                                setCart((c) =>
                                  c.map((x) =>
                                    x === i
                                      ? { ...x, quantity: x.quantity - 1 }
                                      : x,
                                  ),
                                )
                              }
                            >
                              <Minus size={14} />
                            </button>
                            <span>{i.quantity}</span>
                            <button
                              aria-label={`Увеличить количество ${p.name}`}
                              disabled={
                                i.quantity >=
                                Math.min(
                                  99,
                                  p.stock[p.hasSizes ? i.size : NO_SIZE] ?? 0,
                                )
                              }
                              onClick={() =>
                                setCart((c) =>
                                  c.map((x) =>
                                    x === i
                                      ? { ...x, quantity: x.quantity + 1 }
                                      : x,
                                  ),
                                )
                              }
                            >
                              <Plus size={14} />
                            </button>
                          </div>
                        </div>
                        <button
                          aria-label={`Удалить ${p.name}`}
                          onClick={() =>
                            setCart((c) => c.filter((x) => x !== i))
                          }
                        >
                          <X size={18} />
                        </button>
                      </article>
                    );
                  })}
                </div>
                <aside className="summary">
                  <div>
                    <span>Товары ({count})</span>
                    <span>{money(total(cart, products))}</span>
                  </div>
                  <div className="summary-total">
                    <strong>Итого</strong>
                    <strong>{money(total(cart, products))}</strong>
                  </div>
                  <p>
                    Оплата и доставка согласовываются лично с менеджером.
                    Наличие требует подтверждения.
                  </p>
                  {quote && !quote.ok && (
                    <div className="checkout-notice" role="alert">
                      {quote.issues.map((issue, index) => (
                        <p key={index}>{issue.message}</p>
                      ))}
                      {quote.issues.some((i) => i.price !== undefined) && (
                        <button
                          className="copy-order"
                          onClick={() => {
                            setCart((items) =>
                              items.map((i) => ({
                                ...i,
                                unitPrice:
                                  quote.issues.find(
                                    (x) =>
                                      x.id === i.id && x.price !== undefined,
                                  )?.price ?? i.unitPrice,
                              })),
                            );
                            setQuote(null);
                            retry();
                          }}
                        >
                          Принять актуальные цены
                        </button>
                      )}
                    </div>
                  )}
                  <button
                    className="primary"
                    disabled={!managerConfigured || checking}
                    onClick={checkout}
                  >
                    {checking
                      ? 'Проверяем наличие…'
                      : 'Оформить заказ с менеджером'}
                    <ArrowUpRight size={18} />
                  </button>
                  <button className="copy-order" onClick={copyOrder}>
                    Скопировать текст заказа
                  </button>
                  <details
                    className="order-preview"
                    onToggle={(e) => {
                      if (e.currentTarget.open)
                        void checkQuote()
                          .then(setQuote)
                          .catch((e) => setToast(e.message));
                    }}
                  >
                    <summary>Посмотреть текст заказа</summary>
                    <textarea
                      aria-label="Текст заказа"
                      readOnly
                      value={
                        quote?.message ??
                        cart
                          .map((i) => {
                            const p = products.find((p) => p.id === i.id);
                            return `${p?.name ?? 'Товар недоступен'} · ${p?.sku ?? i.id} · размер ${i.size} · ${i.quantity} шт.`;
                          })
                          .join('\n')
                      }
                    />
                  </details>
                  {!managerConfigured && (
                    <p role="status">
                      Менеджер ещё не подключён. Корзина сохранена на
                      устройстве.
                    </p>
                  )}
                </aside>
              </div>
            ) : (
              <div className="empty">
                <ShoppingBag size={36} />
                <h3>Корзина пуста</h3>
                <p>Добавьте понравившиеся вещи из каталога.</p>
                <button className="primary" onClick={() => navigate('Каталог')}>
                  Смотреть каталог <ArrowRight size={18} />
                </button>
              </div>
            )}
          </section>
        )}
        {view === 'Профиль' && (
          <section className="collection profile">
            <h2>Ваш профиль</h2>
            <div className="profile-intro">
              <User size={36} />
              <h3>
                {session.user
                  ? `${session.user.first_name} ${session.user.last_name ?? ''}`
                  : 'Гостевой профиль'}
              </h3>
              <p>Корзина и избранное сохраняются на этом устройстве.</p>
              <span className="badge">
                {session.user
                  ? 'Telegram подтверждён сервером'
                  : 'Гостевой режим'}
              </span>
              {authError && <p role="status">{authError}</p>}
            </div>
            {session.isAdmin && (
              <button
                className="staff-link"
                onClick={() => navigate('Управление')}
              >
                Управление магазином <ArrowRight size={16} />
              </button>
            )}
            {settings.allowDemo && (
              <div className="demo-switch">
                Каталог:
                <button
                  aria-pressed={mode === 'commercial'}
                  onClick={() => {
                    setMode('commercial');
                    setQuote(null);
                  }}
                >
                  Ассортимент
                </button>
                <button
                  aria-pressed={mode === 'demo'}
                  onClick={() => {
                    setMode('demo');
                    setQuote(null);
                  }}
                >
                  Демо
                </button>
              </div>
            )}
            {session.user && (
              <button
                className="copy-order"
                onClick={() => void logout().catch((e) => setToast(e.message))}
              >
                Выйти из аккаунта
              </button>
            )}
            <div className="profile-links">
              <button onClick={() => navigate('Избранное')}>
                Избранное{' '}
                <span>
                  {favorites.length} <ArrowRight size={16} />
                </span>
              </button>
              <button onClick={() => navigate('Корзина')}>
                Моя корзина{' '}
                <span>
                  {count} <ArrowRight size={16} />
                </span>
              </button>
            </div>
            <details>
              <summary>Как оформить заказ?</summary>
              <p>
                Выберите товар и размер, добавьте его в корзину и нажмите
                «Оформить заказ с менеджером». Telegram откроет диалог с текстом
                заказа. Отправьте сообщение самостоятельно. Оплата и доставка
                обсуждаются лично.
              </p>
            </details>
            {(settings.allowDemo || mode === 'demo') && (
              <details>
                <summary>О демонстрационном каталоге</summary>
                <p>
                  Только карточки с отметкой «Демо» являются демонстрационными и
                  не входят в реальный ассортимент. Наличие и стоимость
                  коммерческих товаров проверяются сервером перед оформлением.
                </p>
              </details>
            )}
          </section>
        )}
        {view === 'Управление' && (
          <AdminPanel session={session} onClose={() => navigate('Каталог')} />
        )}
      </main>
      {view !== 'Управление' && (
        <nav className="bottom-nav" aria-label="Основная навигация">
          {(
            [
              ['Каталог', Grid2X2],
              ['Избранное', Heart],
              ['Корзина', ShoppingBag],
              ['Профиль', User],
            ] as const
          ).map(([v, Icon]) => (
            <button
              key={v}
              aria-current={view === v ? 'page' : undefined}
              className={view === v ? 'active' : ''}
              onClick={() => navigate(v)}
            >
              <span>
                <Icon size={20} />
                {v === 'Корзина' && count > 0 && <b key={count}>{count}</b>}
              </span>
              {v}
            </button>
          ))}
        </nav>
      )}
      <dialog
        aria-labelledby="product-title"
        ref={dialog}
        onCancel={() => setActive(null)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setActive(null);
        }}
      >
        {active && (
          <div className="detail">
            <button
              className="close-dialog"
              aria-label="Закрыть товар"
              onClick={() => setActive(null)}
            >
              <X />
            </button>
            <ProductGallery key={active.id} product={active} />
            <div className="detail-info">
              {active.isDemo && <span className="detail-demo">Демо</span>}
              {active.brand && active.brand.toLowerCase() !== 'не указан' && (
                <span className="brand">{active.brand}</span>
              )}
              <h2 id="product-title">{active.name}</h2>
              <div className="prices">
                <strong>{money(active.price)}</strong>
                {active.oldPrice && <del>{money(active.oldPrice)}</del>}
              </div>
              <p>Артикул: {active.sku}</p>
              {active.color && <p>Цвет: {active.color}</p>}
              {active.sizeNote && <p>{active.sizeNote}</p>}
              {active.hasSizes && (
                <>
                  <label>Выберите размер</label>
                  <div className="size-options">
                    {active.sizes.map((s) => (
                      <button
                        key={s}
                        disabled={!active.stock[s]}
                        aria-pressed={size === s}
                        className={size === s ? 'selected' : ''}
                        onClick={() => {
                          setSize(s);
                          haptic();
                        }}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <button
                className="primary"
                disabled={!size || !active.stock[size]}
                onClick={add}
              >
                {size ? 'Добавить в корзину' : 'Выберите размер'}
                <ShoppingBag size={18} />
              </button>
              <button
                className="details-manager"
                disabled={!managerConfigured || checking}
                onClick={() => void askDetails()}
              >
                Узнать детали у менеджера
                <ArrowUpRight size={17} />
              </button>
              <button
                className="detail-favorite"
                onClick={() => favorite(active.id)}
              >
                <Heart
                  size={17}
                  fill={favorites.includes(active.id) ? 'currentColor' : 'none'}
                />
                {favorites.includes(active.id)
                  ? 'В избранном'
                  : 'Сохранить в избранное'}
              </button>
              <small>Наличие, оплата и доставка — через менеджера.</small>
            </div>
          </div>
        )}
      </dialog>
      <FilterDialog
        open={filters}
        value={appliedFilters}
        products={products}
        sort={sort}
        onSortChange={setSort}
        onClose={() => setFilters(false)}
        onApply={(value) => {
          setAppliedFilters(value);
          setFilters(false);
          haptic();
        }}
      />

      {toast && (
        <div className="toast" role="status">
          <Check size={17} />
          {toast}
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
