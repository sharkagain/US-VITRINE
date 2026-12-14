import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import sharp from 'sharp';
const base = 'http://127.0.0.1:3000';
const json = async (url, options = {}) => {
  const r = await fetch(base + url, options);
  const value = await r.json();
  assert.ok(r.ok, JSON.stringify(value));
  return value;
};
assert.equal((await json('/api/health')).ok, true);
if (process.argv[2] === 'verify') {
  const catalog = await json('/api/catalog');
  const product = catalog.products.find((p) => p.sku === 'CONTAINER-SMOKE');
  assert.ok(product);
  assert.equal(product.stock.M, 2);
  const media = await fetch(base + product.images[0]);
  assert.equal(media.status, 200);
  assert.equal(
    (await sharp(Buffer.from(await media.arrayBuffer())).metadata()).format,
    'webp',
  );
  console.log('Container restart: product, stock and uploaded photo persisted');
  process.exit(0);
}
const params = new URLSearchParams({
  auth_date: String(Math.floor(Date.now() / 1000)),
  user: JSON.stringify({ id: 1001, first_name: 'Container smoke test' }),
});
const check = [...params.entries()]
  .sort(([a], [b]) => (a < b ? -1 : 1))
  .map(([k, v]) => `${k}=${v}`)
  .join('\n');
params.set(
  'hash',
  createHmac(
    'sha256',
    createHmac('sha256', 'WebAppData')
      .update(process.env.TELEGRAM_BOT_TOKEN)
      .digest(),
  )
    .update(check)
    .digest('hex'),
);
const auth = await json('/api/auth/telegram', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ initData: params.toString() }),
});
const headers = {
  Authorization: `Bearer ${auth.sessionToken}`,
  'X-CSRF-Token': auth.csrfToken,
};
const form = new FormData();
form.append(
  'image',
  new Blob(
    [
      await sharp({
        create: { width: 64, height: 64, channels: 3, background: 'white' },
      })
        .png()
        .toBuffer(),
    ],
    { type: 'image/png' },
  ),
  'smoke.png',
);
const image = await json('/api/admin/images', {
  method: 'POST',
  headers,
  body: form,
});
const product = await json('/api/admin/products', {
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    sku: 'CONTAINER-SMOKE',
    name: 'Container smoke fixture',
    brand: 'Test fixture',
    category: 'Одежда',
    description: 'Temporary isolated test',
    price: 1000,
    condition: 'Test',
    images: [image.url],
    stock: { M: 2 },
    published: true,
    isDemo: false,
  }),
});
const quote = await json('/api/cart/quote', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    items: [{ id: product.id, size: 'M', quantity: 1, expectedPrice: 1000 }],
  }),
});
assert.equal(quote.ok, true);
assert.equal(quote.total, 1000);
assert.equal((await fetch(base + '/api/admin/products')).status, 401);
console.log(
  'Production container: health, auth, upload, create and quote passed',
);
