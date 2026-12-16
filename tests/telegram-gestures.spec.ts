import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

const makeSdk = (
  platform: string,
  supportive: boolean,
  isSigned = true,
  throws = false,
) =>
  `window.testGestures={disable:0,expanded:0,fullscreen:0,confirm:0,events:{}};
window.Telegram={WebApp:{
  platform:${JSON.stringify(platform)},
  initData:${JSON.stringify(isSigned ? testInitData() : '')},
  isVerticalSwipesEnabled:true,
  isVersionAtLeast(version){return version==='7.7'?${supportive}:false},
  ready(){}, expand(){window.testGestures.expanded++},
  requestFullscreen(){window.testGestures.fullscreen++},
  enableClosingConfirmation(){window.testGestures.confirm++},
  disableVerticalSwipes(){
    window.testGestures.disable++;
    if (${throws}) throw new Error('SDK not supported');
    this.isVerticalSwipesEnabled=false;
  },
  safeAreaInset:{top:47,bottom:34,left:0,right:0},
  contentSafeAreaInset:{top:56,bottom:0,left:0,right:0},
  viewportHeight:852,viewportStableHeight:852,
  onEvent(n,f){window.testGestures.events[n]=f},offEvent(n){delete window.testGestures.events[n]},
  openTelegramLink(){},
}};`;

for (const fixture of [
  {
    name: 'iOS 7.7+',
    platform: 'ios',
    supported: true,
    signed: true,
    throws: false,
    count: 1,
  },
  {
    name: 'старый iOS',
    platform: 'ios',
    supported: false,
    signed: true,
    throws: false,
    count: 0,
  },
  {
    name: 'Android',
    platform: 'android',
    supported: true,
    signed: true,
    throws: false,
    count: 0,
  },
  {
    name: 'веб без контекста Telegram',
    platform: 'ios',
    supported: true,
    signed: false,
    throws: false,
    count: 0,
  },
  {
    name: 'iOS с отказом SDK',
    platform: 'ios',
    supported: true,
    signed: true,
    throws: true,
    count: 1,
  },
]) {
  test(`вертикальные жесты и безопасная зона: ${fixture.name}`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: makeSdk(
          fixture.platform,
          fixture.supported,
          fixture.signed,
          fixture.throws,
        ),
      }),
    );
    await page.goto('/');
    const header = page.locator('header');
    await expect(header).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue(
            '--telegram-safe-top',
          ),
        ),
      )
      .toBe(fixture.signed ? '103px' : '0px');
    const calls = expect.poll(() =>
      page.evaluate(() => (window as any).testGestures.disable),
    );
    if (fixture.throws) await calls.toBeGreaterThanOrEqual(1);
    else await calls.toBe(fixture.count);
    expect(
      await page.evaluate(() => (window as any).testGestures.fullscreen),
    ).toBe(0);
    expect(
      await page.evaluate(() => (window as any).testGestures.confirm),
    ).toBe(0);
    const wasExpanded = await page.evaluate(
      () => (window as any).testGestures.expanded > 0,
    );
    expect(wasExpanded).toBe(fixture.signed);
    if (fixture.name === 'iOS 7.7+') {
      await page.evaluate(() =>
        (window as any).testGestures.events.activated(),
      );
      expect(
        await page.evaluate(() => (window as any).testGestures.disable),
      ).toBe(1);
      await page.evaluate(() => {
        (window as any).Telegram.WebApp.isVerticalSwipesEnabled = true;
        (window as any).testGestures.events.activated();
      });
      expect(
        await page.evaluate(() => (window as any).testGestures.disable),
      ).toBe(2);
    }
  });
}
