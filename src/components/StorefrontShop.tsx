import { useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Clock3,
  CreditCard,
  MapPin,
  Navigation,
  Truck,
} from 'lucide-react';
import { mapRoutes, mapProviders } from '../mapRoutes';
import { haptic, telegram } from '../platform';
import type { StoreSettings } from '../../shared/store';
import './storefront-shop.css';

export function SpecialOrderCTA({
  disabled,
  onContact,
}: {
  disabled: boolean;
  onContact: () => void;
}) {
  return (
    <aside className="special-order-cta" aria-label="Товар под заказ">
      <h2>Не нашли то, что искали?</h2>
      <p>Поможем оформить любой товар под заказ</p>
      <button type="button" disabled={disabled} onClick={onContact}>
        <span>Связаться с менеджером</span>
        <ArrowRight
          className="manager-cta-arrow"
          size={17}
          aria-hidden="true"
        />
      </button>
    </aside>
  );
}

export function StorefrontShop({
  store,
  disabled,
  onContact,
}: {
  store: StoreSettings;
  onAddress?: () => void;
  disabled: boolean;
  onContact: () => void;
}) {
  const [mapsOpen, setMapsOpen] = useState(false);
  const routes = mapsOpen ? mapRoutes(store) : null;
  const address = [store.city, store.address].filter(Boolean).join(', ');
  const compact = (value?: string) =>
    (value ?? '').replace(/^[✅🚛💳🕖]+\s*/u, '').trim();
  const rawHours = compact(store.hours);
  const hoursRange = rawHours.match(
    /\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2}/,
  )?.[0];
  const daily = /ежедневно|24\s*\/\s*7/i.test(rawHours) && hoursRange;
  const about =
    !compact(store.about) || /^только оригинальные/i.test(compact(store.about))
      ? 'Исключительно оригинальные позиции'
      : compact(store.about);
  const payment =
    !compact(store.payment) || /перевод/i.test(compact(store.payment))
      ? 'Наличные, карта'
      : compact(store.payment);
  const delivery = /доставка осуществляется удобным/i.test(
    compact(store.delivery),
  )
    ? 'Способ согласуем с вами'
    : compact(store.delivery);
  const social = [
    ['Telegram', store.telegramUrl],
    ['ВКонтакте', store.vkUrl],
  ] as const;
  return (
    <div className="shop-ink">
      {address && (
        <section className="shop-visit" aria-label="Адрес и часы работы">
          <div className="shop-visit-row shop-location">
            <MapPin aria-hidden="true" size={21} />
            <h1 aria-label={address}>
              {store.address || store.city}
              {store.address && store.city && <small>{store.city}</small>}
            </h1>
          </div>
          {rawHours && (
            <div className="shop-visit-row shop-hours">
              <Clock3 aria-hidden="true" size={20} />
              <span>{daily ? 'Ежедневно' : 'Часы работы'}</span>
              <strong>
                {daily ? hoursRange.replace(/\s*[-–—]\s*/, '–') : rawHours}
              </strong>
            </div>
          )}
          <button
            type="button"
            className="shop-visit-row shop-route"
            aria-expanded={mapsOpen}
            aria-controls="shop-map-providers"
            onClick={() => {
              haptic();
              setMapsOpen((open) => !open);
            }}
          >
            <Navigation aria-hidden="true" size={20} />
            <span>Построить маршрут</span>
            <ChevronRight
              className="shop-route-chevron"
              aria-hidden="true"
              size={17}
            />
          </button>
          <div
            id="shop-map-providers"
            className="shop-map-providers"
            hidden={!mapsOpen}
          >
            {routes &&
              Object.entries(mapProviders).map(([key, label]) => (
                <a
                  key={key}
                  href={routes[key as keyof typeof routes]}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => {
                    if (
                      event.button !== 0 ||
                      event.metaKey ||
                      event.ctrlKey ||
                      event.altKey ||
                      event.shiftKey
                    )
                      return;
                    const app = telegram();
                    if (!app?.openLink || !app.initData) return;
                    try {
                      app.openLink(event.currentTarget.href);
                      event.preventDefault();
                    } catch {}
                  }}
                >
                  {label}
                  <ArrowUpRight aria-hidden="true" size={15} />
                </a>
              ))}
          </div>
        </section>
      )}
      <section className="shop-ink-about">
        <h2>О магазине</h2>
        <p>{about}</p>
        <span className="shop-ink-sign" aria-hidden="true">
          <span className="shop-ink-sign-text">US?</span>
        </span>
      </section>
      <section className="shop-ink-services" aria-label="Доставка и оплата">
        <div>
          <Truck aria-hidden="true" size={20} />
          <div>
            <h2>Доставка</h2>
            {delivery && <p>{delivery}</p>}
          </div>
        </div>
        <div>
          <CreditCard aria-hidden="true" size={20} />
          <div>
            <h2>Оплата</h2>
            <p>{payment}</p>
          </div>
        </div>
      </section>
      {social.some(([, url]) => Boolean(url)) && (
        <div className="shop-socials" role="group" aria-label="Социальные сети">
          {social.map(
            ([label, url]) =>
              url && (
                <a
                  key={label}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <svg
                    width="21"
                    height="21"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    {label === 'Telegram' ? (
                      <path d="M21.9 3.6c.6-.2 1.1.2.9 1.2L19.6 20c-.2 1.1-.9 1.3-1.6.8l-5.3-3.9-2.5 2.4c-.3.3-.5.5-1 .5l.4-5.5 10-9c.4-.4-.1-.6-.6-.3L6.6 12.8 1.3 11.1c-1.1-.3-1.1-1 .2-1.5z" />
                    ) : (
                      <path d="M1 5h4.2c.4 4.2 2.3 7 4.6 7.7V5H14v4.4c2.3-.2 4.3-2.4 5-4.4h4.1c-.6 2.9-2.8 5.3-5 6.4 2.4.9 5 3.4 5.9 7.6h-4.6c-1-2.6-2.9-4.8-5.4-5v5h-1C5.7 19 1.5 14.3 1 5Z" />
                    )}
                  </svg>
                  {label}
                  <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              ),
          )}
        </div>
      )}
      <SpecialOrderCTA disabled={disabled} onContact={onContact} />
    </div>
  );
}
