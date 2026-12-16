import sharp from 'sharp';
import { expect, test, type Page } from '@playwright/test';
import { mkdtemp, copyFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../server/app';
import { testBotToken, testInitData } from './telegram-fixture';

const dir = process.env.ASTRA_CHAIN_TEST_FIXTURE_DIR;
test.skip(
  process.env.VITE_ASTRA_ILLUSTRATION_PILOT !== '1' ||
    process.env.VITE_ASTRA_BUYER_ILLUSTRATIONS !== '1',
  'Enable private illustration and buyer test flags.',
);
const run = (page: Page) =>
  page.getByRole('button', { name: 'Найти и обработать', exact: true }).click();
async function open(page: Page, backend: string, admin: boolean) {
  await page.addInitScript(
    (initData) => {
      Object.assign(window, {
        Telegram: { WebApp: { initData, ready() {}, expand() {} } },
      });
    },
    testInitData(admin ? 1001 : 1207),
  );
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.abort(),
  );
  await page.route(/\/(?:api|uploads)\//, async (r) => {
    const req = r.request(),
      url = new URL(req.url());
    // Playwright's shared Vite frontend defaults to demo, this isolated server is commercial only.
    if (url.pathname === '/api/catalog')
      url.searchParams.set('mode', 'commercial');
    const response = await r.fetch({
      url: backend + url.pathname + url.search,
      method: req.method(),
      postData: req.postDataBuffer() ?? undefined,
    });
    await r.fulfill({ response });
  });
  await page.goto(admin ? '/#admin' : '/');
}
test('Tiger Camo: save a reviewed 24-frame preview and rotate as a different buyer', async ({
  page,
  baseURL,
  browser,
}, info) => {
  test.skip(
    !dir,
    'Set ASTRA_CHAIN_TEST_FIXTURE_DIR to the two verified product images.',
  );
  test.setTimeout(80000);
  page.setDefaultTimeout(12000);
  const dataDir = await mkdtemp(join(tmpdir(), 'astra-roundtrip-'));
  const opts = {
    dataDir,
    botToken: testBotToken,
    adminIds: [1001],
    manager: 'test_manager',
    publicUrl: baseURL!,
    production: false,
    allowDemo: false,
    buyerIllustrations: true,
    adminIllustrations: true,
  };
  const { app, store } = createApp(opts);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((r) => server.once('listening', r));
    const backend =
      'http://127.0.0.1:' + (server.address() as { port: number }).port;
    const images = ['/uploads/1111.webp', '/uploads/2222.webp'];
    for (const [i, image] of images.entries()) {
      await copyFile(
        join(dir!, 'card-0' + (i + 1) + '.webp'),
        join(dataDir, image.slice(1)),
      );
      store.db
        .prepare('INSERT INTO media VALUES(?,?)')
        .run(image, new Date().toISOString());
    }
    const card = store.write(
      {
        name: 'STONE ISLAND TIGER CAMO Свитшот',
        brand: 'Stone Island',
        category: 'Свитшоты',
        color: 'Серый',
        price: 24990,
        images,
        stock: { L: 1 },
        hasSizes: true,
        stockConfirmed: true,
        photoAngles: true,
        published: true,
        isDemo: false,
      },
      undefined,
      undefined,
      'US-000392',
    );
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await open(page, backend, true);
    await page
      .locator('.admin-card')
      .filter({ hasText: 'TIGER CAMO' })
      .getByRole('button', { name: 'Редактировать', exact: true })
      .click();
    await run(page);
    const preview = page.getByRole('slider', { name: /Угол 3D-визуализации/ });
    await expect(preview).toBeVisible({ timeout: 30000 });
    await preview.press('ArrowRight');
    await expect(preview).toHaveAttribute('aria-valuetext', '15°');
    await page.getByLabel('Добавить 3D-визуализацию при сохранении').check();
    await page.screenshot({
      path: info.outputPath('admin.png'),
      animations: 'disabled',
    });
    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' && r.url().endsWith('/illustration'),
    );
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
    const response = await saved;
    expect(response.ok(), await response.text()).toBe(true);
    expect(store.get(card.id)?.images).toEqual(images);
    const buyer = await browser.newPage({
      baseURL,
      viewport: { width: 393, height: 852 },
      isMobile: true,
      hasTouch: true,
    });
    try {
      buyer.on('pageerror', (err) => errors.push(err.message));
      buyer.setDefaultTimeout(9000);
      await open(buyer, backend, false);
      await buyer.getByRole('button', { name: /Открыть .*TIGER CAMO/ }).click();
      await expect(buyer.getByText(/US-000392/).first()).toBeVisible();
      const slider = buyer.getByRole('slider', { name: 'Обзор 360°' });
      await expect(slider).toBeVisible();
      await slider.press('ArrowRight');
      const frames = store.get(card.id)?.illustration360?.frames;
      expect(frames).toHaveLength(24);
      const im = buyer.locator('.gallery-image-button img');
      await expect(im).toHaveAttribute('src', frames![1]);
      await expect
        .poll(() => im.evaluate((el) => (el as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
      await expect(buyer.getByText(/3D-визуализация/i).first()).toBeVisible();
      await buyer.screenshot({
        path: info.outputPath('buyer.png'),
        animations: 'disabled',
      });
      await buyer.getByRole('button', { name: 'Увеличить фотографию' }).click();
      await expect(
        buyer.locator('.gallery-zoom .gallery-spin-caption'),
      ).toContainText('3D-визуализация');
      await expect
        .poll(() =>
          buyer
            .locator('.gallery-zoom img')
            .evaluate((el) => (el as HTMLImageElement).naturalWidth),
        )
        .toBeGreaterThan(0);
      await buyer.screenshot({
        path: info.outputPath('zoom.png'),
        animations: 'disabled',
      });
      expect(errors).toEqual([]);
    } finally {
      await buyer.close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
    store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

for (const match of [true, false]) {
  test(
    'shoe supplier fixture: ' +
      (match
        ? 'exact ordered series is imported'
        : 'wrong color leaves original still intact'),
    async ({ page }) => {
      const product = {
        id: 'shoe-test',
        sku: 'US-000001',
        name: 'Nike DD1391-100',
        category: 'Обувь',
        brand: 'Nike',
        color: 'Black',
        price: 13500,
        version: 1,
        isDemo: false,
        published: false,
        hasSizes: true,
        sizes: ['44'],
        stock: { 44: 1 },
        stockConfirmed: true,
        images: ['/images/shoe-white1.png'],
      };
      await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
        r.abort(),
      );
      expect(
        (
          await page.request.post('/api/auth/telegram', {
            data: { initData: testInitData() },
          })
        ).ok(),
      ).toBe(true);
      await page.route('**/api/admin/products**', (r) =>
        r.request().method() === 'GET'
          ? r.fulfill({
              json: {
                products: [product],
                brands: ['Nike'],
                categories: ['Обувь'],
                manager: 'test_manager',
                sources: {},
              },
            })
          : r.abort(),
      );
      const frames = Array.from(
        { length: 12 },
        (_, i) => 'https://supplier.example.test/' + i + '.webp',
      );
      let queries = 0,
        downloads = 0,
        uploads = 0;
      await page.route('**/api/admin/internet-spin', (r) => {
        queries++;
        const query = r.request().postDataJSON();
        expect(query).toMatchObject({
          sku: 'DD1391-100',
          color: 'Black',
          presentation: 'pair',
        });
        return r.fulfill({
          json: {
            state: 'ready',
            origin: 'supplier.example.test',
            frames,
            shoe: {
              identity: {
                brand: query.brand,
                manufacturerStyle: query.sku,
                manufacturerColor: match ? 'Black' : 'Red',
                presentation: 'pair',
              },
              licensed: true,
              evidence: 'real-ordered',
              angles: frames.map((_, i) => i * 30),
              label: 'Фото модели',
            },
          },
        });
      });
      await page.route('**/api/admin/image-search', (r) =>
        r.fulfill({
          json: {
            automatic: {
              state: 'no-confident-match',
              candidates: [],
              partial: true,
            },
          },
        }),
      );
      await page.route('https://supplier.example.test/*', async (r) => {
        downloads++;
        const bytes = await sharp({
          create: {
            width: 420,
            height: 420,
            channels: 3,
            background: { r: downloads * 12, g: 70, b: 180 },
          },
        })
          .webp()
          .toBuffer();
        return r.fulfill({
          contentType: 'image/webp',
          body: bytes,
          headers: { 'Access-Control-Allow-Origin': '*' },
        });
      });
      await page.route('**/api/admin/images/spin-frame', (r) => {
        uploads++;
        return r.fulfill({
          status: 201,
          json: {
            url:
              '/uploads/00000000-0000-0000-0000-' +
              String(uploads).padStart(12, '0') +
              '-f360.webp',
          },
        });
      });
      page.on('dialog', (d) => void d.accept());
      await page.goto('/#admin');
      await page
        .locator('.admin-card')
        .filter({ hasText: 'DD1391' })
        .getByRole('button', { name: 'Редактировать', exact: true })
        .click();
      await run(page);
      await expect.poll(() => queries).toBe(1);
      if (match) {
        await expect.poll(() => uploads, { timeout: 10000 }).toBe(12);
        await expect(page.locator('#photo-search-feedback')).toContainText(
          'Фото модели',
        );
      } else {
        await expect(page.locator('#photo-search-feedback')).toContainText(
          /точн|исходн|не найд|не измен|сери|оригинал/i,
        );
        expect(uploads).toBe(0);
      }
      expect(downloads).toBe(match ? 12 : 0);
      await expect(page.locator('.admin-photo-tile img')).toHaveAttribute(
        'src',
        product.images[0],
      );
    },
  );
}
