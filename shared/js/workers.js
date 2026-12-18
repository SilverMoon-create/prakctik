import { createAccount, getInventory, getWorker, rolePaths, saveInventory, signOut } from './auth.js';

const workspace = document.querySelector('[data-role]');
const actions = document.querySelector('#worker-actions');
const expectedRole = workspace.dataset.role;
const status = document.querySelector('#worker-status');
const error = document.querySelector('#worker-error');

function redirect(path) {
  window.location.replace(path);
}

function showError(message) {
  status.hidden = true;
  error.textContent = message;
  error.hidden = false;
}

function value(value) {
  return value === null || value === undefined || value === '' ? '—' : String(value);
}

function renderRows(id, rows, fields, table) {
  const body = document.querySelector(`#${id}`);
  body.replaceChildren();
  if (!rows.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = fields.length + (expectedRole === 'admin' ? 0 : 1);
    cell.className = 'empty-row';
    cell.textContent = 'Записей пока нет.';
    row.append(cell);
    body.append(row);
    return;
  }
  for (const item of rows) {
    const row = document.createElement('tr');
    for (const field of fields) {
      const cell = document.createElement('td');
      cell.textContent = value(item[field]);
      row.append(cell);
    }
    if (expectedRole !== 'admin') {
      const cell = document.createElement('td');
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'text-link';
      edit.textContent = 'Изменить';
      edit.disabled = !item.inventory_id;
      if (edit.disabled) edit.title = 'Сначала выполните миграцию food-operations.sql.';
      edit.addEventListener('click', () => {
        const form = document.querySelector(`[data-inventory="${table}"]`);
        form.dataset.id = item.inventory_id;
        form.elements.product.value = item[fields[0]] ?? '';
        form.elements.date.value = String(item[fields[1]] ?? '').slice(0, 10);
        form.elements.amount.value = item[fields[2]] ?? '';
        form.querySelector('[type="submit"]').textContent = 'Сохранить изменения';
        form.elements.product.focus();
      });
      cell.append(edit);
      row.append(cell);
    }
    body.append(row);
  }
}

async function loadInventory() {
  const [food, fish] = await Promise.all([
    getInventory('food-storage'),
    getInventory('fish'),
  ]);
  renderRows('food-storage-body', food, ['product', 'date-reg', 'ammount_kg'], 'food-storage');
  renderRows('fish-body', fish, ['product', 'date_of_reg', 'ammount-kg'], 'fish');
}

for (const form of document.querySelectorAll('[data-inventory]')) {
  form.addEventListener('reset', () => {
    delete form.dataset.id;
    form.querySelector('[type="submit"]').textContent = 'Добавить запись';
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('[type="submit"]');
    const message = form.querySelector('[role="status"]');
    button.disabled = true;
    message.textContent = 'Сохраняем запись…';
    let saved = false;
    try {
      const data = new FormData(form);
      await saveInventory(form.dataset.inventory, {
        product: data.get('product'), date: data.get('date'), amount: Number(data.get('amount')),
      }, form.dataset.id ?? null);
      saved = true;
      form.reset();
      await loadInventory();
      message.textContent = 'Запись сохранена.';
    } catch (error) {
      message.textContent = saved ? 'Запись сохранена, но список не обновился. Перезагрузите страницу.' : `Не удалось сохранить запись. ${error.status ? 'Проверьте права и миграцию базы данных.' : error.message}`;
    } finally {
      button.disabled = false;
    }
  });
}

const accountForm = document.querySelector('#account-form');
accountForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = accountForm.querySelector('[type="submit"]');
  const message = accountForm.querySelector('[role="status"]');
  button.disabled = true;
  try {
    const data = new FormData(accountForm);
    const account = await createAccount({ email: data.get('email'), password: data.get('password'), role: data.get('role') });
    accountForm.reset();
    message.textContent = `Аккаунт ${account.email} создан. Передайте сотруднику заданный пароль безопасным способом.`;
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

document.querySelector('[data-sign-out]').addEventListener('click', async () => {
  try {
    await signOut();
    redirect('/pages/auth/login.html');
  } catch {
    showError('Не удалось завершить сеанс. Попробуйте ещё раз.');
  }
});

try {
  const worker = await getWorker();
  if (!worker) {
    redirect('/pages/auth/login.html');
  } else if (worker.role !== expectedRole) {
    redirect(rolePaths[worker.role] ?? '/pages/auth/login.html');
  } else {
    actions.hidden = false;
    await loadInventory();
    status.hidden = true;
    workspace.hidden = false;
  }
} catch {
  showError('Не удалось загрузить рабочее пространство. Проверьте подключение и попробуйте ещё раз.');
}
