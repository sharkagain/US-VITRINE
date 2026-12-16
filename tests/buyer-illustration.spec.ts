import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
const enabled = process.env.VITE_ASTRA_BUYER_ILLUSTRATIONS === '1';
const frames = Array.from(
  { length: 24 },
  (_, i) =>
    '/api/illustrations/343fdb00-5b63-446a-84b4-1234567890ab/' + i + '.webp',
);
const modelFrames = Array.from(
  { length: 12 },
  (_, i) => '/uploads/model-' + i + '-f360.webp',
);
const pack = { kind: 'illustration', approved: true, frames };
async function openCard(
  page: Page,
  illustration360: unknown,
  spin360?: unknown,
  fail = false,
) {
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.abort(),
  );
  await page.route('**/api/catalog?*', async (r) => {
    const response = await r.fetch();
    const json = await response.json();
    const item = json.products.find((p: { id: string }) => p.id === 'nk-01');
    Object.assign(item, {
      illustration360,
      spin360,
      isDemo: false,
      name: spin360 ? 'Court Low' : 'Stone Island Tiger Camo',
      images: ['/images/shoe-white1.png', '/images/shoe-3.jpg'],
    });
    await r.fulfill({ response, json });
  });
  await page.route('**/api/illustrations/**', (r) => {
    const i = Number(r.request().url().split('/').pop()?.split('.')[0]);
    if (fail && i === 1) return r.fulfill({ status: 404 });
    const dir = process.env.ASTRA_BUYER_PACK_DIR;
    return r.fulfill({
      path: dir
        ? join(dir, String(i).padStart(2, '0') + '.webp')
        : 'public/images/coat.jpg',
    });
  });
  await page.route('**/uploads/model-*.webp', (r) =>
    r.fulfill({ path: 'public/images/shoe-3.jpg' }),
  );
  await page.goto('/');
  await page
    .getByRole('button', {
      name: spin360 ? 'Открыть Court Low' : 'Открыть Stone Island Tiger Camo',
      exact: true,
    })
    .click();
  return page.locator('.gallery');
}
test('Покупатель: серия поставщика идёт после оригинала и важнее расчётной', async ({
  page,
}) => {
  const g = await openCard(page, pack, {
    kind: 'frames',
    frames: modelFrames,
    modelPhoto: true,
  });
  await expect(g.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
  await g.getByRole('button', { name: 'Фото модели' }).click();
  await expect(g.locator('img')).toHaveAttribute('src', modelFrames[0]);
  await expect(g.locator(':scope > .gallery-spin-caption')).toHaveText(
    'Фото модели',
  );
  await g.locator('.gallery-image-button').click();
  await expect(g.locator('.gallery-zoom .gallery-spin-caption')).toHaveText(
    'Фото модели',
  );
  await expect(g.getByText('3D-визуализация')).toHaveCount(0);
});
test('Покупатель: неподтверждённый или отключённый пакет не попадает в карточку', async ({
  page,
}) => {
  const g = await openCard(page, enabled ? { ...pack, approved: false } : pack);
  await expect(g.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
  await expect(page.getByRole('slider')).toHaveCount(0);
});
test('Покупатель: 24 кадра, жест через ноль и подпись при увеличении', async ({
  page,
}, info) => {
  test.skip(!enabled);
  const g = await openCard(page, pack);
  const img = g.locator('.gallery-image-button img');
  await expect(img).toHaveAttribute('src', frames[0]);
  const slider = page.getByRole('slider', { name: 'Обзор 360°' });
  await slider.press('End');
  await expect(img).toHaveAttribute('src', frames[23]);
  const b = (await img.boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * (0.5 + 1 / 24), b.y + b.height * 0.5, {
    steps: 4,
  });
  await page.mouse.up();
  await expect(img).toHaveAttribute('src', frames[0]);
  await expect(g.locator('.gallery-zoom')).not.toBeVisible();
  for (let i = 1; i < 24; i++) {
    await slider.press('ArrowRight');
    await expect(img).toHaveAttribute('src', frames[i]);
    await img.evaluate((n) => (n as HTMLImageElement).decode());
    if (i === 3 && process.env.ASTRA_BUYER_PACK_DIR)
      await page.screenshot({ path: info.outputPath('buyer-tiger-45.png') });
  }
  await expect(g.locator(':scope > .gallery-spin-caption')).toContainText(
    '3D-визуализация',
  );
  await g.locator('.gallery-image-button').click();
  const zoom = g.locator('.gallery-zoom');
  await zoom.getByRole('button', { name: 'Увеличить', exact: true }).click();
  await expect(zoom.locator('.gallery-spin-caption')).toContainText(
    '3D-визуализация',
  );
  await zoom.getByRole('button', { name: 'Закрыть увеличенное фото' }).click();
  await g.getByRole('button', { name: 'Фото 1', exact: true }).click();
  await expect(img).toHaveAttribute('src', '/images/shoe-white1.png');
  await expect(g.locator('.gallery-spin-caption')).toHaveCount(0);
});
test('Покупатель: если кадр отсутствует, видит оригинал', async ({ page }) => {
  test.skip(!enabled);
  const g = await openCard(page, pack, undefined, true);
  await page.getByRole('slider', { name: 'Обзор 360°' }).press('ArrowRight');
  await expect(g.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
  await expect(g.locator('.gallery-spin-caption')).toHaveCount(0);
});
test('Покупатель: два пакета нельзя смешать', async ({ page }) => {
  test.skip(!enabled);
  const mixed = frames.slice();
  mixed[11] = mixed[11].replace('343fdb00', '1234abcd');
  const g = await openCard(page, { ...pack, frames: mixed });
  await expect(g.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
  await expect(page.getByRole('slider')).toHaveCount(0);
});
