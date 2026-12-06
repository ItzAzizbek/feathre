// Feathre client. Works in browsers and in Node (copy this file, or import it by URL in the browser).
//
//   import { connect } from 'http://localhost:4477/client.js';
//   const db = connect('myapp');
//   const { rows } = await db.table('todos').list({ where: { done: 0 }, order: 'id.desc' });

export function connect(database, { url = 'http://localhost:4477' } = {}) {
  const base = `${url}/api/db/${encodeURIComponent(database)}`;

  async function call(method, path, body) {
    const res = await fetch(base + path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error ?? `Feathre request failed (${res.status})`);
    return data;
  }

  return {
    /** Run SQL. `params` is an array for `?` placeholders or an object for named ones. */
    query: (sql, params = []) => call('POST', '/query', { sql, params }),

    /** List tables with their columns and row counts. */
    tables: () => call('GET', '/tables'),

    table(name) {
      const rows = `/tables/${encodeURIComponent(name)}/rows`;
      return {
        /** `where` values are equality by default, or use an operator: { age: 'gte.18' }. */
        list({ where = {}, order, search, limit, offset } = {}) {
          const params = new URLSearchParams(where);
          for (const [key, value] of Object.entries({ order, search, limit, offset })) {
            if (value !== undefined) params.set(key, value);
          }
          const qs = params.toString();
          return call('GET', qs ? `${rows}?${qs}` : rows);
        },
        get: (id) => call('GET', `${rows}/${id}`),
        insert: (row) => call('POST', rows, row),
        update: (id, patch) => call('PATCH', `${rows}/${id}`, patch),
        delete: (id) => call('DELETE', `${rows}/${id}`),
      };
    },
  };
}
