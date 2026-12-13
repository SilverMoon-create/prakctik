import { getInventory, getWorker, rolePaths, signOut } from './auth.js';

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

function renderRows(id, rows, fields) {
  const body = document.querySelector(`#${id}`);
  body.replaceChildren();
  if (!rows.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = fields.length;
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
    body.append(row);
  }
}

async function loadInventory() {
  const [food, fish] = await Promise.all([
    getInventory('food-storage'),
    getInventory('fish'),
  ]);
  renderRows('food-storage-body', food, ['product', 'date-reg', 'ammount_kg']);
  renderRows('fish-body', fish, ['product', 'date_of_reg', 'ammount-kg']);
}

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
