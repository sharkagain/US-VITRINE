import { test, expect } from '@playwright/test';
import { testInitData } from './telegram-fixture';

test('поздний SDK, safe area, BackButton и заказ менеджеру', async ({
  page,
}) => {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    'https://telegram.org/js/telegram-web-app.js',
    async (route) => {
      await released;
      await route.fulfill({
        contentType: 'application/javascript',
        body: `window.calls={ready:0,expanded:0,haptic:0,links:[],back:null};window.Telegram={WebApp:{initData:${JSON.stringify(testInitData())},ready(){window.calls.ready++},expand(){window.calls.expanded++},safeAreaInset:{top:10,bottom:12,left:0,right:0},contentSafeAreaInset:{top:15,bottom:0,left:0,right:0},BackButton:{show(){},hide(){},onClick(fn){window.calls.back=fn},offClick(){window.calls.back=null}},HapticFeedback:{impactOccurred(){window.calls.haptic++}},openTelegramLink(url){window.calls.links.push(url)}}};`,
      });
    },
  );
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low' })
    .click();
  release();
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue(
          '--telegram-safe-top',
        ),
      ),
    )
    .toBe('25px');
  await expect
    .poll(() => page.evaluate(() => Boolean((window as any).calls.back)))
    .toBe(true);
  await page.evaluate(() => (window as any).calls.back());
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low' })
    .click();
  await page.getByRole('button', { name: '42', exact: true }).click();
  await page
    .getByRole('button', { name: 'Узнать детали у менеджера', exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => (window as any).calls.links.length))
    .toBe(1);
  const inquiry = await page.evaluate(() => (window as any).calls.links[0]);
  expect(new URL(inquiry).searchParams.get('text')).toContain('DEMO-NK-01');
  expect(new URL(inquiry).searchParams.get('text')).toContain('Размер: 42');
  await page.evaluate(() => {
    (window as any).calls.links = [];
  });

  await page
    .getByRole('button', { name: 'Добавить в корзину', exact: true })
    .click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: /Корзина/ })
    .click();
  const checkout = page.getByRole('button', {
    name: 'Оформить заказ с менеджером',
  });
  await checkout.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).calls.links.length))
    .toBe(1);
  const calls = await page.evaluate(() => (window as any).calls);
  const href = calls.links[0];
  const url = new URL(href);
  expect(url.hostname).toBe('t.me');
  expect(url.pathname).toBe('/vitrina_test_manager');
  expect(url.searchParams.get('text')).toContain('Размер: 42');
  expect(calls.ready).toBeGreaterThan(0);
  expect(calls.expanded).toBeGreaterThan(0);
  expect(calls.haptic).toBeGreaterThan(0);
  expect(calls.links).toEqual([href]);
  await expect(page.locator('.cart-item')).toHaveCount(1);
});
