import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

for (const explicit of [false, true])
  test(
    'editor handles a newer stock version: ' +
      (explicit ? 'competing quantity' : 'untouched quantity'),
    async ({ page }) => {
      await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
        r.abort(),
      );
      const auth = await page.request.post('/api/auth/telegram', {
        data: { initData: testInitData() },
      });
      const headers = { 'X-CSRF-Token': (await auth.json()).csrfToken };
      const item = {
        name: 'Редактирование остатков',
        images: [],
        brand: 'Марка',
        category: 'Футболки',
        price: 1200,
        hasSizes: true,
        stock: { M: 3 },
        stockConfirmed: true,
        published: false,
        isDemo: false,
      };
      const response = await page.request.post('/api/admin/products', {
        headers,
        data: item,
      });
      expect(response.status()).toBe(201);
      const { id, version, sku } = await response.json();
      await page.goto('/#admin');
      await page.getByLabel('Поиск в админ-панели').fill(sku);
      await page
        .locator('.admin-card')
        .filter({ hasText: sku })
        .getByRole('button', { name: 'Редактировать', exact: true })
        .click();
      await page.getByLabel('Название', { exact: true }).fill('Футболка новая');
      if (explicit)
        await page
          .getByRole('spinbutton', { name: 'Количество', exact: true })
          .fill('5');
      const external = await page.request.patch(
        '/api/admin/products/' + id + '/stock',
        { headers, data: { version, stock: { M: 1 } } },
      );
      expect(external.status()).toBe(200);
      await page
        .getByRole('button', { name: 'Сохранить', exact: true })
        .click();
      const current = async () =>
        (
          await (await page.request.get('/api/admin/products')).json()
        ).products.find((p: { id: string }) => p.id === id);
      if (explicit) {
        const keep = page.getByRole('button', {
          name: 'Сохранить без остатков',
          exact: true,
        });
        await expect(keep).toBeVisible();
        expect((await current()).stock).toEqual({ M: 1 });
        await keep.click();
        await expect(
          page.getByText(
            'Остальные правки сохранены. Введённые остатки оставлены в редакторе.',
          ),
        ).toBeVisible();
        await expect(
          page.getByRole('spinbutton', { name: 'Количество', exact: true }),
        ).toHaveValue('5');
      } else {
        await expect(
          page.getByText('Товар сохранён', { exact: true }),
        ).toBeVisible();
      }
      expect(await current()).toMatchObject({
        name: 'ФУТБОЛКА НОВАЯ',
        stock: { M: 1 },
      });
      await expect(page.getByText(/Другой сотрудник обновил/i)).toHaveCount(0);
    },
  );
