import { useEffect, useRef, useState } from 'react';
import { DEFAULT_STORE, type StoreSettings } from '../../shared/store';
import { telegram } from '../platform';

const providers = {
  yandex: 'Яндекс Карты',
  gis: '2ГИС',
  apple: 'Apple Maps',
  google: 'Google Maps',
} as const;

// 51.667870,39.206503 is the building pinpoint from Yandex Maps for
// Проспект Революции, 38. Never reuse it for an edited address.
const defaultPoint = '51.667870,39.206503';

function providerOverride(value: string | undefined, allowed: string[]) {
  try {
    const url = new URL(value ?? '');
    if (
      url.protocol === 'https:' &&
      allowed.includes(url.hostname) &&
      !url.username &&
      !url.password
    )
      return url.href;
  } catch {
    // Invalid settings fall back to the provider's own URL.
  }
}

export function mapRoutes(store: StoreSettings) {
  const city = store.city?.trim() || DEFAULT_STORE.city;
  const street = store.address?.trim() || DEFAULT_STORE.address;
  const defaultAddress =
    city === DEFAULT_STORE.city && street === DEFAULT_STORE.address;
  const address = [city, street].filter(Boolean).join(', ');
  const destination = defaultAddress ? defaultPoint : address;
  const encoded = encodeURIComponent(destination);
  const yandexCandidate = providerOverride(store.yandexUrl, [
    'yandex.ru',
    'www.yandex.ru',
    'yandex.com',
    'www.yandex.com',
  ]);
  const configuredYandex =
    yandexCandidate &&
    !new URL(yandexCandidate).pathname.includes('/39189995108')
      ? yandexCandidate
      : undefined;
  const configuredGis = providerOverride(store.gisUrl, [
    '2gis.ru',
    'www.2gis.ru',
    'go.2gis.com',
  ]);
  return {
    yandex:
      configuredYandex ??
      (defaultAddress
        ? `https://yandex.ru/maps/?mode=routes&rtext=~${encoded}`
        : `https://yandex.ru/maps/?text=${encoded}`),
    gis:
      configuredGis ??
      (defaultAddress
        ? 'https://2gis.ru/directions/points/%7C39.206503,51.667870'
        : `https://2gis.ru/search/${encoded}`),
    apple: `https://maps.apple.com/directions?destination=${encoded}`,
    google: `https://www.google.com/maps/dir/?api=1&destination=${encoded}`,
  };
}

export const addressPopoverId = 'store-address-popover';

export function AddressPopover({
  store,
  onClose,
  focusRoutes,
}: {
  store: StoreSettings;
  onClose: (restoreFocus: boolean) => void;
  focusRoutes: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const routeButton = useRef<HTMLButtonElement>(null);
  const [maps, setMaps] = useState(false);
  useEffect(() => {
    if (focusRoutes) routeButton.current?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      if (
        !(e.target instanceof Element) ||
        panel.current?.contains(e.target) ||
        e.target.closest(`[aria-controls="${addressPopoverId}"]`)
      )
        return;
      onClose(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      onClose(true);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [focusRoutes, onClose]);
  const routes = maps ? mapRoutes(store) : null;
  return (
    <div
      id={addressPopoverId}
      className="address-popover"
      role="region"
      aria-label="Адрес магазина"
      ref={panel}
    >
      <p className="address-type">
        {store.address?.trim() || DEFAULT_STORE.address}
      </p>
      <button
        className="address-route"
        ref={routeButton}
        aria-expanded={maps}
        aria-controls="store-route-providers"
        onClick={() => setMaps(!maps)}
      >
        Построить маршрут <span aria-hidden="true">→</span>
      </button>
      <ul
        className="address-providers"
        id="store-route-providers"
        hidden={!maps}
      >
        {routes &&
          Object.entries(providers).map(([key, label]) => (
            <li key={key}>
              <a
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
                  } catch {
                    // Unsupported Telegram versions retain the ordinary anchor.
                  }
                }}
              >
                {label}
              </a>
            </li>
          ))}
      </ul>
    </div>
  );
}
