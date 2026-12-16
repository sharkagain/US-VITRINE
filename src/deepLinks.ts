export type Destination = {
  kind: 'product' | 'order' | 'collection';
  id: string;
};
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function readDestination(
  search: string,
  initData?: string,
  pathname = '/',
): Destination | null {
  const params = new URLSearchParams(search);
  const payload =
    new URLSearchParams(initData).get('start_param') ||
    params.get('tgWebAppStartParam');
  if (payload?.startsWith('c_') && UUID.test(payload.slice(2)))
    return { kind: 'collection', id: payload.slice(2) };
  if (payload && /^[po]_[A-Za-z0-9_-]{1,200}$/.test(payload)) {
    try {
      const encoded = payload
        .slice(2)
        .replaceAll('-', '+')
        .replaceAll('_', '/');
      const id = new TextDecoder('utf-8', { fatal: true }).decode(
        Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
      );
      return { kind: payload[0] === 'p' ? 'product' : 'order', id };
    } catch {
      /* Invalid navigation data never becomes authorization. */
    }
  }
  const collection = pathname.match(/^\/c\/([a-f0-9-]+)\/?$/i)?.[1];
  if (collection && UUID.test(collection))
    return { kind: 'collection', id: collection };
  const order = params.get('order');
  if (order) return { kind: 'order', id: order };
  const product = params.get('product');
  return product ? { kind: 'product', id: product } : null;
}

export function publicProductUrl(id: string, demo = false) {
  const url = new URL('/', window.location.origin);
  url.searchParams.set('product', id);
  if (demo) url.searchParams.set('mode', 'demo');
  return url.href;
}
