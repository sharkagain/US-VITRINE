import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { testInitData } from './telegram-fixture';
import { defaultConfig } from '../server/saby/contracts';
// SYNTHETIC visual fixture; not a successful live connection or import.
test('СБИС: реальные гостевые ограничения, настройки и мобильный интерфейс синтетического стенда', async ({
  page,
}) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.abort(),
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect((await page.request.get('/api/admin/saby')).status()).toBe(401);
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  expect(auth.ok()).toBe(true);
  await page.goto('/#admin');
  await page.getByRole('button', { name: 'Интеграции', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'СБИС / Saby' }),
  ).toBeVisible();
  await expect(page.getByText('Не подключено', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Проверить подключение', exact: true }),
  ).toBeDisabled();
  const directory = path.resolve('docs/screenshots/saby');
  await mkdir(directory, { recursive: true });
  const capture = async (name: string) => {
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const png = await page.screenshot({
      path: path.join(directory, name + '.png'),
      animations: 'disabled',
    });
    expect(png.readUInt32BE(16)).toBe(393);
    expect(png.readUInt32BE(20)).toBe(852);
  };
  await capture('disconnected-393');
  const config = {
    ...defaultConfig(),
    pointId: 1,
    companyId: 2,
    warehouseId: 3,
    priceListId: 4,
    firstPage: 0 as const,
    arrayEncoding: 'json' as const,
    costUnit: 'rubles' as const,
    imageAuth: 'none' as const,
  };
  const state = {
    configured: true,
    config,
    ml: { adapter: 'u2netp-internal', commercial: false },
    lastStock: Date.UTC(2026, 0, 1, 9),
    lastCatalogue: Date.UTC(2026, 0, 1, 9),
    stale: true,
    found: 300,
    imported: 5,
    published: 0,
    photos: 10,
    processed: 2,
    diagnostics: {},
    issues: [],
    runs: [
      {
        id: '10000000-0000-4000-8000-000000000001',
        intent: 'test',
        phase: 'apply',
        created: Date.UTC(2026, 0, 1, 9),
        status: 'paused',
        error: 'ml_unavailable',
        found: 5,
        analysis: { records: 5, cards: 5, variants: 0, photos: 10 },
        progress: [
          { status: 'done', count: 9 },
          { status: 'failed', count: 1 },
        ],
      },
    ],
  };
  await page.route('**/api/admin/saby**', async (r) => {
    const url = new URL(r.request().url()),
      body = r.request().postDataJSON();
    if (url.pathname.endsWith('/config') && r.request().method() === 'PUT') {
      Object.assign(state.config, body);
      return r.fulfill({ json: state.config });
    }
    if (url.pathname.endsWith('/runs')) {
      expect(body).toMatchObject({ intent: 'preview', confirm: false });
      return r.fulfill({ status: 202, json: { id: 'synthetic-run' } });
    }
    if (url.pathname.endsWith('/connect'))
      return r.fulfill({ json: { connected: true } });
    if (url.pathname.endsWith('/saby')) return r.fulfill({ json: state });
    return r.fulfill({ json: { ok: true } });
  });
  await page.getByRole('button', { name: 'Товары', exact: true }).click();
  await page.getByRole('button', { name: 'Интеграции', exact: true }).click();
  await expect(
    page.getByText('Сервер настроен', { exact: true }),
  ).toBeVisible();
  await capture('synthetic-overview-393');
  await page
    .getByRole('switch', { name: 'Добавлять новые товары', exact: true })
    .check();
  await page
    .getByRole('button', { name: 'Сохранить настройки', exact: true })
    .click();
  await expect(
    page.getByText('Настройки сохранены', { exact: true }),
  ).toBeVisible();
  expect(state.config.autoImport).toBe(true);
  await page
    .getByRole('heading', { name: 'Автоматическое обновление', exact: true })
    .evaluate((el) =>
      el.closest('.admin-card')!.scrollIntoView({ block: 'start' }),
    );
  const toggle = page.getByRole('switch', {
    name: 'Добавлять новые товары',
    exact: true,
  });
  expect((await toggle.boundingBox())!.width).toBe(46);
  expect((await toggle.boundingBox())!.height).toBe(28);
  await capture('synthetic-settings-393');
  await page.getByRole('button', { name: 'Анализ', exact: true }).click();
  await expect(
    page.getByText('Задание добавлено в постоянную очередь', { exact: true }),
  ).toBeVisible();
  await page
    .getByRole('heading', { name: 'История синхронизации', exact: true })
    .evaluate((el) =>
      el.closest('.admin-card')!.scrollIntoView({ block: 'start' }),
    );
  await capture('synthetic-history-393');
});
