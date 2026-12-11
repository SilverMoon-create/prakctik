import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { before, after } from 'node:test';

let fixture;
let entry;
let server;
let baseURL;

before(async () => {
  fixture = await mkdtemp(join(tmpdir(), 'marea проверка '));
  for (const path of ['scripts', 'index.html', 'menu.html', 'story.html', 'visit.html', 'styles.css', 'app.js', 'assets', 'README.md', 'package.json']) {
    await cp(new URL(`../${path}`, import.meta.url), join(fixture, path), { recursive: true });
  }
  entry = join(fixture, 'scripts', 'serve.js');
  server = spawn(process.execPath, [entry], {
    cwd: tmpdir(),
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  baseURL = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => {
      server.kill();
      reject(new Error('Сервер не запустился за 10 секунд.'));
    }, 10_000);
    server.once('error', (error) => { clearTimeout(timer); reject(error); });
    server.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Сервер завершился с кодом ${code}: ${output}`));
    });
    server.stderr.on('data', (data) => { output += data; });
    server.stdout.on('data', (data) => {
      output += data;
      const url = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (url) { clearTimeout(timer); resolve(url); }
    });
  });
});

after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  if (fixture) await rm(fixture, { recursive: true, force: true });
});

test('сервер работает из папки с пробелами и кириллицей независимо от рабочего каталога', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const paths = new Set(['/', '/index.html', '/menu.html', '/story.html', '/visit.html']);
  for (const [, path] of html.matchAll(/(?:src|href)="([^"#]+)"/g)) paths.add(`/${path}`);
  for (const path of paths) {
    const response = await fetch(`${baseURL}${path}`);
    assert.equal(response.status, 200, path);
    const file = path === '/' ? '/index.html' : path;
    const expected = await readFile(new URL(`..${file}`, import.meta.url));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected, path);
  }
});

test('сервер возвращает MIME-типы, UTF-8, HEAD и ссылки с параметрами', async () => {
  for (const [path, type] of [
    ['index.html', 'text/html; charset=utf-8'],
    ['styles.css', 'text/css; charset=utf-8'],
    ['app.js', 'text/javascript; charset=utf-8'],
    ['assets/favicon.svg', 'image/svg+xml'],
    ['assets/coast.webp', 'image/webp'],
  ]) {
    const get = await fetch(`${baseURL}/${path}?v=1`);
    assert.equal(get.status, 200);
    assert.equal(get.headers.get('content-type'), type);
    assert.equal(get.headers.get('x-content-type-options'), 'nosniff');
    const head = await fetch(`${baseURL}/${path}`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), get.headers.get('content-length'));
    assert.equal(await head.text(), '');
  }
  const home = await fetch(`${baseURL}/`);
  assert.match(await home.text(), /Свежесть/);
});

test('сервер не раскрывает приватные файлы, каталоги и пути вне сайта', async () => {
  for (const path of [
    '/README.md', '/package.json', '/Practice2026_2.pdf', '/.git/config',
    '/docs/REQUIREMENTS.md', '/assets/README.md', '/scripts/serve.js',
    '/node_modules/playwright/package.json', '/missing.html', '/assets/missing.webp',
    '/assets/', '/%2e%2e/package.json', '/assets/%2e%2e/package.json',
    '/assets%2f..%2fpackage.json', '/assets%5c..%5cpackage.json',
  ]) {
    const response = await fetch(`${baseURL}${path}`);
    assert.equal(response.status, 404, path);
  }
  const invalid = await fetch(`${baseURL}/%ZZ`);
  assert.equal(invalid.status, 400);
  const post = await fetch(`${baseURL}/`, { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
});

test('некорректный или занятый порт даёт понятную ошибку', () => {
  for (const port of ['abc', '-1', '65536', '1.5', new URL(baseURL).port]) {
    const result = spawnSync(process.execPath, [entry], {
      env: { ...process.env, PORT: port },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /PORT должен быть|уже занят/);
  }
});
