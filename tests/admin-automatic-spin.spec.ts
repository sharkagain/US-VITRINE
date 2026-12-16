import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { testInitData } from './telegram-fixture';

test.skip(
  process.env.VITE_ASTRA_ILLUSTRATION_PILOT !== '1',
  'Run with VITE_ASTRA_ILLUSTRATION_PILOT=1',
);

const fixtureDir = process.env.ASTRA_CHAIN_TEST_FIXTURE_DIR;
test.skip(
  !fixtureDir,
  'Set ASTRA_CHAIN_TEST_FIXTURE_DIR to verified front/back fixture images.',
);
const tigerImage = (back: boolean) =>
  readFile(join(fixtureDir!, back ? 'card-02.webp' : 'card-01.webp'));

const card = {
  id: 'existing-saby-chain',
  sku: 'US-000392',
  name: "STONE ISLAND ''TIGER CAMO'' Свитшот",
  color: 'Серый',
  brand: 'Stone Island',
  category: 'Свитшоты',
  price: 24990,
  stockConfirmed: true,
  hasSizes: true,
  stock: { L: 1 },
  published: true,
  isDemo: false,
  sizes: ['L'],
  version: 197,
};
const approvedName = card.name + ' 6215611E4';
const catalogImages = [
  '/uploads/a9092c91-60b1-4c16-a681-69103333b482-a3.webp',
  '/uploads/5b250f2a-abe6-45e3-9f94-d03126e42949-a3.webp',
];
const outputFrames = Array.from(
  { length: 24 },
  (_, i) =>
    '/uploads/00000000-0000-0000-0000-' +
    String(i).padStart(12, '0') +
    '-f360.webp',
);

async function setup(page: Page, row?: Record<string, unknown>, saby = true) {
  const calls = {
    writes: [] as string[],
    supplier: [] as string[],
    errors: [] as string[],
  };
  page.on('pageerror', (error) => calls.errors.push(error.message));
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (
      /^\/api\/admin\/products(?:\/|$)/.test(url.pathname) &&
      !['GET', 'HEAD'].includes(request.method())
    ) {
      calls.writes.push(url.pathname);
    }
    if (
      !['localhost', '127.0.0.1'].includes(url.hostname) &&
      url.hostname !== 'telegram.org'
    ) {
      calls.supplier.push(url.href);
    }
  });
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
  await page.route('**/api/admin/products**', (route) => {
    if (route.request().method() !== 'GET') return route.abort();
    return route.fulfill({
      json: {
        products: row ? [row] : [],
        brands: ['Stone Island'],
        categories: ['Свитшоты'],
        manager: 'test_manager',
        sources:
          row && saby
            ? {
                [card.id]: {
                  source: 'saby',
                  localStock: true,
                  hidden: 0,
                  archived: 0,
                },
              }
            : {},
      },
    });
  });
  await page.route(
    (url) => catalogImages.includes(url.pathname),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({
        contentType: 'image/webp',
        body: await tigerImage(path !== catalogImages[0]),
      });
    },
  );
  await page.route('**/uploads/*-f360.webp', async (route) => {
    const index = outputFrames.indexOf(new URL(route.request().url()).pathname);
    if (index < 0) return route.abort();
    return route.fulfill({
      contentType: 'image/webp',
      body: await tigerImage(Boolean(index % 2)),
    });
  });
  expect(
    (
      await page.request.post('/api/auth/telegram', {
        data: { initData: testInitData() },
      })
    ).ok(),
  ).toBe(true);
  await page.goto('/#admin');
  if (row) {
    await page
      .locator('.admin-card')
      .filter({ hasText: 'TIGER CAMO' })
      .getByRole('button', { name: 'Редактировать', exact: true })
      .click();
  } else {
    await page
      .getByRole('button', { name: 'Добавить товар', exact: true })
      .click();
    await page.getByLabel('Название', { exact: true }).fill(approvedName);
    await page.getByLabel('Цвет', { exact: true }).fill(card.color);
  }
  return calls;
}

const run = (page: Page) =>
  page.getByRole('button', { name: 'Найти и обработать', exact: true }).click();
const status = (page: Page) => page.locator('#photo-search-feedback');
async function expectOriginals(page: Page, originals = catalogImages) {
  const imgs = page.locator('.admin-photo-tile img');
  await expect(imgs).toHaveCount(originals.length);
  for (const [index, original] of originals.entries()) {
    await expect(imgs.nth(index)).toHaveAttribute('src', original);
  }
}

const preview = (page: Page) =>
  page.getByRole('slider', { name: /Угол 3D-визуализации/ });
const report = (page: Page) =>
  expect(status(page)).not.toContainText(/Ищем и обрабатываем/);
const frameImage = (page: Page) => page.getByAltText('Приближённый вид товара');
async function expectIllustration(page: Page) {
  const view = preview(page);
  await expect(view).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByText(/3D-визуализация · Боковые стороны приблизительные/i),
  ).toBeVisible();
  await expect(view).toHaveAttribute('aria-valuetext', '0°');
  const img = frameImage(page);
  const source = await img.getAttribute('src');
  await view.press('ArrowRight');
  await expect(view).toHaveAttribute('aria-valuetext', '15°');
  await expect(img).not.toHaveAttribute('src', source!);
  await expect
    .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
}

test('existing confirmed Saby Tiger Camo rotates without search, replacement or publication', async ({
  page,
}, testInfo) => {
  const calls = await setup(page, {
    ...card,
    images: catalogImages,
    photoAngles: true,
  });
  let search = 0;
  await page.route('**/api/admin/image-search', (route) => {
    search++;
    return route.abort();
  });
  await page.route('**/api/admin/images/source?*', (route) => {
    const source = new URL(route.request().url()).searchParams.get('image');
    return route.fulfill({
      json: {
        source,
        maskSource: source,
        enabled: true,
        usageMode: 'local',
        hasAlpha: true,
        hasMask: true,
        warnings: [],
      },
    });
  });
  await run(page);
  await expectIllustration(page);
  await expectOriginals(page);
  if (process.env.ASTRA_CHAIN_TEST_SCREENSHOT === '1') {
    await page
      .getByRole('region', { name: 'Локальная 3D-визуализация' })
      .screenshot({
        path: testInfo.outputPath('Tiger-Camo-chain-preview.png'),
        style: '.admin-chrome { visibility: hidden !important }',
        animations: 'disabled',
      });
  }
  expect(search).toBe(0);
  expect(calls.writes).toEqual([]);
  expect(calls.supplier).toEqual([]);
  expect(calls.errors).toEqual([]);
});

test('real 360 takes precedence over lookup and approximate model', async ({
  page,
}) => {
  const calls = await setup(page, {
    ...card,
    images: catalogImages,
    photoAngles: true,
    spin360: { kind: 'frames', frames: outputFrames },
  });
  let search = 0;
  let imageEdits = 0;
  await page.route('**/api/admin/image-search', (route) => {
    search++;
    return route.abort();
  });
  await page.route('**/api/admin/images**', (route) => {
    imageEdits++;
    return route.abort();
  });
  await run(page);
  await expect(status(page)).toContainText(/360°/);
  await report(page);
  await expectOriginals(page);
  await expect(preview(page)).toHaveCount(0);
  expect(search).toBe(0);
  expect(imageEdits).toBe(0);
  expect(calls.writes).toEqual([]);
  expect(calls.errors).toEqual([]);
});

async function approvedPair(page: Page, uncertain = false) {
  const events: string[] = [];
  const supplierPhotos = [
    'https://supplier.example.test/tiger-front.webp',
    'https://supplier.example.test/tiger-back.webp',
  ];
  const stored = ['/uploads/111.webp', '/uploads/222.webp'];
  await page.route('**/api/admin/image-search', (route) => {
    events.push('lookup');
    expect(route.request().postDataJSON()).toMatchObject({
      name: approvedName,
      color: card.color,
      automatic: true,
    });
    return route.fulfill({
      json: {
        automatic: {
          state: 'ready',
          partial: true,
          candidates: [
            {
              role: 'back',
              importUrl: supplierPhotos[1],
              sourceUrl: 'https://supplier.example.test/catalog/tiger',
              title: 'Stone Island Tiger Camo Серый арт. 6215611E4 — спинка',
            },
            {
              role: 'front',
              importUrl: supplierPhotos[0],
              sourceUrl: 'https://supplier.example.test/catalog/tiger',
              title: 'Stone Island Tiger Camo Серый арт. 6215611E4 — перед',
            },
          ],
        },
      },
    });
  });
  await page.route('https://supplier.example.test/*', async (route) => {
    const back = route.request().url() === supplierPhotos[1];
    events.push(back ? 'download-back' : 'download-front');
    return route.fulfill({
      body: await tigerImage(back),
      contentType: 'image/webp',
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  });
  let next = 0;
  await page.route('**/api/admin/images', (route) => {
    expect(route.request().method()).toBe('POST');
    expect(next).toBeLessThan(stored.length);
    return route.fulfill({ status: 201, json: { url: stored[next++] } });
  });
  await page.route('**/api/admin/images/process', (route) => {
    const input = route.request().postDataJSON();
    expect(stored).toContain(input.image);
    const back = input.image === stored[1];
    events.push(back ? 'mask-back' : 'mask-front');
    return route.fulfill({
      status: 201,
      json: {
        url: input.image.replace('.webp', '-a3.webp'),
        warnings: back && uncertain ? ['mask_uncertain'] : [],
      },
    });
  });
  await page.route('**/api/admin/images/center-series', (route) => {
    const { images, matchPair } = route.request().postDataJSON();
    expect(matchPair).toBe(!uncertain);
    events.push('center');
    return route.fulfill({
      json: {
        results: images.map((path: string) => ({
          image: path,
          url: path.replace('-a3.webp', '-a5.webp'),
        })),
      },
    });
  });
  await page.route('**/api/admin/images/source?*', (route) => {
    const requested = new URL(route.request().url()).searchParams.get('image')!;
    const src = stored[requested.includes('222') ? 1 : 0].replace(
      '.webp',
      '-a3.webp',
    );
    return route.fulfill({
      json: {
        source: requested,
        maskSource: src,
        enabled: true,
        usageMode: 'local',
        hasAlpha: true,
        hasMask: true,
        warnings: [],
      },
    });
  });
  await page.route(/\/uploads\/(111|222)(-a[35])?\.webp$/, async (route) => {
    const back = route.request().url().includes('222');
    return route.fulfill({
      contentType: 'image/webp',
      body: await tigerImage(back),
    });
  });
  return { events, supplierPhotos };
}

test('authorized exact online pair automatically reaches approximation after both masks succeed', async ({
  page,
}) => {
  const calls = await setup(page);
  const { events, supplierPhotos } = await approvedPair(page);
  await run(page);
  await expectIllustration(page);
  expect(events).toEqual([
    'lookup',
    'download-front',
    'download-back',
    'mask-front',
    'mask-back',
    'center',
  ]);
  expect(calls.supplier).toEqual(supplierPhotos);
  expect(calls.writes).toEqual([]);
  expect(calls.errors).toEqual([]);
});

test('no exact match leaves originals in their original order and never publishes', async ({
  page,
}) => {
  const originals = catalogImages.slice(0, 1);
  const calls = await setup(page, { ...card, images: originals });
  let searches = 0;
  await page.route('**/api/admin/image-search', (route) => {
    searches++;
    return route.fulfill({
      json: {
        automatic: {
          state: 'no-confident-match',
          candidates: [],
          partial: true,
        },
      },
    });
  });
  page.on('dialog', (dialog) => void dialog.accept());
  await run(page);
  await expect(status(page)).toContainText(/точн|исходн|не найд|не измен/i);
  await report(page);
  await expectOriginals(page, originals);
  await expect(preview(page)).toHaveCount(0);
  expect(searches).toBe(1);
  expect(calls.supplier).toEqual([]);
  expect(calls.writes).toEqual([]);
  expect(calls.errors).toEqual([]);
});

test('warning on a supplier image mask preserves the original and does not fabricate a view', async ({
  page,
}) => {
  const calls = await setup(page);
  const { events } = await approvedPair(page, true);
  await run(page);
  await expect(status(page)).toContainText(/оригинал|маск|ракурс/i);
  await report(page);
  expect(events).toContain('mask-back');
  await expect(preview(page)).toHaveCount(0);
  await expect(
    page.locator('.admin-photo-tile img[src="/uploads/222.webp"]'),
  ).toHaveCount(1);
  expect(calls.writes).toEqual([]);
  expect(calls.errors).toEqual([]);
});
