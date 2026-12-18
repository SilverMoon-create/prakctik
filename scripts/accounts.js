import { supabaseUrl } from '../shared/js/supabase.js';

// Authorization uses the caller's JWT and profile, never client-supplied metadata.
export async function createWorkerAccount(token, input, { secret = process.env.SUPABASE_SECRET_KEY, request = fetch } = {}) {
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  if (!token) fail(401, 'Требуется авторизация.');
  if (!secret) fail(503, 'Создание аккаунтов не настроено на сервере.');
  async function api(path, method = 'GET', body, accessToken = token) {
    const response = await request(new URL(path, supabaseUrl), {
      method,
      headers: { apikey: secret, ...(accessToken === secret ? {} : { Authorization: `Bearer ${accessToken}` }), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, data };
  }
  const user = await api('/auth/v1/user');
  if (!user.ok || typeof user.data?.id !== 'string') fail(401, 'Требуется авторизация.');
  const profile = await api(`/rest/v1/worker_profiles?user_id=eq.${encodeURIComponent(user.data.id)}&select=role`);
  if (!profile.ok || !Array.isArray(profile.data) || profile.data.length !== 1 || profile.data[0].role !== 'admin') {
    fail(403, 'Только администратор может создавать аккаунты.');
  }
  const { email, password, role } = input ?? {};
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || typeof password !== 'string' || password.length < 12 || password.length > 128
    || !['cook', 'manager', 'admin'].includes(role)) fail(400, 'Проверьте почту, роль и пароль (12–128 символов).');
  // Secret API keys are sent as apikey, not as a Bearer JWT.
  const created = await api('/auth/v1/admin/users', 'POST', { email, password, email_confirm: true }, secret);
  if (!created.ok || !created.data?.id) fail(400, 'Не удалось создать аккаунт. Проверьте почту и требования к паролю.');
  let assigned;
  try {
    assigned = await api('/rest/v1/worker_profiles', 'POST', { user_id: created.data.id, role }, secret);
  } catch {
    assigned = { ok: false };
  }
  if (!assigned.ok) {
    let rollback;
    try { rollback = await api(`/auth/v1/admin/users/${encodeURIComponent(created.data.id)}`, 'DELETE', undefined, secret); } catch { /* Report incomplete cleanup below. */ }
    if (!rollback?.ok) fail(500, `Роль не назначена. Удалите незавершённый аккаунт ${created.data.id} в Supabase перед повтором.`);
    fail(503, 'Роль не назначена; созданный аккаунт удалён. Проверьте миграцию базы данных.');
  }
  return { email: created.data.email ?? email, role };
}
