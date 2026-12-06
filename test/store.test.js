import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore, splitStatements, HttpError } from '../lib/store.js';

let dir;
let store;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'feathre-store-'));
  store = createStore(dir);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const params = (query = '') => new URLSearchParams(query);

function rejects(fn, status, pattern) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof HttpError, `expected HttpError, got ${err}`);
    assert.equal(err.status, status);
    if (pattern) assert.match(err.message, pattern);
    return true;
  });
}

function todos() {
  store.createDatabase('app');
  store.createTable('app', {
    name: 'todos',
    columns: [
      { name: 'title', type: 'TEXT', notNull: true },
      { name: 'done', type: 'BOOLEAN', default: 0 },
      { name: 'priority', type: 'INTEGER' },
      { name: 'notes', type: 'TEXT' },
    ],
  });
}

// ── Databases ─────────────────────────────────────────────────────────────

test('creates, lists and deletes databases as files', () => {
  const created = store.createDatabase('my-app');
  assert.equal(created.name, 'my-app');
  assert.equal(created.tables, 0);
  assert.ok(existsSync(join(dir, 'my-app.db')));

  assert.deepEqual(store.databases().map((d) => d.name), ['my-app']);

  store.deleteDatabase('my-app');
  assert.equal(existsSync(join(dir, 'my-app.db')), false);
  assert.equal(existsSync(join(dir, 'my-app.db-wal')), false);
  assert.deepEqual(store.databases(), []);
});

test('rejects bad and duplicate database names', () => {
  rejects(() => store.createDatabase('../escape'), 400);
  rejects(() => store.createDatabase(''), 400);
  rejects(() => store.createDatabase('-leading'), 400);
  rejects(() => store.createDatabase('a'.repeat(65)), 400);
  store.createDatabase('ok_name-1');
  rejects(() => store.createDatabase('ok_name-1'), 409);
});

test('missing databases are 404s, not new files', () => {
  rejects(() => store.tables('nope'), 404);
  assert.equal(existsSync(join(dir, 'nope.db')), false);
  rejects(() => store.deleteDatabase('nope'), 404);
});

test('lists a file that is not a SQLite database so it can be removed', () => {
  writeFileSync(join(dir, 'broken.db'), 'not sqlite at all, just some text that is long enough');
  const listed = store.databases();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].tables, null);
});

// ── Tables and columns ───────────────────────────────────────────────────

test('a table without a key gets an auto-incrementing id', () => {
  todos();
  const table = store.table('app', 'todos');
  assert.equal(table.columns[0].name, 'id');
  assert.equal(table.columns[0].primaryKey, true);
  assert.equal(table.editable, true);
  assert.equal(table.rows, 0);
});

test('keeps a primary key the caller chose', () => {
  store.createDatabase('app');
  store.createTable('app', { name: 'tags', columns: [{ name: 'slug', type: 'TEXT', primaryKey: true }] });
  assert.deepEqual(store.table('app', 'tags').columns.map((c) => c.name), ['slug']);
});

test('rejects bad table definitions', () => {
  store.createDatabase('app');
  rejects(() => store.createTable('app', { name: '' }), 400);
  rejects(() => store.createTable('app', { name: 'sqlite_x' }), 400);
  rejects(() => store.createTable('app', { name: 't', columns: [{ name: 'a', type: 'VARCHAR' }] }), 400, /Unknown column type/);
  rejects(() => store.createTable('app', { name: 't', columns: [{ type: 'TEXT' }] }), 400);
});

test('quotes awkward table and column names safely', () => {
  store.createDatabase('app');
  const name = 'my "odd" table; DROP TABLE x';
  store.createTable('app', { name, columns: [{ name: 'a "b"', type: 'TEXT' }] });
  const row = store.insert('app', name, { 'a "b"': 'hello' });
  assert.equal(row['a "b"'], 'hello');
  assert.equal(store.rows('app', name, params()).total, 1);
});

test('adds and drops columns', () => {
  todos();
  store.addColumn('app', 'todos', { name: 'due', type: 'DATE' });
  assert.ok(store.table('app', 'todos').columns.some((c) => c.name === 'due'));
  store.dropColumn('app', 'todos', 'due');
  assert.ok(!store.table('app', 'todos').columns.some((c) => c.name === 'due'));
});

test('defaults are written as SQL literals', () => {
  store.createDatabase('app');
  store.createTable('app', {
    name: 'd',
    columns: [
      { name: 'label', type: 'TEXT', default: "it's" },
      { name: 'n', type: 'INTEGER', default: 7 },
      { name: 'at', type: 'DATETIME', default: 'CURRENT_TIMESTAMP' },
    ],
  });
  const row = store.insert('app', 'd', {});
  assert.equal(row.label, "it's");
  assert.equal(row.n, 7);
  assert.match(row.at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
});

test('drops tables and views', () => {
  todos();
  store.query('app', { sql: 'CREATE VIEW open_todos AS SELECT * FROM todos WHERE done = 0' });
  assert.equal(store.table('app', 'open_todos').kind, 'view');
  assert.equal(store.table('app', 'open_todos').editable, false);
  store.dropTable('app', 'open_todos');
  store.dropTable('app', 'todos');
  assert.deepEqual(store.tables('app'), []);
});

// ── Rows ─────────────────────────────────────────────────────────────────

test('inserts, reads, updates and deletes rows', () => {
  todos();
  const row = store.insert('app', 'todos', { title: 'Write tests', priority: 2 });
  assert.equal(row.id, 1);
  assert.equal(row.done, 0);

  assert.equal(store.row('app', 'todos', '1').title, 'Write tests');

  const updated = store.update('app', 'todos', '1', { done: true });
  assert.equal(updated.done, 1);

  assert.deepEqual(store.remove('app', 'todos', '1'), { deleted: 1 });
  rejects(() => store.row('app', 'todos', '1'), 404);
  rejects(() => store.remove('app', 'todos', '1'), 404);
  rejects(() => store.update('app', 'todos', '1', { done: 1 }), 404);
});

test('inserting many rows is all or nothing', () => {
  todos();
  const rows = store.insert('app', 'todos', [{ title: 'a' }, { title: 'b' }]);
  assert.equal(rows.length, 2);
  assert.throws(() => store.insert('app', 'todos', [{ title: 'c' }, { title: null }]));
  assert.equal(store.rows('app', 'todos', params()).total, 2);
});

test('rejects unknown columns and bad ids', () => {
  todos();
  rejects(() => store.insert('app', 'todos', { nope: 1 }), 400, /Unknown column/);
  rejects(() => store.insert('app', 'todos', []), 400);
  rejects(() => store.insert('app', 'todos', 'text'), 400);
  rejects(() => store.update('app', 'todos', '1', {}), 400);
  rejects(() => store.row('app', 'todos', 'abc'), 400);
  rejects(() => store.row('app', 'todos', '1 OR 1=1'), 400);
});

test('stores JSON objects as text and blobs as base64', () => {
  store.createDatabase('app');
  store.createTable('app', { name: 'files', columns: [{ name: 'meta', type: 'JSON' }, { name: 'body', type: 'BLOB' }] });
  const blob = Buffer.from([0, 1, 2, 255]).toString('base64');
  const row = store.insert('app', 'files', { meta: { a: [1, 2] }, body: { $blob: blob } });
  assert.equal(row.meta, '{"a":[1,2]}');
  assert.deepEqual(row.body, { $blob: blob });
});

test('lists rows with filters, search, order and paging', () => {
  todos();
  store.insert('app', 'todos', [
    { title: 'Draft the post', priority: 1, done: 0 },
    { title: 'Ship the draft', priority: 3, done: 1 },
    { title: 'Buy milk', priority: 5, done: 0, notes: 'oat' },
    { title: '100% done', priority: 2, done: 1 },
  ]);
  const titles = (q) => store.rows('app', 'todos', params(q)).rows.map((r) => r.title);

  assert.deepEqual(titles('done=1'), ['Ship the draft', '100% done']);
  assert.deepEqual(titles('done=eq.0'), ['Draft the post', 'Buy milk']);
  assert.deepEqual(titles('priority=gte.3'), ['Ship the draft', 'Buy milk']);
  assert.deepEqual(titles('priority=lt.2'), ['Draft the post']);
  assert.deepEqual(titles('priority=neq.5&done=0'), ['Draft the post']);
  assert.deepEqual(titles('title=like.%25draft%25'), ['Draft the post', 'Ship the draft']);
  assert.deepEqual(titles('notes=is.null&done=0'), ['Draft the post']);
  assert.deepEqual(titles('notes=is.not.null'), ['Buy milk']);
  assert.deepEqual(titles('search=draft'), ['Draft the post', 'Ship the draft']);
  assert.deepEqual(titles('search=%25'), ['100% done'], 'search treats % literally');
  assert.deepEqual(titles('order=priority.desc&limit=2'), ['Buy milk', 'Ship the draft']);
  assert.deepEqual(titles('order=priority&limit=2&offset=1'), ['100% done', 'Ship the draft']);

  const page = store.rows('app', 'todos', params('limit=1'));
  assert.equal(page.total, 4);
  assert.equal(page.rows.length, 1);
  assert.deepEqual(page.rowids, [1]);
});

test('clamps the page size to 1,000 rows', () => {
  todos();
  assert.equal(store.rows('app', 'todos', params('limit=5000')).limit, 1000);
  assert.equal(store.rows('app', 'todos', params('limit=-3')).limit, 1);
});

test('rejects unknown filter and order columns', () => {
  todos();
  rejects(() => store.rows('app', 'todos', params('nope=1')), 400);
  rejects(() => store.rows('app', 'todos', params('order=nope.desc')), 400);
  rejects(() => store.rows('app', 'todos', params('notes=is.empty')), 400);
});

test('tables without rowid are listed but not addressed by id', () => {
  store.createDatabase('app');
  store.query('app', { sql: 'CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID' });
  store.query('app', { sql: "INSERT INTO kv VALUES ('a', '1')" });
  assert.equal(store.table('app', 'kv').editable, false);
  assert.equal(store.rows('app', 'kv', params()).rows[0].k, 'a');
  rejects(() => store.row('app', 'kv', '1'), 400);
});

// ── SQL ──────────────────────────────────────────────────────────────────

test('runs a query with positional and named parameters', () => {
  todos();
  store.insert('app', 'todos', [{ title: 'a', priority: 1 }, { title: 'b', priority: 9 }]);
  const positional = store.query('app', { sql: 'SELECT title FROM todos WHERE priority > ?', params: [5] });
  assert.deepEqual(positional.rows, [{ title: 'b' }]);
  const named = store.query('app', { sql: 'SELECT title FROM todos WHERE priority < :p', params: { p: 5 } });
  assert.deepEqual(named.rows, [{ title: 'a' }]);
  const arrays = store.query('app', { sql: 'SELECT id, title FROM todos ORDER BY id', arrays: true });
  assert.deepEqual(arrays.rows, [[1, 'a'], [2, 'b']]);
});

test('a script runs as one transaction: one failure undoes it all', () => {
  store.createDatabase('bank');
  store.query('bank', {
    sql: 'CREATE TABLE accounts (id INTEGER PRIMARY KEY, balance INTEGER); INSERT INTO accounts VALUES (1, 100), (2, 20);',
  });
  assert.throws(
    () =>
      store.query('bank', {
        sql: 'UPDATE accounts SET balance = balance - 50 WHERE id = 1; UPDATE accounts SET balance = balance + 50 WHERE id = 2; UPDATE acounts SET x = 1;',
      }),
    (err) => err.status === 400 && /^Statement 3: no such table: acounts/.test(err.message),
  );
  const { rows } = store.query('bank', { sql: 'SELECT balance FROM accounts ORDER BY id' });
  assert.deepEqual(rows.map((r) => r.balance), [100, 20]);
});

test('reports changes and statement counts', () => {
  todos();
  const result = store.query('app', { sql: "INSERT INTO todos (title) VALUES ('a'); INSERT INTO todos (title) VALUES ('b');" });
  assert.equal(result.changes, 2);
  assert.equal(result.statements, 2);
});

test('respects scripts that manage their own transaction', () => {
  todos();
  store.query('app', { sql: "BEGIN; INSERT INTO todos (title) VALUES ('a'); COMMIT;" });
  assert.equal(store.rows('app', 'todos', params()).total, 1);
});

test('rolls back a transaction left open', () => {
  todos();
  assert.throws(() => store.query('app', { sql: "BEGIN; INSERT INTO todos (title) VALUES ('a');" }), /left open/);
  assert.equal(store.rows('app', 'todos', params()).total, 0);
  // The connection is usable afterwards.
  store.insert('app', 'todos', { title: 'b' });
  assert.equal(store.rows('app', 'todos', params()).total, 1);
});

test('rejects empty queries and parameters with several statements', () => {
  store.createDatabase('app');
  rejects(() => store.query('app', {}), 400);
  rejects(() => store.query('app', { sql: '  -- only a comment' }), 400);
  rejects(() => store.query('app', { sql: 'SELECT ?; SELECT ?', params: [1] }), 400);
});

test('splits statements around strings, comments and triggers', () => {
  assert.deepEqual(splitStatements("SELECT 'a;b'; SELECT 2"), ["SELECT 'a;b'", 'SELECT 2']);
  assert.deepEqual(splitStatements('SELECT 1; -- a; comment\nSELECT 2;'), ['SELECT 1', '-- a; comment\nSELECT 2']);
  assert.deepEqual(splitStatements('SELECT 1; /* x; y */'), ['SELECT 1']);
  const trigger = 'CREATE TRIGGER t AFTER INSERT ON a BEGIN UPDATE b SET n = n + 1; DELETE FROM c; END';
  assert.deepEqual(splitStatements(`${trigger}; SELECT 1`), [trigger, 'SELECT 1']);
});

test('creates a trigger from a script', () => {
  store.createDatabase('app');
  store.query('app', {
    sql: `CREATE TABLE a (id INTEGER PRIMARY KEY);
          CREATE TABLE log (n INTEGER);
          INSERT INTO log VALUES (0);
          CREATE TRIGGER bump AFTER INSERT ON a BEGIN UPDATE log SET n = n + 1; END;
          INSERT INTO a DEFAULT VALUES;`,
  });
  assert.equal(store.query('app', { sql: 'SELECT n FROM log' }).rows[0].n, 1);
});

test('data survives closing and reopening the store', () => {
  todos();
  store.insert('app', 'todos', { title: 'kept' });
  store.close();
  store = createStore(dir);
  assert.equal(store.rows('app', 'todos', params()).rows[0].title, 'kept');
});
