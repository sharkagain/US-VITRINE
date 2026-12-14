export function readDestination(search: string, initData?: string) {
  const params = new URLSearchParams(search);
  const payload =
    new URLSearchParams(initData).get('start_param') ||
    params.get('tgWebAppStartParam');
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
  const order = params.get('order');
  if (order) return { kind: 'order', id: order };
  const product = params.get('product');
  return product ? { kind: 'product', id: product } : null;
}
