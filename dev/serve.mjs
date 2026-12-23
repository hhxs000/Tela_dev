// Dev static server for the panel: serves dist/ui/panel.html with no caching.
// Usage: node dev/serve.mjs [port]   (default 17898)  →  http://127.0.0.1:17898/?mock=1
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const port = Number(process.argv[2] ?? 17898);

createServer(async (req, res) => {
  try {
    const html = await readFile(join(root, 'dist/ui/panel.html'));
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(html);
  } catch {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('dist/ui/panel.html not found — run `npm run build` first');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`storydesk panel (static): http://127.0.0.1:${port}/?mock=1`);
});
