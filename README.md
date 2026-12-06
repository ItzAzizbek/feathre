# Feathre

A small local database service for your own projects. One process, no dependencies, SQLite underneath.

- **Dashboard** at `http://localhost:4477` to create databases and tables, browse and edit rows, and run SQL.
- **REST API** so any project on this machine can read and write without a driver.
- **Plain files**: every database is one SQLite file in `~/.feathre/data`, so any SQLite driver can open it directly too.

## Run

Needs Node 24 or newer (it uses the built-in `node:sqlite`). Feathre has no dependencies.

```bash
npx feathre
```

Or keep a `feathre` command on your machine with `npm install -g feathre`. From a clone of this repository, run `npm start`.

| Option | Environment | Default |
| --- | --- | --- |
| `--port`, `-p` | `FEATHRE_PORT` | `4477` |
| `--data`, `-d` | `FEATHRE_DATA` | `~/.feathre/data` |
| | `FEATHRE_ORIGINS` | none (comma-separated extra browser origins, or `*`) |

A clone that already has a `data/` folder next to `server.js` keeps using it. In a clone, `npm run dev` restarts the server when its code changes and `npm test` runs the tests.

## API

Base URL: `http://localhost:4477/api/db/<database>`

| Method | Path | Does |
| --- | --- | --- |
| `GET` | `/tables` | List tables with columns and row counts |
| `POST` | `/tables` | Create a table: `{ "name", "columns": [{ "name", "type", "notNull", "default" }] }` |
| `DELETE` | `/tables/<table>` | Drop a table |
| `GET` | `/tables/<table>/rows` | List rows |
| `POST` | `/tables/<table>/rows` | Insert one row (object) or many (array) |
| `GET` `PATCH` `DELETE` | `/tables/<table>/rows/<id>` | Read, update or delete one row |
| `POST` | `/query` | Run SQL: `{ "sql", "params" }` |

Databases themselves: `GET /api/db`, `POST /api/db` with `{ "name" }`, `DELETE /api/db/<database>`.

**Listing rows** accepts `limit` (max 1000), `offset`, `order=column.desc`, `search=text`, and filters on any column:
`?done=1`, `?priority=gte.3`, `?title=like.%25draft%25`, `?notes=is.null`.
Operators: `eq` `neq` `gt` `gte` `lt` `lte` `like` `is`.

**Queries** with several statements run as one transaction: if any statement fails, none apply.

Column types: `TEXT` `INTEGER` `REAL` `BOOLEAN` `DATE` `DATETIME` `JSON` `NUMERIC` `BLOB`. A table created without a primary key gets an auto-incrementing `id`.

### JavaScript client

```js
import { connect } from 'http://localhost:4477/client.js'; // in Node: npm install feathre, then import from 'feathre'

const db = connect('my-app');
const todos = db.table('todos');

const { rows, total } = await todos.list({ where: { done: 0 }, order: 'id.desc', limit: 20 });
const row = await todos.insert({ title: 'Hello' });
await todos.update(row.id, { done: 1 });
await todos.delete(row.id);

const result = await db.query('SELECT count(*) AS n FROM todos WHERE done = ?', [1]);
```

## Access

Feathre listens on `127.0.0.1` only, and has no passwords. Browser requests are accepted from pages served on `localhost`; other origins are refused unless listed in `FEATHRE_ORIGINS`. Don't expose the port to a network.

## Layout

```
server.js          HTTP server and routes
lib/store.js       SQLite storage layer
public/            Dashboard (plain HTML, CSS and JS) and client.js
test/              Tests (npm test)
site/              Landing page (not part of the npm package)
```

## License

MIT
