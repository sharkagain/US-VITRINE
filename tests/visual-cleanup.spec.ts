import { expect, test } from '@playwright/test';

test('у тапа нет рамки, а клавиатура видит фокус поиска и крестика фильтров', async ({
  page,
}) => {
  await page.goto('/');
  const search = page.getByLabel('Поиск товаров');
  const filter = page.getByRole('button', { name: 'Фильтры', exact: true });
  await search.click();
  await search.fill('Кроссовки');
  await expect(search).toBeFocused();
  await expect(search).toHaveCSS('outline-style', 'none');
  await expect(page.locator('.toolbar')).toHaveCSS('outline-style', 'none');
  await filter.click();
  const close = page.getByRole('button', { name: 'Закрыть фильтры' });
  await expect(close).toBeVisible();
  await expect(close).toHaveCSS('outline-style', 'none');
  await close.click();
  await expect(close).not.toBeVisible();
  await search.fill('');
  await page.getByRole('button', { name: 'ВИТРИНА US?', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('button', { name: 'АДРЕС', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(search).toBeFocused();
  await expect(page.locator('.toolbar')).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Tab');
  await expect(filter).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS('outline-style', 'solid');
});

test('маленькое сердце сохраняет размер кнопки; адрес уважает reduced motion', async ({
  page,
}) => {
  await page.goto('/');
  const heart = page.locator('.favorite').first();
  const button = await heart.boundingBox();
  const icon = await heart.locator('svg').boundingBox();
  expect(Math.round(button!.width)).toBeGreaterThanOrEqual(44);
  expect(Math.round(button!.height)).toBeGreaterThanOrEqual(44);
  expect(icon!.width).toBeLessThan(17);
  await heart.click();
  await expect(heart).toHaveClass(/is-favorite/);

  const address = page.getByRole('button', { name: 'АДРЕС', exact: true });
  await expect(address.locator('span')).toHaveCSS(
    'animation-name',
    'address-attention',
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(address.locator('span')).toHaveCSS('animation-name', 'none');
  await address.click();
  const dialog = page.getByRole('dialog', { name: 'US?', exact: true });
  await expect(
    dialog.getByText('Проспект Революции, 38', { exact: false }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Построить маршрут' }),
  ).toBeVisible();
});
