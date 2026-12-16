import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

const clip = 'tests/fixtures/spin360-video.webm';
test('360° из видео отправляет 24 JPEG, а ошибка оставляет текущую серию', async ({
  page,
}) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
  expect(
    (
      await page.request.post('/api/auth/telegram', {
        data: { initData: testInitData() },
      })
    ).ok(),
  ).toBe(true);
  const catalogBefore = (
    await (await page.request.get('/api/admin/products')).json()
  ).products;
  await page.goto('/#admin');
  await page.getByRole('button', { name: 'Добавить товар' }).click();
  await page.getByText('360°', { exact: true }).click();
  const names: string[] = [];
  await page.route('**/api/admin/images/spin-frame', (route) => {
    const body = route.request().postDataBuffer()?.toString('latin1') ?? '';
    names.push(/filename="(\d{2}\.jpg)"/.exec(body)?.[1] ?? '');
    return route.continue();
  });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Выбрать видео 360°' }).click();
  await (await chooser).setFiles(clip);
  await expect(page.getByText(/Серия готова/)).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText('360° (24)', { exact: true })).toBeVisible();
  expect(names).toEqual(
    Array.from(
      { length: 24 },
      (_, i) => String(i + 1).padStart(2, '0') + '.jpg',
    ),
  );
  await page.getByLabel('Видео 360°', { exact: true }).setInputFiles({
    name: 'invalid.mov',
    mimeType: 'video/quicktime',
    buffer: Buffer.from('bad file'),
  });
  await expect(page.getByText(/Старая серия без изменений/)).toBeVisible();
  await expect(page.getByText('360° (24)', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Заменить серию 360°' }),
  ).toBeVisible();
  expect(names).toHaveLength(24);
  const items = (await (await page.request.get('/api/admin/products')).json())
    .products;
  expect(items).toEqual(catalogBefore);

  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await page.route('**/api/admin/images/spin-frame', async (route) => {
      await wait;
      await route.abort().catch(() => undefined);
    });
    const sending = page.waitForRequest('**/api/admin/images/spin-frame');
    await page.getByLabel('Видео 360°', { exact: true }).setInputFiles(clip);
    await sending;
    await page.getByRole('button', { name: 'Отменить загрузку 360°' }).click();
    await expect(
      page.getByText('Загрузка отменена, старая серия без изменений.'),
    ).toBeVisible();
    await expect(page.getByText('360° (24)', { exact: true })).toBeVisible();
  } finally {
    release();
  }
});
