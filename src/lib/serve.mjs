// Serves one built page from its ./site folder, plus a sink that records every
// POST/PUT/PATCH the page sends (so the form check can see whether a form really sends).

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize, extname } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json',
};

export async function serveSite(siteDir, extraFiles = {}) {
  const received = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      let body = '';
      req.on('data', d => { body += d; if (body.length > 100_000) req.destroy(); });
      req.on('end', () => {
        received.push({ method: req.method, path: url.pathname, type: req.headers['content-type'] || '', body, at: Date.now() });
        const code = req.method === 'POST' && (url.pathname.startsWith('/api/work-items') || url.pathname.startsWith('/api/accounts')) ? 201 : 200;
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(url.pathname.startsWith('/api/ask') ? '{"ok":true,"answer":"on it"}' : '{"ok":true}');
      });
      return;
    }
    // Brief assets (e.g. factory.json) are served from the site root and /api/... too,
    // since the brief says the data is the response of GET /api/factory.
    const extra = extraFiles[url.pathname];
    if (extra) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(extra); return; }
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(siteDir, rel));
    if (!file.startsWith(normalize(siteDir))) { res.writeHead(403); res.end(); return; }
    try {
      const st = await stat(file);
      const target = st.isDirectory() ? join(file, 'index.html') : file;
      const buf = await readFile(target);
      res.writeHead(200, { 'content-type': TYPES[extname(target).toLowerCase()] || 'application/octet-stream' });
      res.end(req.method === 'HEAD' ? undefined : buf);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/`,
    received,
    close: () => new Promise(r => server.close(r)),
  };
}
