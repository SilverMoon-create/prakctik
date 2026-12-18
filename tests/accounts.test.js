import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkerAccount } from '../scripts/accounts.js';

const input = { email: 'worker@example.test', password: 'safe-test-password', role: 'cook' };
function mock(role = 'admin', profileStatus = 201, rollbackStatus = 200) {
  const calls = [];
  const request = async (url, options) => {
    calls.push({ path: url.pathname, options });
    let status = 200;
    let data;
    if (url.pathname === '/auth/v1/user') data = { id: 'caller', user_metadata: { role: 'admin' } };
    else if (url.pathname === '/rest/v1/worker_profiles' && options.method === 'GET') data = [{ role }];
    else if (url.pathname === '/auth/v1/admin/users') { status = 201; data = { id: 'new-user', email: input.email }; }
    else if (options.method === 'DELETE') { status = rollbackStatus; data = {}; }
    else { status = profileStatus; data = {}; }
    return { ok: status < 400, status, json: async () => data };
  };
  return { calls, request, secret: 'server-secret' };
}
test('account creation rejects missing auth, missing configuration and non-admin roles', async () => {
  await assert.rejects(createWorkerAccount(null, input, mock()), { status: 401 });
  await assert.rejects(createWorkerAccount('jwt', input, { secret: '' }), { status: 503 });
  for (const role of ['cook', 'manager', null]) {
    const setup = mock(role);
    await assert.rejects(createWorkerAccount('jwt', input, setup), { status: 403 });
    assert.equal(setup.calls.length, 2);
  }
});
test('admin creates an account and trusted profile, without returning credentials', async () => {
  const setup = mock();
  assert.deepEqual(await createWorkerAccount('caller-jwt', input, setup), { email: input.email, role: 'cook' });
  assert.equal(setup.calls[0].options.headers.Authorization, 'Bearer caller-jwt');
  assert.equal(setup.calls[2].options.headers.apikey, 'server-secret');
  assert.equal(setup.calls[2].options.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(setup.calls[3].options.body), { user_id: 'new-user', role: 'cook' });
});
test('invalid account input never reaches admin creation', async () => {
  for (const change of [{ email: 'bad' }, { password: 'short' }, { role: 'owner' }]) {
    const setup = mock();
    await assert.rejects(createWorkerAccount('jwt', { ...input, ...change }, setup), { status: 400 });
    assert.equal(setup.calls.length, 2);
  }
});
test('failed profile creation deletes the orphan account and reports failed cleanup', async () => {
  const setup = mock('admin', 403);
  await assert.rejects(createWorkerAccount('jwt', input, setup), { status: 503 });
  assert.equal(setup.calls.at(-1).options.method, 'DELETE');
  await assert.rejects(createWorkerAccount('jwt', input, mock('admin', 403, 500)), /new-user/);
});
