import { expect, test } from '@playwright/test';

const front = '/images/shoe-white1.png';
const back = '/images/shoe-white2.png';
const detail = '/images/shoe-3.jpg';

for (const mode of ['angles', 'unverified', 'real360', 'repeat'] as const) {
  test(`реальные статичные ракурсы: ${mode}`, async ({ page }, testInfo) => {
    await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
      route.abort(),
    );
    await page.route('**/api/catalog?*', async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      const item = data.products.find((p: { id: string }) => p.id === 'nk-01');
      item.images = [front, mode === 'repeat' ? front : back, detail];
      if (mode !== 'unverified') item.photoAngles = true;
      if (mode === 'real360')
        item.spin360 = {
          kind: 'frames',
          frames: Array.from(
            { length: 12 },
            (_, i) => '/uploads/test-angle-' + i + '.webp',
          ),
        };
      await route.fulfill({ response, json: data });
    });
    await page.goto('/');
    await page
      .getByRole('button', { name: 'Открыть Кроссовки Court Low', exact: true })
      .click();
    const gallery = page.getByRole('region', { name: 'Фотографии товара' });
    const photo = gallery.locator('img');
    await expect(photo).toHaveAttribute('src', front);
    const angles = page.getByRole('slider', { name: 'Ракурсы', exact: true });
    const spin = page.getByRole('slider', { name: 'Обзор 360°', exact: true });
    if (mode !== 'angles') {
      await expect(angles).toHaveCount(0);
      if (mode === 'real360') await expect(spin).toBeVisible();
      else {
        await expect(spin).toHaveCount(0);
        await expect(gallery.getByText('1 / 3')).toBeVisible();
      }
      return;
    }
    await expect(spin).toHaveCount(0);
    await expect(page.getByText('Ракурсы', { exact: true })).toBeVisible();
    await expect(angles).toHaveAttribute('max', '1');
    await expect(angles).toHaveAttribute('aria-valuetext', 'Перед');
    await angles.press('ArrowRight');
    await expect(photo).toHaveAttribute('src', back);
    await expect(angles).toHaveAttribute('aria-valuetext', 'Спинка');
    if (process.env.VITRINA_CAPTURE_RELEASE === '1')
      await page.screenshot({
        path: testInfo.outputPath('photo-angles-393.png'),
        animations: 'disabled',
      });
    const next = gallery.getByRole('button', { name: 'Следующее фото' });
    await next.click();
    await expect(angles).toHaveCount(0);
    await expect(photo).toHaveAttribute('src', front);
    await next.click();
    await expect(photo).toHaveAttribute('src', back);
    await next.click();
    await expect(photo).toHaveAttribute('src', detail);
  });
}
