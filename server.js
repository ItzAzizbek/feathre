#!/usr/bin/env node
// Feathre: a small local database service. Zero dependencies, SQLite underneath.
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createStore, HttpError } from './lib/store.js';

const VERSION = '0.1.0';
const root = dirname(fileURLToPath(import.meta.url));
const publicDir = join(root, 'public');

const { values: flags } = parseArgs({
  options: { port: { type: 'string', short: 'p' }, data: { type: 'string', short: 'd' } },
});
// An empty environment variable counts as not set.
const port = Number(flags.port || process.env.FEATHRE_PORT || process.env.PORT || 4477);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`"${flags.port || process.env.FEATHRE_PORT || process.env.PORT}" is not a port. Use a number from 1 to 65535.`);
  process.exit(1);
}
// Databases live in ~/.feathre/data, outside the install folder, so npx and
// global installs keep them. A checkout that already has a data/ folder keeps using it.
const localData = join(root, 'data');
const defaultData = existsSync(localData) ? localData : join(homedir(), '.feathre', 'data');
const dataDir = resolve(flags.data || process.env.FEATHRE_DATA || defaultData);
const extraOrigins = (process.env.FEATHRE_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

const store = createStore(dataDir);

// ── Routes ────────────────────────────────────────────────────────────────

const routes = [];
function on(method, pattern, handler, status = 200) {
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}/?$`);
  routes.push({ method, re, handler, status });
}

const T = '/api/db/:db/tables/:table';

on('GET', '/api/info', () => ({ name: 'feathre', version: VERSION, port, dataDir }));
on('GET', '/api/db', () => store.databases());
on('POST', '/api/db', ({ body }) => store.createDatabase(body?.name), 201);
on('DELETE', '/api/db/:db', ({ p }) => store.deleteDatabase(p.db));
on('POST', '/api/db/:db/query', ({ p, body }) => store.query(p.db, body));

on('GET', '/api/db/:db/tables', ({ p }) => store.tables(p.db));
on('POST', '/api/db/:db/tables', ({ p, body }) => store.createTable(p.db, body), 201);
on('GET', T, ({ p }) => store.table(p.db, p.table));
on('DELETE', T, ({ p }) => store.dropTable(p.db, p.table));
on('POST', `${T}/columns`, ({ p, body }) => store.addColumn(p.db, p.table, body), 201);
on('DELETE', `${T}/columns/:column`, ({ p }) => store.dropColumn(p.db, p.table, p.column));

on('GET', `${T}/rows`, ({ p, query }) => store.rows(p.db, p.table, query));
on('POST', `${T}/rows`, ({ p, body }) => store.insert(p.db, p.table, body), 201);
on('GET', `${T}/rows/:id`, ({ p }) => store.row(p.db, p.table, p.id));
on('PATCH', `${T}/rows/:id`, ({ p, body }) => store.update(p.db, p.table, p.id, body));
on('DELETE', `${T}/rows/:id`, ({ p }) => store.remove(p.db, p.table, p.id));

// ── HTTP plumbing ─────────────────────────────────────────────────────────

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

// Only this machine may talk to Feathre: requests must be addressed to localhost,
// and browser requests must come from a page served from localhost.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

function originAllowed(origin) {
  if (extraOrigins.includes('*') || extraOrigins.includes(origin)) return true;
  try {
    const { hostname } = new URL(origin);
    return ['localhost', '127.0.0.1', '[::1]'].includes(hostname) || hostname.endsWith('.localhost');
  } catch {
    return false;
  }
}

function readBody(req) {
  return new Promise((done, fail) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 10 * 1024 * 1024) {
        fail(new HttpError(413, 'Request bodies can be at most 10 MB.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', fail);
    req.on('end', () => {
      if (!size) return done(undefined);
      try {
        done(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        fail(new HttpError(400, 'The request body is not valid JSON.'));
      }
    });
  });
}

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function serveStatic(pathname, res) {
  const file = resolve(publicDir, pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1)));
  if (!file.startsWith(publicDir + sep)) throw new HttpError(404, 'Not found.');
  let content;
  try {
    content = await readFile(file);
  } catch {
    throw new HttpError(404, 'Not found.');
  }
  res.writeHead(200, {
    'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  res.end(content);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const origin = req.headers.origin;

    if (!LOCAL_HOST.test(req.headers.host ?? '')) {
      throw new HttpError(403, 'Feathre only answers requests addressed to localhost.');
    }
    if (origin) {
      if (!originAllowed(origin)) {
        throw new HttpError(403, `Origin ${origin} is not allowed. Add it to FEATHRE_ORIGINS to permit it.`);
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }

    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
      await serveStatic(url.pathname, res);
      return;
    }

    const matches = routes.filter((r) => r.re.test(url.pathname));
    const route = matches.find((r) => r.method === req.method);
    if (!route) throw new HttpError(matches.length ? 405 : 404, matches.length ? 'Method not allowed.' : 'Not found.');

    const p = {};
    for (const [key, value] of Object.entries(route.re.exec(url.pathname).groups ?? {})) {
      p[key] = decodeURIComponent(value);
    }
    const body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await readBody(req) : undefined;
    send(res, route.status, await route.handler({ p, body, query: url.searchParams }));
  } catch (err) {
    if (res.headersSent) return res.end();
    if (err instanceof HttpError) return send(res, err.status, { error: err.message });
    if (err?.code === 'ERR_SQLITE_ERROR' || err instanceof URIError) return send(res, 400, { error: err.message });
    console.error(err);
    send(res, 500, { error: 'Something went wrong inside Feathre. Check the server log.' });
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Start Feathre on another one with --port.`);
  } else {
    console.error(err.message);
  }
  process.exit(1);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`\n  Feathre ${VERSION}\n  Dashboard  http://localhost:${port}\n  Data       ${dataDir}\n`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    store.close();
    process.exit(0);
  });
}
