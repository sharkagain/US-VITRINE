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
  demoProducts,
  money,
  total,
  managerUrl,
  orderText,
  type Product,
  type CartItem,
} from './catalog';
import {
  telegram,
  haptic,
  manager,
  managerConfigured,
  useTelegram,
} from './platform';
import { readSaved, validCart, validFavorites, save } from './storage';
import { ProductImage } from './components/ProductImage';
import { ProductGallery } from './components/ProductGallery';
import {
  FilterDialog,
  defaultFilters,
  type Filters,
} from './components/FilterDialog';
import { useCatalog } from './hooks/useCatalog';
import './style.css';
type View = 'Каталог' | 'Избранное' | 'Корзина' | 'Профиль';
function App() {
  const [view, setView] = useState<View>('Каталог'),
    [query, setQuery] = useState(''),
    [category, setCategory] = useState('Всё'),
    [filters, setFilters] = useState(false),
    [sort, setSort] = useState('edit'),
    [active, setActive] = useState<Product | null>(null),
    [size, setSize] = useState(''),
    [toast, setToast] = useState('');
  const { products, status, retry } = useCatalog();
  const app = useTelegram();
  const [appliedFilters, setAppliedFilters] = useState<Filters>(defaultFilters);
  const { brand, size: sizeFilter, price } = appliedFilters;
  const [favorites, setFavorites] = useState(() =>
      readSaved('vitrina:favorites:v1', [], validFavorites),
    ),
    [cart, setCart] = useState<CartItem[]>(() =>
      readSaved('vitrina:cart:v1', [], validCart),
    );
  const dialog = useRef<HTMLDialogElement>(null);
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
    if (!active && !filters) return;
    const back = () => {
      setActive(null);
      setFilters(false);
    };
    const b = app?.BackButton;
    b?.show();
    b?.onClick(back);
    return () => {
      b?.offClick(back);
      b?.hide();
    };
  }, [active, filters, app]);
  const navigate = (v: View) => {
    haptic();
    if (v !== view) {
      reset();
    }
    setView(v);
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
    setSize('');
  };
  const add = () => {
    if (!active || !size) return;
    haptic();
    setCart((c) => {
      const exists = c.find((i) => i.id === active.id && i.size === size);
      return exists
        ? c.map((i) =>
            i === exists ? { ...i, quantity: Math.min(99, i.quantity + 1) } : i,
          )
        : [...c, { id: active.id, size, quantity: 1 }];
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
        (category === 'Всё' ||
          (category === 'SALE' && !!p.oldPrice) ||
          p.category === category) &&
        `${p.brand} ${p.name}`
          .toLowerCase()
          .includes(query.trim().toLowerCase()) &&
        (!brand || p.brand === brand) &&
        (!sizeFilter || p.sizes.includes(sizeFilter)) &&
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
      Number(!!brand) + Number(!!sizeFilter) + Number(price < 30000);
  const copyOrder = async () => {
    try {
      await navigator.clipboard.writeText(orderText(cart));
      haptic();
      setToast('Текст заказа скопирован');
    } catch {
      setToast('Копирование недоступно. Выделите текст заказа ниже.');
    }
  };
  return (
    <>
      <div className="announcement">
        ОТБОРНЫЕ БРЕНДЫ. ЛИЧНЫЙ ПОДХОД. <span>ДЕМОНСТРАЦИОННЫЙ КАТАЛОГ</span>
      </div>
      <header>
        <button className="wordmark" onClick={() => navigate('Каталог')}>
          VITRINA<span>US</span>
          <i>®</i>
        </button>
        <span className="header-caption">ОДЕЖДА / ОБУВЬ / КУЛЬТУРА</span>
        <div className="header-actions">
          <button aria-label="Избранное" onClick={() => navigate('Избранное')}>
            <Heart size={20} />
          </button>
          <button aria-label="Корзина" onClick={() => navigate('Корзина')}>
            <ShoppingBag size={20} />
            <span className="counter">{count}</span>
          </button>
        </div>
      </header>
      <main>
        {view === 'Каталог' && (
          <section className="hero">
            <div className="hero-copy">
              <span className="eyebrow">НЕ ПРОСТО ВЕЩИ. ВАШ ХАРАКТЕР.</span>
              <h1>
                Вне времени.
                <br />В вашем стиле.
              </h1>
              <p>
                Знаковые силуэты и будущая классика.
                <br />
                Отобрано со смыслом — для тех, кто выбирает себя.
              </p>
              <button
                className="primary"
                onClick={() =>
                  document
                    .getElementById('collection')
                    ?.scrollIntoView({ behavior: 'smooth' })
                }
              >
                Смотреть коллекцию <ArrowUpRight size={19} />
              </button>
              <div className="hero-bottom">
                <span>VITRINA US — ОСОЗНАННЫЙ ВЫБОР</span>
                <span>ДЕМО / 01</span>
              </div>
            </div>
            <div className="hero-photo">
              <ProductImage
                src="/images/shoe-2.jpg"
                alt="Городская мода — вдохновение коллекции"
              />
              <span className="photo-label">СВОБОДА БЫТЬ СОБОЙ.</span>
              <span className="vertical-label">ИКОНЫ ПОВСЕДНЕВНОСТИ</span>
            </div>
          </section>
        )}
        {(view === 'Каталог' || view === 'Избранное') && (
          <section id="collection" className="collection">
            <div className="section-heading">
              <div>
                <span className="eyebrow">
                  {view === 'Каталог'
                    ? 'ВАШ СЛЕДУЮЩИЙ ВЫБОР'
                    : 'ЛИЧНАЯ КОЛЛЕКЦИЯ'}
                </span>
                <h2>
                  {view === 'Каталог' ? 'Каталог' : 'Избранное'}
                  <sup>
                    {view === 'Каталог' ? products.length : favorites.length}
                  </sup>
                </h2>
              </div>
              <span className="demo-note">
                <span /> Демо-товары · фото иллюстративные
              </span>
            </div>
            <div className="category-row">
              {['Всё', 'Обувь', 'Одежда', 'Аксессуары', 'SALE'].map((c) => (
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
            <div className="toolbar">
              <label className="search">
                <Search size={18} />
                <input
                  aria-label="Поиск товаров"
                  placeholder="Поиск по названию или бренду"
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
                className="filter-button"
                onClick={() => setFilters(true)}
              >
                <SlidersHorizontal size={17} />
                Фильтры{filterCount > 0 && ` (${filterCount})`}
              </button>
              <select
                aria-label="Сортировка"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                <option value="edit">Выбор редакции</option>
                <option value="asc">Сначала дешевле</option>
                <option value="desc">Сначала дороже</option>
              </select>
            </div>
            <div className="results-line">
              <span>{filtered.length} товаров</span>
              {(filterCount > 0 || query || category !== 'Всё') && (
                <button onClick={reset}>
                  Сбросить всё <X size={12} />
                </button>
              )}
            </div>
            <div className="product-grid">
              {filtered.map((p, index) => (
                <article
                  key={p.id}
                  className="product-card"
                  style={{ animationDelay: `${index * 40}ms` }}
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
                      {p.oldPrice ? 'SALE' : 'ДЕМО'}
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
                    <button className="quick-view" onClick={() => open(p)}>
                      Выбрать размер <Plus size={16} />
                    </button>
                  </div>
                  <button className="product-info" onClick={() => open(p)}>
                    <span className="brand">{p.brand}</span>
                    <h3>{p.name}</h3>
                    <div className="prices">
                      <strong>{money(p.price)}</strong>
                      {p.oldPrice && <del>{money(p.oldPrice)}</del>}
                    </div>
                    <span className="sizes">{p.sizes.join(' / ')}</span>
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
                    : 'Ничего не найдено'}
                </h3>
                <p>Попробуйте другие параметры или загляните в каталог.</p>
                <button
                  className="primary"
                  onClick={() => {
                    reset();
                    navigate('Каталог');
                  }}
                >
                  Перейти в каталог <ArrowRight size={18} />
                </button>
              </div>
            )}
          </section>
        )}
        {view === 'Корзина' && (
          <section className="collection">
            <span className="eyebrow">ВАШ ВЫБОР</span>
            <h2>
              Корзина <sup>{count}</sup>
            </h2>
            {cart.length ? (
              <div className="cart-layout">
                <div>
                  {cart.map((i) => {
                    const p = demoProducts.find((p) => p.id === i.id)!;
                    return (
                      <article className="cart-item" key={i.id + i.size}>
                        <button onClick={() => open(p)}>
                          <ProductImage src={p.images[0]} alt={p.name} />
                        </button>
                        <div>
                          <span className="brand">{p.brand}</span>
                          <h3>{p.name}</h3>
                          <p>Размер: {i.size} · Демо-товар</p>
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
                              disabled={i.quantity === 99}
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
                  <span className="eyebrow">ДЕТАЛИ ЗАКАЗА</span>
                  <div>
                    <span>Товары ({count})</span>
                    <span>{money(total(cart))}</span>
                  </div>
                  <div className="summary-total">
                    <strong>Итого</strong>
                    <strong>{money(total(cart))}</strong>
                  </div>
                  <p>
                    Оплата и доставка согласовываются лично с менеджером.
                    Наличие требует подтверждения.
                  </p>
                  {managerConfigured ? (
                    <a
                      className="primary"
                      href={managerUrl(manager, cart)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        haptic();
                        if (telegram()?.initData) {
                          try {
                            telegram()?.openTelegramLink(
                              managerUrl(manager, cart),
                            );
                            e.preventDefault();
                          } catch {
                            setToast('Открываем диалог через браузер');
                          }
                        }
                      }}
                    >
                      Оформить заказ с менеджером <ArrowUpRight size={18} />
                    </a>
                  ) : (
                    <button className="primary" disabled>
                      Оформить заказ с менеджером <ArrowUpRight size={18} />
                    </button>
                  )}
                  <button className="copy-order" onClick={copyOrder}>
                    Скопировать текст заказа
                  </button>
                  <details className="order-preview">
                    <summary>Посмотреть текст заказа</summary>
                    <textarea
                      aria-label="Текст заказа"
                      readOnly
                      value={orderText(cart)}
                    />
                  </details>
                  {!managerConfigured && (
                    <p role="status">
                      Демо-режим: менеджер ещё не подключён. Корзина сохранена
                      на устройстве.
                    </p>
                  )}
                </aside>
              </div>
            ) : (
              <div className="empty">
                <ShoppingBag size={36} />
                <h3>Здесь начинается ваш новый образ</h3>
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
            <span className="eyebrow">ЛИЧНОЕ ПРОСТРАНСТВО</span>
            <h2>Ваш профиль</h2>
            <div className="profile-intro">
              <User size={36} />
              <h3>Добро пожаловать в VITRINA US</h3>
              <p>
                Собирайте свой гардероб. Избранное и корзина сохраняются в этом
                браузере.
              </p>
              <span className="badge">Гостевой режим</span>
            </div>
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
            <details>
              <summary>О демонстрационном каталоге</summary>
              <p>
                Все товары, цены, фотографии и размеры приведены для
                демонстрации интерфейса и не являются предложением о продаже.
                Авторизация Telegram и история заказов появятся после
                подключения сервера.
              </p>
            </details>
          </section>
        )}
        <section className="manifesto">
          <span className="eyebrow">МЕНЬШЕ СЛУЧАЙНОГО. БОЛЬШЕ ВАШЕГО.</span>
          <p>
            Хорошие вещи говорят
            <br />
            сами за себя.
          </p>
          <span>
            Мы просто помогаем их найти. <ArrowUpRight size={18} />
          </span>
        </section>
        <footer>
          <span className="footer-logo">VITRINA US®</span>
          <span>Демонстрационная версия · 2026</span>
          <span>Отбор со смыслом.</span>
        </footer>
      </main>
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
              {v === 'Корзина' && count > 0 && <b>{count}</b>}
            </span>
            {v}
          </button>
        ))}
      </nav>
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
              <span className="eyebrow">
                ДЕМОНСТРАЦИОННЫЙ ТОВАР · {active.id}
              </span>
              <span className="brand">{active.brand}</span>
              <h2 id="product-title">{active.name}</h2>
              <div className="prices">
                <strong>{money(active.price)}</strong>
                {active.oldPrice && <del>{money(active.oldPrice)}</del>}
              </div>
              <p className="condition">
                <Check size={15} />
                {active.condition}
              </p>
              <p>{active.description}</p>
              <label>Выберите размер</label>
              <div className="size-options">
                {active.sizes.map((s) => (
                  <button
                    key={s}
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
              <button className="primary" disabled={!size} onClick={add}>
                {size ? 'Добавить в корзину' : 'Выберите размер'}
                <ShoppingBag size={18} />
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
