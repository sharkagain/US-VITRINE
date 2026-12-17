import { CategorySheet } from './components/CategorySheet';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SlidersHorizontal, Heart, ArrowRight, X, Check } from 'lucide-react';
import {
  classification,
  money,
  defaultFilters,
  filterProducts,
  searchProduct,
  hasDiscount,
  type Filters,
  type MySizes,
  matchesCategory,
  storefrontCategories,
  type Product,
  type CartItem,
} from './catalog';
import { telegram, haptic, isManagerConfigured, useTelegram } from './platform';
import { readSaved, validCart, validFavorites, save } from './storage';
import { ProductImage } from './components/ProductImage';
import { SaleHero, saleHeroEligible } from './components/SaleHero';
import { FilterDialog } from './components/FilterDialog';
import { AddressSheet } from './components/AddressSheet';
import { DEFAULT_STORE } from '../shared/store';
import { buyerAnalyticsSource, trackAnalytics } from './analytics';
import { ProductDetail, initialProductSize } from './components/ProductDetail';
import { CartView } from './components/CartView';
import { CollectionView } from './components/CollectionView';
import { SpecialOrderCTA, StorefrontShop } from './components/StorefrontShop';
import { useCatalog } from './hooks/useCatalog';
import { useSession } from './hooks/useSession';
import { AdminPanel, adminEditorBackEvent } from './components/AdminPanel';
import { api, ApiError } from './api';
import { NO_SIZE, type Quote } from '../shared/types';
import './style.css';
import { Snowfall } from './components/Snowfall';
import { Wordmark } from './components/Wordmark';
import { readDestination } from './deepLinks';
import { OrderSnapshot } from './components/OrderSnapshot';
type View =
  | 'Каталог'
  | 'Избранное'
  | 'Корзина'
  | 'Магазин'
  | 'Управление'
  | 'Заявка'
  | 'Подборка';
const routes: Record<View, string> = {
  Каталог: 'catalog',
  Избранное: 'favorites',
  Корзина: 'cart',
  Магазин: 'profile',
  Управление: 'admin',
  Заявка: 'order',
  Подборка: 'collection',
};
const routeView = (): View =>
  (Object.entries(routes).find(
    ([, route]) => route === location.hash.slice(1),
  )?.[0] as View) ?? 'Каталог';
function App() {
  const [view, setView] = useState<View>(routeView),
    [query, setQuery] = useState(''),
    [family, setFamily] = useState(''),
    [category, setCategory] = useState('Всё'),
    [filters, setFilters] = useState(false),
    [sizeSetup, setSizeSetup] = useState(false),
    [addressOpen, setAddressOpen] = useState(false),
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
  const store = { ...DEFAULT_STORE, ...settings.store };
  const catalogPosition = useRef({ y: 0, x: 0 });
  const categoryRow = useRef<HTMLDivElement>(null);
  const [mySizes, setMySizes] = useState<MySizes>(() => {
    try {
      const parsed =
        JSON.parse(localStorage.getItem('vitrina:my-sizes:v1') ?? '{}') ?? {};
      return {
        top: typeof parsed.top === 'string' ? parsed.top.slice(0, 24) : '',
        bottom:
          typeof parsed.bottom === 'string' ? parsed.bottom.slice(0, 24) : '',
        shoes:
          typeof parsed.shoes === 'string' ? parsed.shoes.slice(0, 24) : '',
      };
    } catch {
      return { top: '', bottom: '', shoes: '' };
    }
  });
  const updateMySizes = (sizes: MySizes) => {
    const next = Object.fromEntries(
      Object.entries(sizes).map(([k, v]) => [k, v.trim()]),
    ) as MySizes;
    setMySizes(next);
    save('vitrina:my-sizes:v1', next);
  };
  useLayoutEffect(() => {
    if (view !== 'Каталог') {
      window.scrollTo({ top: 0 });
      return;
    }
    if (categoryRow.current)
      categoryRow.current.scrollLeft = catalogPosition.current.x;
    window.scrollTo({ top: catalogPosition.current.y });
    const remember = () => {
      catalogPosition.current.y = window.scrollY;
    };
    window.addEventListener('scroll', remember, { passive: true });
    return () => window.removeEventListener('scroll', remember);
  }, [view]);
  const managerConfigured = isManagerConfigured(settings.manager);
  const [quote, setQuote] = useState<Quote | null>(null),
    [checking, setChecking] = useState(false);
  const deepLink = useRef('');
  const [orderId, setOrderId] = useState('');
  const [collectionId, setCollectionId] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const markPointer = () => {
      root.dataset.focusNavigation = 'pointer';
    };
    const markKeyboard = (event: KeyboardEvent) => {
      if (event.key === 'Tab') root.dataset.focusNavigation = 'keyboard';
    };
    document.addEventListener('pointerdown', markPointer, true);
    document.addEventListener('keydown', markKeyboard, true);
    return () => {
      document.removeEventListener('pointerdown', markPointer, true);
      document.removeEventListener('keydown', markKeyboard, true);
      delete root.dataset.focusNavigation;
    };
  }, []);
  const app = useTelegram();
  const { session } = useSession(app?.initData);
  const startParam = new URLSearchParams(app?.initData).get('start_param');
  const analyticsContext = {
    mode,
    preview: session.isAdmin || (!!app?.initData && !session.user),
    verifiedAccount: session.user?.id,
    startParam,
  };
  useEffect(() => {
    const back = () => {
      const destination = readDestination(
        location.search,
        app?.initData,
        location.pathname,
      );
      if (!location.hash && destination?.kind === 'order') {
        setOrderId(destination.id);
        setView('Заявка');
      } else if (!location.hash && destination?.kind === 'collection') {
        setMode('commercial');
        setCollectionId(destination.id);
        setView('Подборка');
      } else setView(routeView());
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [app?.initData]);
  useEffect(() => {
    const destination = readDestination(
      location.search,
      app?.initData,
      location.pathname,
    );
    if (!destination) return;
    const key = `${destination.kind}:${destination.id}`;
    if (deepLink.current === key) return;
    deepLink.current = key;
    if (destination.kind === 'order') {
      setOrderId(destination.id);
      setView('Заявка');
    } else if (destination.kind === 'collection' && !location.hash) {
      setMode('commercial');
      setCollectionId(destination.id);
      setView('Подборка');
    } else if (destination.kind === 'product') {
      void api<Product>(`/api/products/${encodeURIComponent(destination.id)}`)
        .then((p) => {
          setMode(p.isDemo ? 'demo' : 'commercial');
          setSize(initialProductSize(p));
          setActive(p);
        })
        .catch((e) => {
          if (e?.status === 404 || e?.message === 'Товар недоступен')
            setUnavailable(true);
          else setToast(e.message);
        });
    }
  }, [app?.initData]);
  const [appliedFilters, setAppliedFilters] = useState<Filters>(defaultFilters);
  const { brand, size: sizeFilter, price, sort } = appliedFilters;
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
      else if (!next.stock[size]) setSize(initialProductSize(next));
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
    if (active || filters || addressOpen || family) {
      const previous = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = previous;
      };
    }
  }, [family, active, filters, addressOpen]);
  useEffect(() => {
    if (!active && !filters && !addressOpen && !family && view === 'Каталог')
      return;
    const back = () => {
      const panel = Array.from(
        document.querySelectorAll<HTMLDialogElement>('dialog[open]'),
      ).at(-1);
      if (panel) {
        panel.dispatchEvent(new Event('cancel', { cancelable: true }));
        return;
      }
      if (
        view === 'Управление' &&
        !window.dispatchEvent(
          new Event(adminEditorBackEvent, { cancelable: true }),
        )
      )
        return;
      setActive(null);
      setFilters(false);
      if (!active && !filters) {
        setView('Каталог');
        history.replaceState(
          null,
          '',
          view === 'Подборка' ? '/#catalog' : '#catalog',
        );
      }
    };
    const b = app?.BackButton;
    b?.show();
    b?.onClick(back);
    return () => {
      b?.offClick(back);
      b?.hide();
    };
  }, [family, active, filters, addressOpen, app, view]);
  const navigate = (v: View) => {
    haptic();
    if (v === view) return;
    setView(v);
    history.pushState(
      null,
      '',
      `${view === 'Подборка' ? '/' : ''}#${routes[v]}`,
    );
  };
  const favorite = (id: string) => {
    haptic();
    if (!favorites.includes(id))
      trackAnalytics({ kind: 'favorite_add', productId: id }, analyticsContext);
    setFavorites((f) =>
      f.includes(id) ? f.filter((x) => x !== id) : [...f, id],
    );
  };
  const open = (p: Product) => {
    haptic();
    setActive(p);

    setSize(initialProductSize(p));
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
    trackAnalytics(
      { kind: 'cart_add', productId: active.id, size },
      analyticsContext,
    );
    setToast('Товар добавлен в корзину');
    setActive(null);
  };
  const reset = () => {
    setAppliedFilters(defaultFilters);
    setQuery('');
    setCategory('Всё');
  };
  const sections = React.useMemo(
    () => storefrontCategories(products, store, mySizes),
    [products, store, mySizes],
  );
  const effectiveCategory = sections.includes(category) ? category : 'Всё';
  const primarySections = [
    'Всё',
    'Одежда',
    'Обувь',
    'Аксессуары',
    'Мой размер',
  ].filter((c) => sections.includes(c));
  const typesByGroup = new Map<string, Set<string>>();
  for (const p of products) {
    const { group, type } = classification(p, store);
    if (!group || !type || !sections.includes(type)) continue;
    if (!typesByGroup.has(group)) typesByGroup.set(group, new Set());
    typesByGroup.get(group)!.add(type);
  }
  const inSection = (c: string) =>
    effectiveCategory === c || !!typesByGroup.get(c)?.has(effectiveCategory);
  const productsForCategory = (selectedCategory: string, sizes: MySizes) =>
    products.filter(
      (p) =>
        p.availability === 'available' &&
        matchesCategory(p, selectedCategory, store, sizes) &&
        searchProduct(p, query, store),
    );
  const familyCounts = new Map<string, number>();
  if (family) {
    const result = filterProducts(
      productsForCategory(family, mySizes),
      appliedFilters,
    );
    familyCounts.set(family, result.length);
    for (const product of result) {
      const type = classification(product, store).type;
      if (type && type !== family)
        familyCounts.set(type, (familyCounts.get(type) ?? 0) + 1);
    }
  }
  const baseResults =
    view === 'Избранное'
      ? products.filter((p) => favorites.includes(p.id))
      : productsForCategory(effectiveCategory, mySizes);
  const filtered =
    view === 'Избранное'
      ? baseResults
      : filterProducts(baseResults, appliedFilters);
  const showSearchOrder =
    view === 'Каталог' &&
    status === 'ready' &&
    !filtered.length &&
    Boolean(query.trim()) &&
    !products.some(
      (product) =>
        product.availability === 'available' &&
        searchProduct(product, query, store),
    );
  const count = cart.reduce((s, i) => s + i.quantity, 0);
  const filterCount =
    Number(!!brand) +
    Number(!!sizeFilter) +
    Number(price !== null) +
    Number(sort !== 'edit') +
    Number(!!appliedFilters.color) +
    Number(!!appliedFilters.sale) +
    Number(['SALE', 'Новинки'].includes(effectiveCategory));
  const featuredSale =
    view === 'Каталог' &&
    mode === 'commercial' &&
    loadedMode === mode &&
    status === 'ready' &&
    !query.trim() &&
    effectiveCategory === 'Всё' &&
    filterCount === 0 &&
    store.saleProductId
      ? filtered.find(
          (p) => p.id === store.saleProductId && saleHeroEligible(p),
        )
      : undefined;
  const gridProducts = featuredSale
    ? filtered.filter((p) => p.id !== featuredSale.id)
    : filtered;
  useEffect(() => {
    if (
      view === 'Каталог' &&
      mode === 'commercial' &&
      loadedMode === mode &&
      status === 'ready' &&
      analyticsContext.verifiedAccount &&
      !analyticsContext.preview
    )
      trackAnalytics({ kind: 'catalog_view' }, analyticsContext);
  }, [
    view,
    mode,
    loadedMode,
    status,
    analyticsContext.verifiedAccount,
    analyticsContext.preview,
    startParam,
  ]);
  const activeCommercialId = active && !active.isDemo ? active.id : null;
  useEffect(() => {
    if (
      activeCommercialId &&
      analyticsContext.verifiedAccount &&
      !analyticsContext.preview
    )
      trackAnalytics(
        { kind: 'product_view', productId: activeCommercialId },
        { ...analyticsContext, mode: 'commercial' },
      );
  }, [
    activeCommercialId,
    analyticsContext.verifiedAccount,
    analyticsContext.preview,
    startParam,
  ]);
  useEffect(() => {
    if (
      view !== 'Каталог' ||
      !query.trim() ||
      filtered.length ||
      status !== 'ready' ||
      loadedMode !== mode ||
      mode === 'demo'
    )
      return;
    const t = setTimeout(
      () => trackAnalytics({ kind: 'search_empty' }, analyticsContext),
      650,
    );
    return () => clearTimeout(t);
  }, [
    view,
    query,
    filtered.length,
    status,
    loadedMode,
    mode,
    analyticsContext.preview,
    startParam,
  ]);
  const checkQuote = async (snapshot = false) =>
    api<Quote>(snapshot ? '/api/cart/checkout' : '/api/cart/quote', {
      method: 'POST',
      body: JSON.stringify({
        ...(snapshot
          ? { source: buyerAnalyticsSource(startParam ?? undefined) }
          : {}),
        items: cart.map((i) => ({
          ...i,
          expectedPrice:
            i.unitPrice ?? products.find((p) => p.id === i.id)?.price,
          unitPrice: undefined,
        })),
      }),
    });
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
      trackAnalytics({ kind: 'manager_click' }, analyticsContext);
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
        `/api/products/${encodeURIComponent(active.id)}/inquiry`,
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
      trackAnalytics(
        {
          kind: 'manager_click',
          productId: active.id,
          ...(size ? { size } : {}),
        },
        analyticsContext,
      );
      if (telegram()?.openTelegramLink)
        telegram()?.openTelegramLink(result.url);
      else window.location.assign(result.url);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 409)) {
        const id = active.id;
        setSize('');
        if (e.status === 404)
          setActive((previous) => (previous?.id === id ? null : previous));
        if (e.status === 409) {
          try {
            const refreshed = await api<Product>(
              '/api/products/' + encodeURIComponent(id),
            );
            setActive((previous) =>
              previous?.id === id ? refreshed : previous,
            );
          } catch {
            // The original stale-data message remains visible.
          }
        }
        retry();
      }
      setToast((e as Error).message);
    } finally {
      setChecking(false);
    }
  };
  const customOrder = async (term = query) => {
    if (checking) return;
    setChecking(true);
    try {
      const result = await api<{ url: string | null }>('/api/contact', {
        method: 'POST',
        body: JSON.stringify({ query: term.slice(0, 300) }),
      });
      if (!result.url) {
        setToast('Менеджер ещё не подключён');
        return;
      }
      trackAnalytics({ kind: 'under_order_click' }, analyticsContext);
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
            aria-label="US? Витрина"
            onClick={() => navigate('Каталог')}
          >
            <Wordmark />
          </button>

          {view !== 'Магазин' && (
            <button
              className="header-address"
              onClick={() => {
                haptic();
                setAddressOpen(true);
              }}
            >
              <span className="header-address-label">АДРЕС</span>
            </button>
          )}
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
            {view === 'Каталог' && (
              <>
                <div className="toolbar">
                  <label className="search">
                    <input
                      aria-label="Поиск товаров"
                      aria-description="По названию, бренду, типу и артикулу"
                      placeholder="Название или артикул"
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
                    onClick={() => {
                      setSizeSetup(false);
                      setFilters(true);
                    }}
                  >
                    <SlidersHorizontal size={19} aria-hidden="true" />
                    <span className="sr-only">Фильтры</span>
                    {filterCount > 0 && (
                      <span className="filter-count">{filterCount}</span>
                    )}
                  </button>
                </div>
                <div
                  className="category-row"
                  ref={categoryRow}
                  onScroll={(e) => {
                    catalogPosition.current.x = e.currentTarget.scrollLeft;
                  }}
                >
                  {primarySections.map((c) => (
                    <button
                      key={c}
                      aria-pressed={inSection(c)}
                      aria-haspopup={
                        typesByGroup.get(c)?.size ? 'dialog' : undefined
                      }
                      className={inSection(c) ? 'selected' : ''}
                      onClick={() => {
                        haptic();
                        if (
                          c === 'Мой размер' &&
                          !Object.values(mySizes).some(Boolean)
                        ) {
                          setSizeSetup(true);
                          setFilters(true);
                          return;
                        }
                        if (typesByGroup.get(c)?.size) {
                          setFamily(c);
                          return;
                        }
                        setCategory(c);
                      }}
                    >
                      {inSection(c) && effectiveCategory !== c
                        ? effectiveCategory
                        : c}
                      {typesByGroup.get(c)?.size ? (
                        <span aria-hidden="true" className="chip-caret" />
                      ) : null}
                    </button>
                  ))}
                </div>
              </>
            )}
            {featuredSale && (
              <SaleHero
                product={featuredSale}
                onOpen={() => open(featuredSale)}
              />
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
              {gridProducts.map((p, index) => {
                const shownSizes =
                  p.availability === 'sold_out'
                    ? 'Нет в наличии'
                    : p.hasSizes
                      ? p.sizes.filter((s) => p.stock[s] > 0).join(' · ')
                      : 'Без размера';
                return (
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
                          thumbnail
                        />
                      </button>
                      {(p.isDemo ||
                        p.availability === 'sold_out' ||
                        p.modelImages?.includes(p.images[0]) ||
                        hasDiscount(p)) && (
                        <span className="product-tag">
                          {p.isDemo
                            ? 'ДЕМО'
                            : p.availability === 'sold_out'
                              ? 'НЕТ В НАЛИЧИИ'
                              : p.modelImages?.includes(p.images[0])
                                ? 'ФОТО МОДЕЛИ'
                                : 'SALE'}
                        </span>
                      )}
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
                      <div
                        className={`product-caption${shownSizes.length > 13 ? ' product-caption-stacked' : ''}`}
                      >
                        <h3>
                          {p.brand &&
                            p.brand.toLowerCase() !== 'не указан' &&
                            !p.name
                              .toUpperCase()
                              .includes(p.brand.toUpperCase()) && (
                              <span className="brand">{p.brand}</span>
                            )}
                          {p.name}
                        </h3>
                        <span className="sizes">{shownSizes}</span>
                      </div>
                      <div className="prices">
                        <strong>{money(p.price)}</strong>
                        {p.oldPrice !== undefined && hasDiscount(p) && (
                          <del>{money(p.oldPrice)}</del>
                        )}
                      </div>
                    </button>
                  </article>
                );
              })}
            </div>
            {status === 'loading' && (
              <div className="catalog-status" role="status">
                Загружаем коллекцию…
              </div>
            )}
            {status === 'error' && (
              <div className="empty" role="alert">
                <h3>Не удалось загрузить каталог</h3>
                <button className="primary" onClick={retry}>
                  Повторить загрузку
                </button>
              </div>
            )}
            {status === 'ready' &&
              !filtered.length &&
              (showSearchOrder ? (
                <SpecialOrderCTA
                  disabled={checking}
                  onContact={() => void customOrder()}
                />
              ) : (
                <div className="empty">
                  <Heart size={32} />
                  <h3>
                    {view === 'Избранное' && !favorites.length
                      ? 'В избранном пока ничего нет'
                      : 'Ничего не найдено'}
                  </h3>
                  {view === 'Избранное' ? (
                    <button
                      className="primary"
                      onClick={() => {
                        reset();
                        navigate('Каталог');
                      }}
                    >
                      Перейти в каталог <ArrowRight size={18} />
                    </button>
                  ) : (
                    (filterCount > 0 ||
                      effectiveCategory !== 'Всё' ||
                      Boolean(query.trim())) && (
                      <button className="primary" onClick={reset}>
                        Сбросить фильтры
                      </button>
                    )
                  )}
                </div>
              ))}
          </section>
        )}
        {view === 'Подборка' && collectionId && (
          <CollectionView
            id={collectionId}
            onProduct={open}
            onClose={() => navigate('Каталог')}
          />
        )}
        {view === 'Заявка' && (
          <OrderSnapshot
            id={
              orderId || new URLSearchParams(location.search).get('order') || ''
            }
          />
        )}
        {unavailable && view === 'Каталог' && (
          <section className="empty unavailable-product" role="status">
            <h2>Товар больше недоступен</h2>
            <button
              className="copy-order"
              onClick={() => setUnavailable(false)}
            >
              Закрыть уведомление
            </button>
          </section>
        )}
        {view === 'Корзина' && (
          <CartView
            cart={cart}
            products={products}
            quote={quote}
            checking={checking}
            managerConfigured={managerConfigured}
            onOpen={open}
            onChangeQuantity={(item, quantity) =>
              setCart((list) =>
                list.map((row) => (row === item ? { ...row, quantity } : row)),
              )
            }
            onRemove={(item) =>
              setCart((list) => list.filter((row) => row !== item))
            }
            onAcceptPrices={() => {
              if (!quote) return;
              setCart((items) =>
                items.map((item) => ({
                  ...item,
                  unitPrice:
                    quote.issues.find(
                      (issue) =>
                        issue.id === item.id && issue.price !== undefined,
                    )?.price ?? item.unitPrice,
                })),
              );
              setQuote(null);
              retry();
            }}
            onCheckout={checkout}
            onEmptyAction={() => navigate('Каталог')}
          />
        )}
        {view === 'Магазин' && (
          <section className="collection profile storefront-info">
            {session.isAdmin && (
              <div className="shop-staff-entry">
                <button
                  type="button"
                  className="staff-link"
                  onClick={() => navigate('Управление')}
                >
                  <span>Управление магазином</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </div>
            )}
            <StorefrontShop
              store={store}
              onAddress={() => {
                haptic();
                setAddressOpen(true);
              }}
              disabled={checking || !managerConfigured}
              onContact={() => void customOrder('')}
            />
            {(session.isAdmin || mode === 'demo') && settings.allowDemo && (
              <div className="demo-switch">
                <button
                  aria-pressed={mode === 'commercial'}
                  onClick={() => setMode('commercial')}
                >
                  Ассортимент
                </button>
                <button
                  aria-pressed={mode === 'demo'}
                  onClick={() => setMode('demo')}
                >
                  Демо
                </button>
              </div>
            )}
          </section>
        )}
        {view === 'Управление' && (
          <AdminPanel session={session} onClose={() => navigate('Каталог')} />
        )}
      </main>
      {view !== 'Управление' && (
        <nav className="bottom-nav" aria-label="Основная навигация">
          {(['Каталог', 'Избранное', 'Корзина', 'Магазин'] as const).map(
            (v) => (
              <button
                key={v}
                aria-current={view === v ? 'page' : undefined}
                aria-label={
                  v === 'Корзина' && count > 0
                    ? `Корзина, товаров: ${count}`
                    : undefined
                }
                className={view === v ? 'active' : ''}
                onClick={() => navigate(v)}
              >
                {v}
                {v === 'Корзина' && count > 0 && (
                  <b key={count} aria-hidden="true">
                    {count > 99 ? '99+' : count}
                  </b>
                )}
              </button>
            ),
          )}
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
          <ProductDetail
            key={active.id}
            product={active}
            size={size}
            favorite={favorites.includes(active.id)}
            checking={checking}
            canContact={managerConfigured}
            onSize={(value) => {
              setSize(value);
              haptic();
            }}
            onFavorite={() => favorite(active.id)}
            onAdd={add}
            onAsk={askDetails}
            onClose={() => setActive(null)}
            onToast={setToast}
          />
        )}
      </dialog>
      <AddressSheet
        open={addressOpen}
        store={store}
        onClose={() => setAddressOpen(false)}
        onToast={setToast}
        onContact={
          managerConfigured
            ? () => {
                const url = `https://t.me/${settings.manager.replace(/^@/, '')}`;
                if (telegram()?.openTelegramLink)
                  telegram()?.openTelegramLink(url);
                else window.location.assign(url);
              }
            : undefined
        }
      />
      {family && (
        <CategorySheet
          group={family}
          current={effectiveCategory}
          options={[
            family,
            ...[...(typesByGroup.get(family) ?? [])].sort((a, b) =>
              a.localeCompare(b, 'ru'),
            ),
          ]
            .map((label) => ({
              label,
              count: familyCounts.get(label) ?? 0,
            }))
            .filter((o) => o.count > 0 || o.label === family)}
          onChange={(name) => {
            setCategory(name);
            setFamily('');
          }}
          onDismiss={() => setFamily('')}
        />
      )}
      <FilterDialog
        open={filters}
        focusSizes={sizeSetup}
        value={appliedFilters}
        productsForCategory={productsForCategory}
        category={effectiveCategory}
        categories={sections}
        mySizes={mySizes}
        onClose={() => setFilters(false)}
        onApply={(value, nextCategory, sizes) => {
          updateMySizes(sizes);
          setCategory(nextCategory);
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
