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

for (const role of ['cook', 'manager']) {
  test(`${role} добавляет и изменяет рыбу и запасы`, async ({ page }) => {
    await signedIn(page, role);
    const writes = [];
    const rows = { fish: [], 'food-storage': [] };
    await page.route('https://mipubrjrsuioofhopfki.supabase.co/rest/v1/*?**', async (route) => {
      const request = route.request();
      const table = new URL(request.url()).pathname.split('/').at(-1);
      if (!Object.hasOwn(rows, table)) return route.fallback();
      if (request.method() !== 'GET') {
        const row = { inventory_id: userId, ...request.postDataJSON() };
        rows[table] = [row];
        writes.push({ method: request.method(), table, row });
        await route.fulfill({ json: [row] });
      } else await route.fulfill({ json: rows[table] });
    });
    await page.goto(`/pages/workers/${role}/index.html`);
    for (const table of ['fish', 'food-storage']) {
      const form = page.locator(`[data-inventory="${table}"]`);
      await form.getByLabel('Продукт', { exact: true }).fill('Тунец');
      await form.getByLabel('Дата регистрации').fill('2026-12-15');
      await form.getByLabel('Количество, кг').fill('3.5');
      await form.getByRole('button', { name: 'Добавить запись' }).click();
      await expect(form.getByRole('status')).toHaveText('Запись сохранена.');
      await page.locator(`#${table}-body`).getByRole('button', { name: 'Изменить' }).click();
      await form.getByLabel('Количество, кг').fill('1');
      await form.getByRole('button', { name: 'Сохранить изменения' }).click();
      await expect(form.getByRole('status')).toHaveText('Запись сохранена.');
    }
    expect(writes.map(w => [w.table, w.method])).toEqual([['fish', 'POST'], ['fish', 'PATCH'], ['food-storage', 'POST'], ['food-storage', 'PATCH']]);
  });
}

test('admin creates accounts without exposing the secret or changing their session', async ({ page }) => {
  await signedIn(page, 'admin');
  await page.route('**/api/accounts', async route => {
    expect(route.request().headers().authorization).toBe('Bearer test-access');
    expect(route.request().postDataJSON()).toEqual({ email: 'new@example.test', password: 'test-password-123', role: 'manager' });
    await route.fulfill({ status: 201, json: { email: 'new@example.test', role: 'manager' } });
  });
  await page.goto('/pages/workers/admin/index.html');
  await page.getByLabel('Электронная почта').fill('new@example.test');
  await page.getByLabel('Пароль', { exact: true }).fill('test-password-123');
  await page.getByLabel('Роль', { exact: true }).selectOption('manager');
  await page.getByRole('button', { name: 'Создать аккаунт' }).click();
  await expect(page.locator('#account-form').getByRole('status')).toContainText('new@example.test');
  await expect(page.getByLabel('Пароль', { exact: true })).toHaveValue('');
  await expect(page.locator('[data-inventory]')).toHaveCount(0);
});

test('failed inventory save retains entered values for retry', async ({ page }) => {
  await signedIn(page, 'cook');
  await page.route('https://mipubrjrsuioofhopfki.supabase.co/rest/v1/fish?**', route => {
    return route.request().method() === 'POST' ? route.fulfill({ status: 403, json: {} }) : route.fulfill({ json: [] });
  });
  await page.goto('/pages/workers/cook/index.html');
  const form = page.locator('[data-inventory="fish"]');
  await form.getByLabel('Продукт', { exact: true }).fill('Тунец');
  await form.getByLabel('Дата регистрации').fill('2026-12-15');
  await form.getByLabel('Количество, кг').fill('1');
  await form.getByRole('button', { name: 'Добавить запись' }).click();
  await expect(form.getByRole('status')).toContainText('Не удалось сохранить');
  await expect(form.getByLabel('Продукт', { exact: true })).toHaveValue('Тунец');
  await expect(form.getByRole('button', { name: 'Добавить запись' })).toBeEnabled();
});
