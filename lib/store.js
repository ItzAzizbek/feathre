// Feathre's storage layer: every database is one SQLite file in the data directory.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const TYPES = ['TEXT', 'INTEGER', 'REAL', 'BOOLEAN', 'DATE', 'DATETIME', 'JSON', 'NUMERIC', 'BLOB'];

const DB_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const RESERVED = new Set(['limit', 'offset', 'order', 'search']);
const OPS = { eq: '=', neq: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'LIKE' };
const MANAGES_TRANSACTION = /^(BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE|PRAGMA|VACUUM|ATTACH|DETACH)\b/i;

const q = (id) => `"${String(id).replaceAll('"', '""')}"`;
const stripComments = (sql) => sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '');

/** Split a script into statements, respecting strings, comments and trigger bodies. */
export function splitStatements(sql) {
  const out = [];
  let start = 0;
  let i = 0;
  const push = (end) => {
    const text = sql.slice(start, end);
    if (stripComments(text).trim()) out.push(text.trim());
    start = end + 1;
  };
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      i++;
      while (i < sql.length && sql[i] !== ch) i++;
    } else if (ch === '[') {
      while (i < sql.length && sql[i] !== ']') i++;
    } else if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
    } else if (ch === '/' && sql[i + 1] === '*') {
      i = sql.indexOf('*/', i + 2);
      if (i === -1) i = sql.length;
      else i++;
    } else if (ch === ';') {
      const text = stripComments(sql.slice(start, i));
      const inTrigger = /^\s*CREATE\s+(TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i.test(text) && !/\bEND\s*$/i.test(text);
      if (!inTrigger) push(i);
    }
    i++;
  }
  push(sql.length);
  return out;
}

/** JSON value -> SQLite value. */
function bind(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : value;
  if (typeof value === 'string') return value;
  if (typeof value.$blob === 'string' && Object.keys(value).length === 1) return Buffer.from(value.$blob, 'base64');
  return JSON.stringify(value);
}

/** SQLite value -> JSON value. */
function encode(value) {
  if (value instanceof Uint8Array) return { $blob: Buffer.from(value).toString('base64') };
  if (typeof value === 'bigint') return value.toString();
  return value;
}

function encodeRow(row) {
  const out = {};
  for (const key in row) out[key] = encode(row[key]);
  return out;
}

function literal(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  const text = String(value).trim();
  if (/^(CURRENT_TIMESTAMP|CURRENT_DATE|CURRENT_TIME|NULL|TRUE|FALSE)$/i.test(text)) return text.toUpperCase();
  if (/^-?\d+(\.\d+)?$/.test(text)) return text;
  return `'${text.replaceAll("'", "''")}'`;
}

function columnSql(column, { allowKey = true } = {}) {
  const name = typeof column?.name === 'string' ? column.name.trim() : '';
  if (!name) throw new HttpError(400, 'Every column needs a name.');
  const type = String(column.type || 'TEXT').toUpperCase();
  if (!TYPES.includes(type)) {
    throw new HttpError(400, `Unknown column type "${column.type}". Use one of: ${TYPES.join(', ')}.`);
  }
  let sql = `${q(name)} ${type}`;
  if (column.primaryKey && allowKey) sql += type === 'INTEGER' ? ' PRIMARY KEY AUTOINCREMENT' : ' PRIMARY KEY';
  if (column.notNull) sql += ' NOT NULL';
  if (column.unique && allowKey) sql += ' UNIQUE';
  if (column.default !== undefined && column.default !== null && column.default !== '') {
    sql += ` DEFAULT ${literal(column.default)}`;
  }
  return sql;
}

function tableName(name) {
  const text = typeof name === 'string' ? name.trim() : '';
  if (!text) throw new HttpError(400, 'The table needs a name.');
  if (text.length > 128) throw new HttpError(400, 'Table names can be at most 128 characters.');
  if (/^sqlite_/i.test(text)) throw new HttpError(400, 'Table names can’t start with "sqlite_".');
  return text;
}

function rowId(id) {
  if (!/^-?\d+$/.test(String(id))) throw new HttpError(400, 'Row ids are integers.');
  return BigInt(id);
}

function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}

export function createStore(dir) {
  mkdirSync(dir, { recursive: true });
  const handles = new Map();
  const file = (name) => join(dir, `${name}.db`);

  function checkName(name) {
    if (typeof name !== 'string' || !DB_NAME.test(name)) {
      throw new HttpError(400, 'Database names use letters, numbers, dashes and underscores (up to 64 characters).');
    }
  }

  function connect(name) {
    const db = new DatabaseSync(file(name));
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
    handles.set(name, db);
    return db;
  }

  function open(name) {
    checkName(name);
    const cached = handles.get(name);
    if (cached) return cached;
    if (!existsSync(file(name))) throw new HttpError(404, `Database "${name}" does not exist.`);
    return connect(name);
  }

  function info(name) {
    const path = file(name);
    const stats = statSync(path);
    const wal = existsSync(`${path}-wal`) ? statSync(`${path}-wal`).size : 0;
    let tables = null;
    try {
      tables = open(name)
        .prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .get().n;
    } catch {
      // Not a readable SQLite file; still list it so it can be removed.
    }
    return { name, path, size: stats.size + wal, modified: stats.mtime.toISOString(), tables };
  }

  function columnsOf(db, table) {
    return db
      .prepare(`PRAGMA table_xinfo(${q(table)})`)
      .all()
      .filter((c) => c.hidden !== 1)
      .map((c) => ({
        name: c.name,
        type: c.type || '',
        notNull: Boolean(c.notnull),
        default: c.dflt_value,
        primaryKey: c.pk > 0,
        generated: c.hidden > 1,
      }));
  }

  function hasRowid(db, table) {
    try {
      db.prepare(`SELECT rowid FROM ${q(table)} LIMIT 0`);
      return true;
    } catch {
      return false;
    }
  }

  function describe(db, entry) {
    let rows = null;
    try {
      rows = db.prepare(`SELECT count(*) AS n FROM ${q(entry.name)}`).get().n;
    } catch {
      // A view over a missing table, for example.
    }
    return {
      name: entry.name,
      kind: entry.type,
      columns: columnsOf(db, entry.name),
      rows,
      sql: entry.sql,
      editable: entry.type === 'table' && hasRowid(db, entry.name),
    };
  }

  function lookup(name, table) {
    const db = open(name);
    const entry = db
      .prepare("SELECT name, type, sql FROM sqlite_schema WHERE type IN ('table', 'view') AND name = ? AND name NOT LIKE 'sqlite_%'")
      .get(String(table));
    if (!entry) throw new HttpError(404, `Table "${table}" does not exist in "${name}".`);
    const columns = columnsOf(db, entry.name);
    return { db, entry, columns, rowid: entry.type === 'table' && hasRowid(db, entry.name) };
  }

  function pick(columns, row) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new HttpError(400, 'Rows are sent as JSON objects of column: value.');
    }
    const known = new Set(columns.map((c) => c.name));
    const keys = Object.keys(row);
    for (const key of keys) {
      if (!known.has(key)) throw new HttpError(400, `Unknown column "${key}".`);
    }
    return { keys, values: keys.map((key) => bind(row[key])) };
  }

  return {
    dir,

    databases() {
      return readdirSync(dir)
        .filter((f) => f.endsWith('.db'))
        .map((f) => f.slice(0, -3))
        .filter((name) => DB_NAME.test(name))
        .sort((a, b) => a.localeCompare(b))
        .map(info);
    },

    createDatabase(name) {
      checkName(name);
      if (existsSync(file(name))) throw new HttpError(409, `A database named "${name}" already exists.`);
      connect(name);
      return info(name);
    },

    deleteDatabase(name) {
      open(name).close();
      handles.delete(name);
      for (const suffix of ['', '-wal', '-shm']) rmSync(file(name) + suffix, { force: true });
      return { deleted: name };
    },

    tables(name) {
      const db = open(name);
      return db
        .prepare("SELECT name, type, sql FROM sqlite_schema WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all()
        .map((entry) => describe(db, entry));
    },

    table(name, table) {
      const { db, entry } = lookup(name, table);
      return describe(db, entry);
    },

    createTable(name, body) {
      const db = open(name);
      const table = tableName(body?.name);
      const columns = Array.isArray(body.columns) ? [...body.columns] : [];
      const hasKey = columns.some((c) => c?.primaryKey);
      const hasId = columns.some((c) => String(c?.name).trim().toLowerCase() === 'id');
      if (!hasKey && !hasId) columns.unshift({ name: 'id', type: 'INTEGER', primaryKey: true });
      db.exec(`CREATE TABLE ${q(table)} (\n  ${columns.map((c) => columnSql(c)).join(',\n  ')}\n)`);
      return this.table(name, table);
    },

    dropTable(name, table) {
      const { db, entry } = lookup(name, table);
      db.exec(`DROP ${entry.type === 'view' ? 'VIEW' : 'TABLE'} ${q(entry.name)}`);
      return { deleted: entry.name };
    },

    addColumn(name, table, column) {
      const { db, entry } = lookup(name, table);
      db.exec(`ALTER TABLE ${q(entry.name)} ADD COLUMN ${columnSql(column, { allowKey: false })}`);
      return this.table(name, table);
    },

    dropColumn(name, table, column) {
      const { db, entry } = lookup(name, table);
      db.exec(`ALTER TABLE ${q(entry.name)} DROP COLUMN ${q(column)}`);
      return this.table(name, table);
    },

    rows(name, table, params) {
      const { db, entry, columns, rowid } = lookup(name, table);
      const known = new Set(columns.map((c) => c.name));
      const where = [];
      const args = [];

      for (const [key, raw] of params) {
        if (RESERVED.has(key)) continue;
        if (!known.has(key)) throw new HttpError(400, `Unknown column "${key}".`);
        const match = /^(eq|neq|gt|gte|lt|lte|like|is)\.(.*)$/s.exec(raw);
        const op = match ? match[1] : 'eq';
        const value = match ? match[2] : raw;
        if (op === 'is') {
          if (!/^(not\.)?null$/i.test(value)) throw new HttpError(400, 'Use is.null or is.not.null.');
          where.push(`${q(key)} IS ${/^not\./i.test(value) ? 'NOT ' : ''}NULL`);
        } else {
          where.push(`${q(key)} ${OPS[op]} ?`);
          args.push(value);
        }
      }

      const search = params.get('search');
      if (search && columns.length) {
        const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
        where.push(`(${columns.map((c) => `CAST(${q(c.name)} AS TEXT) LIKE ? ESCAPE '\\'`).join(' OR ')})`);
        for (const _ of columns) args.push(pattern);
      }

      let orderSql = rowid ? ' ORDER BY rowid' : '';
      const order = params.get('order');
      if (order) {
        const match = /^(.*?)(?:\.(asc|desc))?$/i.exec(order);
        if (!known.has(match[1])) throw new HttpError(400, `Unknown column "${match[1]}" in order.`);
        orderSql = ` ORDER BY ${q(match[1])} ${match[2]?.toLowerCase() === 'desc' ? 'DESC' : 'ASC'}`;
      }

      const limit = Math.min(Math.max(Number.parseInt(params.get('limit') ?? '50', 10) || 50, 1), 1000);
      const offset = Math.max(Number.parseInt(params.get('offset') ?? '0', 10) || 0, 0);
      const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';
      const from = `FROM ${q(entry.name)}${whereSql}`;

      const total = db.prepare(`SELECT count(*) AS n ${from}`).get(...args).n;
      const found = db
        .prepare(`SELECT ${rowid ? 'rowid AS "__rowid__", *' : '*'} ${from}${orderSql} LIMIT ? OFFSET ?`)
        .all(...args, limit, offset);

      let rowids = null;
      if (rowid) {
        rowids = found.map((row) => {
          const id = row.__rowid__;
          delete row.__rowid__;
          return id;
        });
      }
      return { columns, rows: found.map(encodeRow), rowids, total, limit, offset };
    },

    row(name, table, id) {
      const { db, entry, rowid } = lookup(name, table);
      if (!rowid) throw new HttpError(400, `Rows in "${table}" can’t be addressed by id. Use /query instead.`);
      const found = db.prepare(`SELECT * FROM ${q(entry.name)} WHERE rowid = ?`).get(rowId(id));
      if (!found) throw new HttpError(404, `No row ${id} in "${table}".`);
      return encodeRow(found);
    },

    insert(name, table, body) {
      const { db, entry, columns } = lookup(name, table);
      const list = Array.isArray(body) ? body : [body];
      if (!list.length) throw new HttpError(400, 'Nothing to insert.');
      const inserted = transaction(db, () =>
        list.map((row) => {
          const { keys, values } = pick(columns, row);
          const sql = keys.length
            ? `INSERT INTO ${q(entry.name)} (${keys.map(q).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`
            : `INSERT INTO ${q(entry.name)} DEFAULT VALUES`;
          return encodeRow(db.prepare(`${sql} RETURNING *`).all(...values)[0]);
        }),
      );
      return Array.isArray(body) ? inserted : inserted[0];
    },

    update(name, table, id, patch) {
      const { db, entry, columns, rowid } = lookup(name, table);
      if (!rowid) throw new HttpError(400, `Rows in "${table}" can’t be addressed by id. Use /query instead.`);
      const { keys, values } = pick(columns, patch);
      if (!keys.length) throw new HttpError(400, 'Nothing to update.');
      const updated = db
        .prepare(`UPDATE ${q(entry.name)} SET ${keys.map((k) => `${q(k)} = ?`).join(', ')} WHERE rowid = ? RETURNING *`)
        .all(...values, rowId(id))[0];
      if (!updated) throw new HttpError(404, `No row ${id} in "${table}".`);
      return encodeRow(updated);
    },

    remove(name, table, id) {
      const { db, entry, rowid } = lookup(name, table);
      if (!rowid) throw new HttpError(400, `Rows in "${table}" can’t be addressed by id. Use /query instead.`);
      const result = db.prepare(`DELETE FROM ${q(entry.name)} WHERE rowid = ?`).run(rowId(id));
      if (!result.changes) throw new HttpError(404, `No row ${id} in "${table}".`);
      return { deleted: Number(id) };
    },

    query(name, body) {
      const db = open(name);
      if (typeof body?.sql !== 'string' || !body.sql.trim()) throw new HttpError(400, 'Send { "sql": "…" }.');
      const statements = splitStatements(body.sql);
      if (!statements.length) throw new HttpError(400, 'There is no statement to run.');

      let params = [];
      if (Array.isArray(body.params)) params = body.params.map(bind);
      else if (body.params && typeof body.params === 'object') {
        params = [Object.fromEntries(Object.entries(body.params).map(([k, v]) => [k, bind(v)]))];
      }
      if (params.length && statements.length > 1) {
        throw new HttpError(400, 'Parameters can only be used with a single statement.');
      }

      const totalChanges = () => Number(db.prepare('SELECT total_changes() AS n').get().n);
      const started = performance.now();
      const before = totalChanges();
      let result = { columns: [], rows: [] };

      const runAll = () => {
        statements.forEach((text, index) => {
          try {
            const stmt = db.prepare(text);
            const columns = stmt.columns();
            if (columns.length) {
              if (body.arrays) stmt.setReturnArrays(true);
              const rows = stmt.all(...params);
              result = {
                columns: columns.map((c) => c.name),
                rows: rows.map((row) => (body.arrays ? row.map(encode) : encodeRow(row))),
              };
            } else {
              stmt.run(...params);
            }
          } catch (err) {
            throw new HttpError(400, statements.length > 1 ? `Statement ${index + 1}: ${err.message}` : err.message);
          }
        });
      };

      // Scripts are atomic unless they manage transactions themselves.
      const selfManaged = statements.some((text) => MANAGES_TRANSACTION.test(stripComments(text).trim()));
      try {
        if (statements.length > 1 && !selfManaged) transaction(db, runAll);
        else runAll();
      } catch (err) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw err;
      }
      if (db.isTransaction) {
        db.exec('ROLLBACK');
        throw new HttpError(400, 'The transaction was left open, so it was rolled back. Put COMMIT in the same request.');
      }

      return {
        ...result,
        changes: totalChanges() - before,
        statements: statements.length,
        ms: Math.round((performance.now() - started) * 100) / 100,
      };
    },

    close() {
      for (const db of handles.values()) db.close();
      handles.clear();
    },
  };
}
