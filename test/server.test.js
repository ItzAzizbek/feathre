import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from '../public/client.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function freePort() {
  return new Promise((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });
}

/** Start server.js and resolve once it prints its banner. */
function start(script, args, env = {}) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      if (out.includes('Dashboard')) done({ child, out: () => out });
    });
    child.stderr.on('data', (chunk) => (out += chunk));
    child.on('exit', (code) => fail(new Error(`server exited with ${code}: ${out}`)));
  });
}

function stop(child) {
  return new Promise((done) => {
    child.removeAllListeners('exit');
    child.on('exit', done);
    child.kill('SIGTERM');
  });
}

/** Raw HTTP request, so the Host header can be set. */
function raw(port, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', fail);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

let port;
let base;
let dataDir;
let server;

before(async () => {
  port = await freePort();
  base = `http://localhost:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), 'feathre-http-'));
  server = await start(join(root, 'server.js'), ['--port', String(port), '--data', dataDir]);
});

after(async () => {
  await stop(server.child);
  rmSync(dataDir, { recursive: true, force: true });
});

const api = async (method, path, body) => {
  const res = await fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
};

test('prints where it is and answers /api/info', async () => {
  assert.match(server.out(), new RegExp(`Dashboard  http://localhost:${port}`));
  const { status, data } = await api('GET', '/api/info');
  assert.equal(status, 200);
  assert.equal(data.name, 'feathre');
  assert.equal(data.dataDir, dataDir);
});

test('the README walkthrough works over HTTP', async () => {
  assert.equal((await api('POST', '/api/db', { name: 'shop' })).status, 201);
  const table = await api('POST', '/api/db/shop/tables', {
    name: 'items',
    columns: [{ name: 'title', type: 'TEXT', notNull: true }, { name: 'price', type: 'REAL' }],
  });
  assert.equal(table.status, 201);

  const inserted = await api('POST', '/api/db/shop/tables/items/rows', [{ title: 'Pen', price: 1.5 }, { title: 'Desk', price: 120 }]);
  assert.equal(inserted.status, 201);
  assert.equal(inserted.data.length, 2);

  const cheap = await api('GET', '/api/db/shop/tables/items/rows?price=lt.10');
  assert.deepEqual(cheap.data.rows.map((r) => r.title), ['Pen']);

  assert.equal((await api('PATCH', '/api/db/shop/tables/items/rows/1', { price: 2 })).data.price, 2);
  assert.equal((await api('GET', '/api/db/shop/tables/items/rows/1')).data.price, 2);
  assert.equal((await api('DELETE', '/api/db/shop/tables/items/rows/2')).status, 200);

  const query = await api('POST', '/api/db/shop/query', { sql: 'SELECT count(*) AS n FROM items' });
  assert.equal(query.data.rows[0].n, 1);

  assert.equal((await api('DELETE', '/api/db/shop/tables/items')).status, 200);
  assert.equal((await api('DELETE', '/api/db/shop')).status, 200);
});

test('the JavaScript client works against the server', async () => {
  await api('POST', '/api/db', { name: 'client' });
  const db = connect('client', { url: base });
  await db.query('CREATE TABLE todos (id INTEGER PRIMARY KEY, title TEXT, done INTEGER DEFAULT 0)');
  const todos = db.table('todos');
  const row = await todos.insert({ title: 'Hello' });
  await todos.update(row.id, { done: 1 });
  const { rows, total } = await todos.list({ where: { done: 1 }, order: 'id.desc', limit: 20 });
  assert.equal(total, 1);
  assert.equal(rows[0].title, 'Hello');
  assert.equal((await todos.get(row.id)).done, 1);
  await todos.delete(row.id);
  const counted = await db.query('SELECT count(*) AS n FROM todos WHERE done = ?', [1]);
  assert.equal(counted.rows[0].n, 0);
  await assert.rejects(() => todos.get(99), /No row 99/);
});

test('errors come back as JSON with the right status', async () => {
  assert.equal((await api('GET', '/api/db/missing/tables')).status, 404);
  assert.equal((await api('GET', '/api/nothing')).status, 404);
  assert.equal((await api('PUT', '/api/db')).status, 405);
  const bad = await raw(port, {
    method: 'POST',
    path: '/api/db',
    headers: { Host: `localhost:${port}`, 'Content-Type': 'application/json' },
    body: '{nope',
  });
  assert.equal(bad.status, 400);
  assert.match(JSON.parse(bad.text).error, /not valid JSON/);
  const sql = await api('POST', '/api/db', { name: 'errs' });
  assert.equal(sql.status, 201);
  const broken = await api('POST', '/api/db/errs/query', { sql: 'SELEC 1' });
  assert.equal(broken.status, 400);
  assert.match(broken.data.error, /syntax error/);
});

test('only answers requests addressed to localhost', async () => {
  const res = await raw(port, { path: '/api/info', headers: { Host: 'evil.example' } });
  assert.equal(res.status, 403);
  const ok = await raw(port, { path: '/api/info', headers: { Host: `127.0.0.1:${port}` } });
  assert.equal(ok.status, 200);
});

test('accepts localhost pages and refuses other origins', async () => {
  const host = `localhost:${port}`;
  const local = await raw(port, { path: '/api/db', headers: { Host: host, Origin: 'http://localhost:5173' } });
  assert.equal(local.status, 200);
  assert.equal(local.headers['access-control-allow-origin'], 'http://localhost:5173');

  const sub = await raw(port, { path: '/api/db', headers: { Host: host, Origin: 'http://app.localhost:3000' } });
  assert.equal(sub.status, 200);

  const remote = await raw(port, { path: '/api/db', headers: { Host: host, Origin: 'https://example.com' } });
  assert.equal(remote.status, 403);

  // A simple cross-site form post is refused before it touches anything.
  const form = await raw(port, {
    method: 'POST',
    path: '/api/db',
    headers: { Host: host, Origin: 'https://example.com', 'Content-Type': 'text/plain' },
    body: '{"name":"csrf"}',
  });
  assert.equal(form.status, 403);
  assert.equal(existsSync(join(dataDir, 'csrf.db')), false);

  const preflight = await raw(port, {
    method: 'OPTIONS',
    path: '/api/db',
    headers: { Host: host, Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(preflight.status, 204);
});

test('serves the dashboard and nothing outside public/', async () => {
  const page = await raw(port, { path: '/', headers: { Host: `localhost:${port}` } });
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /text\/html/);
  const client = await raw(port, { path: '/client.js', headers: { Host: `localhost:${port}` } });
  assert.equal(client.status, 200);
  for (const path of ['/../server.js', '/%2e%2e/server.js', '/..%2fserver.js', '/%2e%2e%2fpackage.json']) {
    const res = await raw(port, { path, headers: { Host: `localhost:${port}` } });
    assert.equal(res.status, 404, path);
  }
  const malformed = await raw(port, { path: '/%E0%A4%A', headers: { Host: `localhost:${port}` } });
  assert.equal(malformed.status, 400);
});

test('an installed copy keeps its databases in ~/.feathre/data', async () => {
  const install = mkdtempSync(join(tmpdir(), 'feathre-install-'));
  const home = mkdtempSync(join(tmpdir(), 'feathre-home-'));
  for (const part of ['server.js', 'lib', 'public']) cpSync(join(root, part), join(install, part), { recursive: true });
  const installedPort = await freePort();
  const copy = await start(join(install, 'server.js'), ['--port', String(installedPort)], { HOME: home, FEATHRE_DATA: '' });
  try {
    const expected = join(home, '.feathre', 'data');
    assert.match(copy.out(), new RegExp(`Data       ${expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    const res = await fetch(`http://localhost:${installedPort}/api/db`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'kept' }),
    });
    assert.equal(res.status, 201);
    assert.ok(existsSync(join(expected, 'kept.db')));
    assert.equal(existsSync(join(install, 'data')), false);
  } finally {
    await stop(copy.child);
    rmSync(install, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
