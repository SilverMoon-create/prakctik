import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const port = Number(process.env.PORT ?? 5173);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error('PORT должен быть целым числом от 0 до 65535.');
  process.exit(1);
}

const server = createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' });
    response.end();
    return;
  }

  let path;
  try {
    path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  } catch {
    response.writeHead(400);
    response.end();
    return;
  }
  if (path === '/') path = '/index.html';

  // Раздаём только сайт, не исходное задание, документацию или файлы разработки.
  if (!/^\/(index\.html|menu\.html|story\.html|visit\.html|styles\.css|app\.js|assets\/[a-z]+\.(webp|svg))$/.test(path)) {
    response.writeHead(404);
    response.end();
    return;
  }

  try {
    const content = await readFile(new URL(path.slice(1), root));
    const extension = path.slice(path.lastIndexOf('.'));
    response.writeHead(200, {
      'Content-Type': types[extension],
      'Content-Length': content.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(request.method === 'HEAD' ? undefined : content);
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500);
    response.end();
  }
});

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE'
    ? `Порт ${port} уже занят. Остановите другой сервер или задайте PORT.`
    : `Не удалось запустить сервер: ${error.message}`);
  process.exit(1);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Открыть: http://127.0.0.1:${server.address().port}`);
  console.log('Для остановки нажмите Ctrl+C.');
});
