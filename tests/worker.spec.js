import { expect, test } from '@playwright/test';

const userId = '11111111-1111-4111-8111-111111111111';

function session() {
  return {
    access_token: 'test-access',
    refresh_token: 'test-refresh',
    expires_at: Date.now() / 1000 + 3600,
  };
}

async function signedIn(page, role, inventory = {}) {
  await page.goto('/pages/auth/login.html');
  await page.evaluate((stored) => {
    sessionStorage.setItem('marea.worker.session', JSON.stringify(stored));
  }, session());
  await page.route('https://mipubrjrsuioofhopfki.supabase.co/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/auth/v1/user') {
      await route.fulfill({ json: { id: userId } });
    } else if (url.pathname === '/rest/v1/worker_profiles') {
      await route.fulfill({ json: [{ role }] });
    } else if (url.pathname === '/rest/v1/fish') {
      await route.fulfill({ json: inventory.fish ?? [] });
    } else if (url.pathname === '/rest/v1/food-storage') {
      await route.fulfill({ json: inventory.food ?? [] });
    } else if (url.pathname === '/auth/v1/logout') {
      await route.fulfill({ json: {} });
    } else {
      await route.fulfill({ status: 404, json: {} });
    }
  });
}

test('логин запрашивает Auth и переводит в доверенное рабочее пространство роли', async ({ page }) => {
  await page.route('https://mipubrjrsuioofhopfki.supabase.co/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/auth/v1/token') {
      expect(url.searchParams.get('grant_type')).toBe('password');
      expect(JSON.parse(request.postData() ?? '{}')).toEqual({ email: 'cook@example.test', password: 'secret' });
      await route.fulfill({ json: { access_token: 'test-access', refresh_token: 'test-refresh', expires_at: 2_000_000_000 } });
    } else if (url.pathname === '/auth/v1/user') {
      await route.fulfill({ json: { id: userId } });
    } else if (url.pathname === '/rest/v1/worker_profiles') {
      await route.fulfill({ json: [{ role: 'cook' }] });
    } else if (url.pathname === '/rest/v1/fish' || url.pathname === '/rest/v1/food-storage') {
      await route.fulfill({ json: [] });
    } else {
      await route.fulfill({ status: 404, json: {} });
    }
  });

  await page.goto('/pages/auth/login.html');
  await page.getByLabel('Электронная почта').fill('cook@example.test');
  await page.getByLabel('Пароль').fill('secret');
  await page.getByRole('button', { name: /Войти/ }).click();
  await expect(page).toHaveURL(/\/pages\/workers\/cook\/index\.html$/);
  await expect(page.locator('[data-role="cook"]')).toBeVisible();
});

test('неудачный вход показывает общее сообщение без раскрытия причины', async ({ page }) => {
  await page.route('https://mipubrjrsuioofhopfki.supabase.co/**', (route) => route.fulfill({ status: 400, json: { message: 'invalid credentials' } }));
  await page.goto('/pages/auth/login.html');
  await page.getByLabel('Электронная почта').fill('nobody@example.test');
  await page.getByLabel('Пароль').fill('wrong');
  await page.getByRole('button', { name: /Войти/ }).click();
  await expect(page.locator('#login-status')).toContainText('Не удалось войти');
  await expect(page.locator('#login-status')).not.toContainText('invalid credentials');
  await expect(page).toHaveURL(/\/pages\/auth\/login\.html$/);
});

test('неавторизованный сотрудник идёт на вход, а чужая роль — в своё пространство', async ({ page }) => {
  await page.goto('/pages/workers/admin/index.html');
  await expect(page).toHaveURL(/\/pages\/auth\/login\.html$/);

  await signedIn(page, 'cook');
  await page.goto('/pages/workers/manager/index.html');
  await expect(page).toHaveURL(/\/pages\/workers\/cook\/index\.html$/);
  await expect(page.locator('[data-role="cook"]')).toBeVisible();
});

test('склад рендерит данные текстом и выход очищает сеанс', async ({ page }) => {
  await signedIn(page, 'manager', {
    fish: [{ product: '<img src=x onerror=alert(1)>', date_of_reg: '2026-12-13', 'ammount-kg': 12 }],
    food: [{ product: 'Лайм', 'date-reg': '2026-12-12', ammount_kg: 4 }],
  });
  await page.goto('/pages/workers/manager/index.html');
  await expect(page.locator('[data-role="manager"]')).toBeVisible();
  await expect(page.locator('#fish-body')).toContainText('<img src=x onerror=alert(1)>');
  await expect(page.locator('#fish-body img')).toHaveCount(0);
  await expect(page.locator('#food-storage-body')).toContainText('Лайм');
  await page.getByRole('button', { name: /Выйти/ }).click();
  await expect(page).toHaveURL(/\/pages\/auth\/login\.html$/);
  expect(await page.evaluate(() => sessionStorage.getItem('marea.worker.session'))).toBeNull();
});

test('ошибка загрузки склада оставляет кнопку выхода доступной', async ({ page }) => {
  await signedIn(page, 'admin');
  await page.route('https://mipubrjrsuioofhopfki.supabase.co/rest/v1/fish?**', (route) => route.fulfill({ status: 500, json: {} }));
  await page.goto('/pages/workers/admin/index.html');
  await expect(page.locator('#worker-error')).toBeVisible();
  await expect(page.getByRole('button', { name: /Выйти/ })).toBeVisible();
});
