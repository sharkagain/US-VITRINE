import { ArrowUpRight } from 'lucide-react';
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
      <h2>Не нашли то, что искали❓</h2>
      <p>Поможем оформить любой товар под заказ</p>
      <button type="button" disabled={disabled} onClick={onContact}>
        связаться с менеджером ➡️
      </button>
    </aside>
  );
}

export function StorefrontShop({
  store,
  onAddress,
  disabled,
  onContact,
}: {
  store: StoreSettings;
  onAddress: () => void;
  disabled: boolean;
  onContact: () => void;
}) {
  const address = [store.city, store.address].filter(Boolean).join(', ');
  const info = [
    ['Часы работы', store.hours],
    ['О магазине', store.about],
    ['Доставка', store.delivery],
    ['Оплата', store.payment],
  ] as const;
  const social = [
    ['Telegram', store.telegramUrl],
    ['ВК', store.vkUrl],
  ] as const;
  return (
    <>
      {address && (
        <h1 className="shop-address">
          <button type="button" onClick={onAddress}>
            {address}
            <ArrowUpRight size={17} aria-hidden="true" />
          </button>
        </h1>
      )}
      <div className="shop-info-grid">
        {info.map(([label, value]) => (
          <section key={label} className="shop-info-tile">
            <h2>{label}</h2>
            {value && <p>{value}</p>}
          </section>
        ))}
      </div>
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
                  {label}
                  <ArrowUpRight size={15} aria-hidden="true" />
                </a>
              ),
          )}
        </div>
      )}
      <SpecialOrderCTA disabled={disabled} onContact={onContact} />
    </>
  );
}
