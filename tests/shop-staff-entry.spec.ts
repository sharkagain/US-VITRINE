import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

for (const viewport of [
  { width: 320, height: 568 },
  { width: 393, height: 852 },
]) {
  test(`вход в управление отделён от кнопок магазина, ${viewport.width}px`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'mobile');
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
      route.abort(),
    );
    await page.addInitScript(
      ({ initData, height }) => {
        Object.assign(window, {
          Telegram: {
            WebApp: {
              initData,
              viewportHeight: height,
              viewportStableHeight: height,
              safeAreaInset: { top: 45, bottom: 34, left: 0, right: 0 },
              contentSafeAreaInset: { top: 16, bottom: 0, left: 0, right: 0 },
              ready() {},
              expand() {},
              onEvent() {},
            },
          },
        });
      },
      { initData: testInitData(), height: viewport.height },
    );
    await page.goto('/#profile');
    const entry = page.getByRole('button', { name: 'Управление магазином' });
    await expect(entry).toBeVisible();
    const box = (await entry.boundingBox())!;
    const shop = (await page.locator('.shop-ink').boundingBox())!;
    const tabs = (await page.locator('.bottom-nav').boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(shop.y - (box.y + box.height)).toBeGreaterThanOrEqual(10);
    expect(tabs.y).toBeGreaterThan(box.y + box.height);
    await entry.click({ trial: true });
    await page.screenshot({ path: info.outputPath('shop-owner-entry.png') });
    await entry.click();
    await expect(
      page.getByRole('navigation', { name: 'Разделы управления' }),
    ).toBeVisible();
    await expect(entry).toHaveCount(0);
  });
}
