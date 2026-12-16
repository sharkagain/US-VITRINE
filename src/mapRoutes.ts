import { DEFAULT_STORE, type StoreSettings } from '../shared/store';

export const mapProviders = {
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
