import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';

/**
 * Minimal stand-in for GitHub Pages serving `dist/` as a project site at
 * `/<site>/` (default `/cadence/`):
 *  - existing files are served with 200;
 *  - a directory without a trailing slash answers 301 to the slashed URL;
 *  - a directory serves its index.html;
 *  - anything else under the site answers 404 with the SITE-ROOT 404.html
 *    (GitHub Pages ignores 404.html files in sub-folders);
 *  - `setOffline(true)` drops every connection, so the browser sees a network
 *    error the way it does without connectivity.
 * Responses carry `Cache-Control: no-cache` so the browser HTTP cache never
 * hides what the service worker does (GitHub Pages uses max-age=600).
 */

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

export type PagesServer = {
  origin: string;
  sitePath: string;
  setOffline(offline: boolean): void;
  close(): Promise<void>;
};

export async function startPagesServer(opts: { root: string; sitePath?: string }): Promise<PagesServer> {
  const root = normalize(opts.root);
  const sitePath = opts.sitePath ?? '/cadence/';
  const notFoundFile = join(root, '404.html');
  let offline = false;
  const sockets = new Set<Socket>();

  const server: Server = createServer((req, res) => {
    if (offline) {
      req.socket.destroy();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    const send404 = () => {
      res.statusCode = 404;
      res.setHeader('Cache-Control', 'no-cache');
      if (existsSync(notFoundFile)) {
        res.setHeader('Content-Type', CONTENT_TYPES['.html']);
        createReadStream(notFoundFile).pipe(res);
      } else {
        res.setHeader('Content-Type', CONTENT_TYPES['.txt']);
        res.end('404 Not Found');
      }
    };

    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      send404();
      return;
    }
    if (pathname + '/' === sitePath) {
      res.writeHead(301, { Location: sitePath + url.search });
      res.end();
      return;
    }
    if (!pathname.startsWith(sitePath)) {
      // Outside the project site: GitHub's own page, not ours.
      res.writeHead(404, { 'Content-Type': CONTENT_TYPES['.txt'] });
      res.end('404 Not Found (outside the site)');
      return;
    }
    const filePath = normalize(join(root, pathname.slice(sitePath.length)));
    if (filePath !== root && !filePath.startsWith(root + sep)) {
      send404();
      return;
    }
    let target = filePath;
    if (existsSync(target) && statSync(target).isDirectory()) {
      if (!pathname.endsWith('/')) {
        res.writeHead(301, { Location: url.pathname + '/' + url.search });
        res.end();
        return;
      }
      target = join(target, 'index.html');
    }
    if (!existsSync(target) || !statSync(target).isFile()) {
      send404();
      return;
    }
    res.statusCode = 200;
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Type', CONTENT_TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream');
    createReadStream(target).pipe(res);
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    origin: `http://127.0.0.1:${port}`,
    sitePath,
    setOffline(next: boolean) {
      offline = next;
      if (next) for (const s of sockets) s.destroy();
    },
    close() {
      for (const s of sockets) s.destroy();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
