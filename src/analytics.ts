import {
  analyticsSource,
  type AnalyticsSource,
  type BuyerEventKind,
} from '../shared/analytics';
import { api } from './api';

export function buyerAnalyticsSource(startParam?: string): AnalyticsSource {
  const params = new URLSearchParams(location.search);
  const marker = params.get('src') ?? startParam;
  const source = analyticsSource(marker);
  if (source !== 'direct' || marker === 'direct') return source;
  if (
    startParam ||
    params.has('tgWebAppStartParam') ||
    window.Telegram?.WebApp?.initData ||
    new URLSearchParams(location.hash.slice(1)).has('tgWebAppData')
  )
    return 'telegram';
  try {
    const referrer = new URL(document.referrer).hostname;
    if (/^(?:.*\.)?vk\.(?:ru|com)$/.test(referrer)) return 'vk';
    if (referrer === 't.me' || referrer === 'telegram.org') return 'telegram';
    if (
      /^(?:.*\.)?2gis\.ru$/.test(referrer) ||
      (/^(?:.*\.)?yandex\.(?:ru|com)$/.test(referrer) &&
        new URL(document.referrer).pathname.startsWith('/maps'))
    )
      return 'maps';
  } catch {
    // No HTTP referrer on direct visits and privacy-restricted browsers.
  }
  return 'direct';
}

const seen = new Map<string, number>();
export function trackAnalytics(
  event: { kind: BuyerEventKind; productId?: string; size?: string },
  context: {
    mode: string;
    preview?: boolean;
    verifiedAccount?: number;
    startParam?: string | null;
  },
) {
  if (
    context.mode !== 'commercial' ||
    context.preview ||
    !globalThis.crypto?.randomUUID
  )
    return;
  if (event.kind === 'catalog_view' || event.kind === 'product_view') {
    if (!context.verifiedAccount) return;
    const key = JSON.stringify([
      context.verifiedAccount,
      event.kind,
      event.productId,
    ]);
    const now = Date.now();
    if ((seen.get(key) ?? 0) > now - 30_000) return;
    for (const [k, t] of seen) if (t <= now - 30_000) seen.delete(k);
    if (seen.size >= 1000) seen.clear();
    seen.set(key, now);
  }
  void api('/api/analytics/events', {
    method: 'POST',
    keepalive: true,
    body: JSON.stringify({
      ...event,
      mode: 'commercial',
      source: buyerAnalyticsSource(context.startParam ?? undefined),
      eventId: crypto.randomUUID(),
    }),
  }).catch(() => undefined);
}
