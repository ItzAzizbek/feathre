// Feathre dashboard. Plain modules, no build step.

const PAGE = 50;
const TYPES = [
  ['TEXT', 'Text'],
  ['INTEGER', 'Integer'],
  ['REAL', 'Decimal'],
  ['BOOLEAN', 'Boolean'],
  ['DATE', 'Date'],
  ['DATETIME', 'Date & Time'],
  ['JSON', 'JSON'],
  ['NUMERIC', 'Numeric'],
  ['BLOB', 'Blob'],
];

const state = { info: null, databases: [], db: null, tables: [], route: { view: 'welcome' } };
let tv = null; // state of the open table view
let connectTab = 'curl';

// ── Tiny DOM toolkit ──────────────────────────────────────────────────────

const $ = (selector) => document.querySelector(selector);
const enc = encodeURIComponent;

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key in el) el[key] = value;
    else if (value !== false) el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...kids.flat(Infinity).filter((kid) => kid != null && kid !== false && kid !== ''));
  return el;
}

const ICONS = {
  table: '<rect x="2" y="3" width="12" height="10" rx="2"/><path d="M2 6.5h12M6 6.5V13"/>',
  database: '<ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4"/><path d="M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/>',
  terminal: '<rect x="1.5" y="2.5" width="13" height="11" rx="2.5"/><path d="M4.5 6 7 8l-2.5 2M8.5 10h3"/>',
  link: '<path d="M6.8 9.2a3 3 0 0 0 4.2 0l1.8-1.8a3 3 0 0 0-4.2-4.2l-.6.6"/><path d="M9.2 6.8a3 3 0 0 0-4.2 0L3.2 8.600a3 3 0 0 0 4.2 4.2l.6-.6"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  search: '<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.500 3.500 3.500"/>',
  trash: '<path d="M3 4.500h10M6.500 4.500V3h3v1.500M4.500 4.500l.5 8.500h6l.5-8.500"/>',
  refresh: '<path d="M13 8a5 5 0 1 1-1.500-3.500"/><path d="M13 2.500v3h-3"/>',
  chevrons: '<path d="m5 6.500 3-3 3 3M5 9.500l3 3 3-3"/>',
  left: '<path d="M10 3.500 5.500 8l4.500 4.500"/>',
  right: '<path d="M6 3.500 10.500 8 6 12.500"/>',
  key: '<circle cx="5.500" cy="10.500" r="2.500"/><path d="M7.300 8.700 13 3M10.800 5.200l1.700 1.700"/>',
  copy: '<rect x="5.500" y="5.500" width="8" height="8" rx="1.500"/><path d="M10.500 5.500V4A1.500 1.500 0 0 0 9 2.500H4A1.500 1.500 0 0 0 2.500 4v5A1.500 1.500 0 0 0 4 10.500h1.500"/>',
  check: '<path d="m3.500 8.500 3 3 6-7"/>',
  x: '<path d="m4 4 8 8M12 4l-8 8"/>',
  play: '<path d="M5 3.500v9l7-4.500z" fill="currentColor"/>',
};

function icon(name, size = 16) {
  const el = h('span', { class: `icon icon-${name}`, 'aria-hidden': 'true' });
  el.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return el;
}

function feather(size = 22) {
  const el = h('span', { class: 'feather', 'aria-hidden': 'true' });
  el.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"><path fill="currentColor" d="M20 4C13 3.500 7 7.500 6 14l-.6 4.600L10 18c6.500-1 10.500-7 10-14z"/><path d="M3.500 20.500 8 16" stroke="currentColor" stroke-width="1.800" stroke-linecap="round"/><path d="m8 16 7.500-7.500" stroke="#fff" stroke-width="1.400" stroke-linecap="round"/></svg>`;
  return el;
}

const plural = (n, word) => `${Number(n).toLocaleString()} ${word}${Number(n) === 1 ? '' : 's'}`;

function bytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Feathre isn’t responding. Is the server still running?');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `Request failed (${res.status})`);
  return data;
}

const dbPath = () => `/api/db/${enc(state.db)}`;
const tablePath = (table) => `${dbPath()}/tables/${enc(table)}`;

// ── Shared components ─────────────────────────────────────────────────────

function toast(message, kind = 'info') {
  const el = h('div', { class: `toast ${kind}`, role: 'status' }, message);
  $('#toasts').append(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 220);
  }, kind === 'error' ? 5200 : 2200);
}

let closeMenu = () => {};

function menu(anchor, items) {
  closeMenu();
  const el = h(
    'div',
    { class: 'menu', role: 'menu' },
    items.map((item) =>
      item === '-'
        ? h('hr')
        : h(
            'button',
            {
              class: `menu-item${item.danger ? ' danger' : ''}`,
              role: 'menuitem',
              onclick: () => {
                closeMenu();
                item.action();
              },
            },
            h('span', { class: 'menu-check' }, item.checked ? icon('check', 14) : null),
            h('span', { class: 'menu-label' }, item.label),
            item.detail ? h('span', { class: 'menu-detail' }, item.detail) : null,
          ),
    ),
  );
  const rect = anchor.getBoundingClientRect();
  el.style.left = `${rect.left}px`;
  el.style.top = `${rect.bottom + 6}px`;
  el.style.minWidth = `${rect.width}px`;
  document.body.append(el);
  anchor.setAttribute('aria-expanded', 'true');

  const outside = (event) => {
    if (!el.contains(event.target)) closeMenu();
  };
  const escape = (event) => {
    if (event.key === 'Escape') closeMenu();
  };
  closeMenu = () => {
    el.remove();
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', escape);
    closeMenu = () => {};
  };
  setTimeout(() => {
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
  });
}

function sheet({ title, message, body, confirm = 'Done', danger = false, wide = false, onConfirm }) {
  const error = h('p', { class: 'sheet-error', hidden: true, role: 'alert' });
  const submit = h('button', { class: `btn ${danger ? 'destructive' : 'primary'}`, type: 'submit' }, confirm);
  const dialog = h(
    'dialog',
    { class: `sheet${wide ? ' wide' : ''}` },
    h(
      'form',
      {
        onsubmit: async (event) => {
          event.preventDefault();
          submit.disabled = true;
          try {
            await onConfirm?.();
            dialog.close();
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
          } finally {
            submit.disabled = false;
          }
        },
      },
      h('h2', {}, title),
      message ? h('p', { class: 'sheet-message' }, message) : null,
      body,
      error,
      h(
        'div',
        { class: 'sheet-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'Cancel'),
        submit,
      ),
    ),
  );
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

function segmented(options, value, onChange) {
  return h(
    'div',
    { class: 'segmented', role: 'tablist' },
    options.map(([key, label]) =>
      h(
        'button',
        {
          class: key === value ? 'active' : '',
          role: 'tab',
          'aria-selected': String(key === value),
          onclick: () => key !== value && onChange(key),
        },
        label,
      ),
    ),
  );
}

function emptyState(mark, title, text, ...actions) {
  return h(
    'div',
    { class: 'empty' },
    h('div', { class: 'empty-mark' }, mark),
    h('h2', {}, title),
    text ? h('p', {}, text) : null,
    actions.length ? h('div', { class: 'empty-actions' }, actions) : null,
  );
}

function copyButton(getText) {
  const button = h(
    'button',
    {
      class: 'btn icon-only quiet',
      type: 'button',
      title: 'Copy',
      'aria-label': 'Copy',
      onclick: async () => {
        await navigator.clipboard.writeText(getText());
        button.replaceChildren(icon('check'));
        button.classList.add('copied');
        setTimeout(() => {
          button.replaceChildren(icon('copy'));
          button.classList.remove('copied');
        }, 1300);
      },
    },
    icon('copy'),
  );
  return button;
}

function codeBlock(text) {
  return h('div', { class: 'code' }, h('pre', {}, text), copyButton(() => text));
}

function display(value) {
  if (value === null || value === undefined) return h('span', { class: 'null' }, 'NULL');
  if (typeof value === 'object') {
    if (typeof value.$blob === 'string') {
      return h('span', { class: 'null' }, `Blob · ${bytes(Math.floor((value.$blob.length * 3) / 4))}`);
    }
    return JSON.stringify(value);
  }
  return String(value);
}

function field(label, hint, control) {
  return h(
    'label',
    { class: 'field' },
    h('span', { class: 'field-label' }, label, hint ? h('em', {}, hint) : null),
    control,
  );
}

function typeSelect(value = 'TEXT') {
  const select = h('select', { class: 'input' }, TYPES.map(([key, label]) => h('option', { value: key }, label)));
  select.value = value;
  return select;
}

function coerce(column, text) {
  if (/bool/i.test(column.type) && /^(true|false)$/i.test(text)) return /^true$/i.test(text) ? 1 : 0;
  return text;
}

// ── Data loading and routing ──────────────────────────────────────────────

async function loadDatabases() {
  state.databases = await api('GET', '/api/db');
}

async function loadTables() {
  state.tables = state.db ? await api('GET', `${dbPath()}/tables`) : [];
}

/** Refresh table names and row counts in the sidebar without redrawing the open view. */
async function refreshTables() {
  try {
    await loadTables();
    renderSidebar();
    tv?.sync?.();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function parseHash() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [db, view, name, tab] = parts;
  if (!db) return { db: null, view: 'home' };
  if (view === 't' && name) return { db, view: 'table', table: name, tab: tab === 'structure' ? 'structure' : 'data' };
  if (view === 'sql' || view === 'connect') return { db, view };
  return { db, view: 'home' };
}

const hashFor = (...parts) => `#/${parts.map(enc).join('/')}`;

function go(...parts) {
  const next = hashFor(...parts);
  if (location.hash === next) route();
  else location.hash = next;
}

function replace(...parts) {
  history.replaceState(null, '', hashFor(...parts));
  return route();
}

async function route() {
  closeMenu();
  const next = parseHash();
  try {
    if (!state.databases.length) {
      state.db = null;
      state.tables = [];
      state.route = { view: 'welcome' };
      return render();
    }
    if (!next.db || !state.databases.some((d) => d.name === next.db)) {
      const last = localStorage.getItem('feathre:last');
      return replace((state.databases.find((d) => d.name === last) ?? state.databases[0]).name);
    }
    // Tables are re-read on every navigation: projects change the schema behind the dashboard's back.
    state.db = next.db;
    localStorage.setItem('feathre:last', next.db);
    await loadTables();
    if (next.view === 'home' && state.tables.length) return replace(state.db, 't', state.tables[0].name);
    if (next.view === 'table' && !state.tables.some((t) => t.name === next.table)) return replace(state.db);
    state.route = next;
    render();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function render() {
  renderSidebar();
  renderMain();
}

// ── Sidebar ───────────────────────────────────────────────────────────────

function renderSidebar() {
  const sidebar = $('#sidebar');
  const r = state.route;
  const brand = h('div', { class: 'brand' }, feather(22), h('span', {}, 'Feathre'));
  const foot = h(
    'div',
    { class: 'sidebar-foot' },
    h('span', { class: 'dot' }),
    h('span', {}, `localhost:${state.info.port}`),
    h('span', { class: 'version' }, `v${state.info.version}`),
  );

  if (!state.db) {
    sidebar.replaceChildren(brand, h('div', { class: 'sidebar-fill' }), foot);
    return;
  }

  const current = state.databases.find((d) => d.name === state.db);
  const switcher = h(
    'button',
    {
      class: 'switcher',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      onclick: () =>
        menu(switcher, [
          ...state.databases.map((d) => ({
            label: d.name,
            detail: bytes(d.size),
            checked: d.name === state.db,
            action: () => go(d.name),
          })),
          '-',
          { label: 'New Database…', action: newDatabaseSheet },
          { label: `Delete “${state.db}”…`, danger: true, action: () => deleteDatabaseSheet(current) },
        ]),
    },
    icon('database'),
    h('span', { class: 'switcher-name' }, state.db),
    icon('chevrons', 14),
  );

  const item = (active, href, iconName, label, count) =>
    h(
      'a',
      { class: `nav-item${active ? ' active' : ''}`, href, 'aria-current': active ? 'page' : null },
      icon(iconName),
      h('span', { class: 'nav-label' }, label),
      count != null ? h('span', { class: 'nav-count' }, Number(count).toLocaleString()) : null,
    );

  sidebar.replaceChildren(
    brand,
    switcher,
    h(
      'div',
      { class: 'nav-head' },
      h('span', {}, 'Tables'),
      h('button', { class: 'btn icon-only quiet small', title: 'New Table', 'aria-label': 'New Table', onclick: newTableSheet }, icon('plus', 14)),
    ),
    h(
      'nav',
      { class: 'nav nav-tables' },
      state.tables.length
        ? state.tables.map((t) =>
            item(r.view === 'table' && r.table === t.name, hashFor(state.db, 't', t.name), 'table', t.name, t.rows),
          )
        : h('p', { class: 'nav-empty' }, 'No tables yet'),
    ),
    h('div', { class: 'nav-head' }, h('span', {}, 'Tools')),
    h(
      'nav',
      { class: 'nav' },
      item(r.view === 'sql', hashFor(state.db, 'sql'), 'terminal', 'SQL Console'),
      item(r.view === 'connect', hashFor(state.db, 'connect'), 'link', 'Connect'),
    ),
    h('div', { class: 'sidebar-fill' }),
    foot,
  );
}

// ── Main area ─────────────────────────────────────────────────────────────

function renderMain() {
  const main = $('#main');
  const r = state.route;
  if (r.view === 'welcome') {
    main.replaceChildren(
      emptyState(
        feather(44),
        'Welcome to Feathre',
        'A small local database for your projects. Create one to get started.',
        h('button', { class: 'btn primary large', onclick: newDatabaseSheet }, 'New Database'),
      ),
    );
  } else if (r.view === 'table') tableView(main);
  else if (r.view === 'sql') sqlView(main);
  else if (r.view === 'connect') connectView(main);
  else {
    main.replaceChildren(
      emptyState(
        icon('table', 40),
        'No Tables Yet',
        `“${state.db}” is empty. Add a table, or write SQL in the console.`,
        h('button', { class: 'btn primary large', onclick: newTableSheet }, 'New Table'),
        h('a', { class: 'btn tinted large', href: hashFor(state.db, 'sql') }, 'Open SQL Console'),
      ),
    );
  }
}

function toolbar(title, subtitle, ...right) {
  return h(
    'header',
    { class: 'toolbar' },
    h('div', { class: 'titles' }, h('h1', {}, title), h('p', {}, subtitle)),
    ...right,
  );
}

// ── Table view ────────────────────────────────────────────────────────────

function tableView(main) {
  const r = state.route;
  const t = state.tables.find((x) => x.name === r.table);
  const key = `${state.db}/${t.name}`;
  if (!tv || tv.key !== key) tv = { key, offset: 0, order: null, search: '', selected: new Set(), data: null };

  const describe = (table) =>
    [
      table.rows == null ? null : plural(table.rows, 'row'),
      plural(table.columns.length, 'column'),
      table.kind === 'view' ? 'View' : null,
    ].filter(Boolean).join(' · ');
  const subtitle = describe(t);
  // Keeps the row count under the title current after rows are added or removed.
  tv.sync = () => {
    const fresh = state.tables.find((x) => x.name === t.name);
    const line = main.querySelector('.titles p');
    if (fresh && line && state.route.view === 'table' && state.route.table === t.name) line.textContent = describe(fresh);
  };
  const actions = h('div', { class: 'toolbar-actions' });
  const body = h('div', { class: 'content' });

  main.replaceChildren(
    toolbar(
      t.name,
      subtitle,
      segmented([['data', 'Data'], ['structure', 'Structure']], r.tab, (tab) =>
        go(state.db, 't', t.name, ...(tab === 'structure' ? ['structure'] : [])),
      ),
      actions,
    ),
    body,
  );
  if (r.tab === 'structure') structureTab(t, actions, body);
  else dataTab(t, actions, body);
}

function dataTab(t, actions, body) {
  const view = tv;
  const rowsPath = `${tablePath(t.name)}/rows`;
  const scroller = h('div', { class: 'grid-scroll' });
  const status = h('footer', { class: 'statusbar' });

  const search = h('input', {
    type: 'search',
    class: 'input',
    placeholder: 'Search',
    'aria-label': 'Search rows',
    value: view.search,
    oninput: debounce(() => {
      view.search = search.value;
      view.offset = 0;
      load();
    }, 220),
  });
  const remove = h('button', { class: 'btn danger', hidden: true, onclick: removeSelected });
  actions.append(
    remove,
    h('label', { class: 'search' }, icon('search', 14), search),
    h('button', { class: 'btn icon-only', title: 'Reload', 'aria-label': 'Reload', onclick: () => load() }, icon('refresh')),
    t.kind === 'table'
      ? h('button', { class: 'btn primary', onclick: () => insertRowSheet(t, load) }, icon('plus', 14), 'Add Row')
      : null,
  );
  body.append(scroller, status);

  async function load() {
    const params = new URLSearchParams({ limit: PAGE, offset: view.offset });
    if (view.order) params.set('order', `${view.order.column}.${view.order.dir}`);
    if (view.search) params.set('search', view.search);
    try {
      view.data = await api('GET', `${rowsPath}?${params}`);
    } catch (err) {
      toast(err.message, 'error');
      return;
    }
    if (view.offset > 0 && view.offset >= view.data.total) {
      view.offset = Math.max(0, (Math.ceil(view.data.total / PAGE) - 1) * PAGE);
      return load();
    }
    view.selected.clear();
    draw();
  }

  function sort(column) {
    const o = view.order;
    if (!o || o.column !== column) view.order = { column, dir: 'asc' };
    else view.order = o.dir === 'asc' ? { column, dir: 'desc' } : null;
    view.offset = 0;
    load();
  }

  function draw() {
    const { columns, rows, rowids, total } = view.data;
    const editable = Boolean(rowids) && t.kind === 'table';
    const checks = [];
    const all = h('input', {
      type: 'checkbox',
      'aria-label': 'Select all rows',
      onchange: () => {
        view.selected = new Set(all.checked ? rowids : []);
        syncSelection();
      },
    });

    function syncSelection() {
      const n = view.selected.size;
      all.checked = n > 0 && n === rows.length;
      all.indeterminate = n > 0 && n < rows.length;
      checks.forEach(({ box, tr, id }) => {
        box.checked = view.selected.has(id);
        tr.classList.toggle('selected', box.checked);
      });
      remove.hidden = n === 0;
      remove.replaceChildren(icon('trash', 14), `Delete ${plural(n, 'Row')}`);
    }

    const head = h(
      'tr',
      {},
      editable ? h('th', { class: 'check' }, all) : null,
      columns.map((c) => {
        const sorted = view.order?.column === c.name ? view.order.dir : null;
        return h(
          'th',
          { 'aria-sort': sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : null },
          h(
            'button',
            { class: 'th-button', onclick: () => sort(c.name) },
            c.primaryKey ? icon('key', 13) : null,
            h('span', { class: 'th-name' }, c.name),
            h('span', { class: 'th-type' }, (c.type || 'any').toLowerCase()),
            sorted ? h('span', { class: 'th-sort' }, sorted === 'asc' ? '↑' : '↓') : null,
          ),
        );
      }),
    );

    const lines = rows.map((row, i) => {
      const id = editable ? rowids[i] : null;
      const tr = h('tr');
      if (editable) {
        const box = h('input', {
          type: 'checkbox',
          'aria-label': `Select row ${id}`,
          onchange: () => {
            if (box.checked) view.selected.add(id);
            else view.selected.delete(id);
            syncSelection();
          },
        });
        checks.push({ box, tr, id });
        tr.append(h('td', { class: 'check' }, box));
      }
      for (const c of columns) {
        const value = row[c.name];
        const blob = value && typeof value === 'object' && typeof value.$blob === 'string';
        const canEdit = editable && !c.primaryKey && !c.generated && !blob;
        const td = h('td', { class: canEdit ? 'editable' : '' }, display(value));
        if (canEdit) td.addEventListener('dblclick', () => editCell(td, row, c, id));
        tr.append(td);
      }
      return tr;
    });

    const grid = h('table', { class: 'grid' }, h('thead', {}, head), h('tbody', {}, lines));
    if (rows.length) scroller.replaceChildren(grid);
    else {
      scroller.replaceChildren(
        grid,
        view.search
          ? emptyState(icon('search', 32), 'No Results', `Nothing in “${t.name}” matches “${view.search}”.`)
          : emptyState(
              icon('table', 32),
              'No Rows Yet',
              t.kind === 'table' ? 'Add one here, or insert rows from your project.' : 'This view returns no rows.',
            ),
      );
    }
    syncSelection();

    const first = total ? view.offset + 1 : 0;
    const last = view.offset + rows.length;
    status.replaceChildren(
      h('span', {}, total ? `${first.toLocaleString()}–${last.toLocaleString()} of ${plural(total, 'row')}` : 'No rows'),
      editable && rows.length ? h('span', { class: 'hint' }, 'Double-click a cell to edit') : null,
      h(
        'div',
        { class: 'pager' },
        h(
          'button',
          {
            class: 'btn icon-only',
            title: 'Previous page',
            'aria-label': 'Previous page',
            disabled: view.offset === 0,
            onclick: () => {
              view.offset = Math.max(0, view.offset - PAGE);
              load();
            },
          },
          icon('left'),
        ),
        h(
          'button',
          {
            class: 'btn icon-only',
            title: 'Next page',
            'aria-label': 'Next page',
            disabled: last >= total,
            onclick: () => {
              view.offset += PAGE;
              load();
            },
          },
          icon('right'),
        ),
      ),
    );
  }

  function editCell(td, row, column, id) {
    if (td.classList.contains('editing')) return;
    const current = row[column.name];
    const original = current == null ? '' : typeof current === 'object' ? JSON.stringify(current) : String(current);
    const input = h('input', { class: 'cell-input', value: original, spellcheck: false, 'aria-label': column.name });
    let finished = false;

    async function finish(save) {
      if (finished) return;
      finished = true;
      let saved = false;
      if (save && input.value !== original) {
        const value = input.value === '' && !column.notNull ? null : coerce(column, input.value);
        try {
          Object.assign(row, await api('PATCH', `${rowsPath}/${id}`, { [column.name]: value }));
          saved = true;
        } catch (err) {
          toast(err.message, 'error');
        }
      }
      td.classList.remove('editing');
      td.replaceChildren(display(row[column.name]));
      if (saved) {
        td.classList.add('saved');
        setTimeout(() => td.classList.remove('saved'), 900);
      }
    }

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') finish(true);
      else if (event.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    td.classList.add('editing');
    td.replaceChildren(input);
    input.focus();
    input.select();
  }

  function removeSelected() {
    const ids = [...view.selected];
    sheet({
      title: `Delete ${plural(ids.length, 'Row')}?`,
      message: `This permanently removes ${ids.length === 1 ? 'this row' : 'these rows'} from “${t.name}”.`,
      confirm: 'Delete',
      danger: true,
      onConfirm: async () => {
        try {
          for (const id of ids) await api('DELETE', `${rowsPath}/${id}`);
        } finally {
          await load();
          refreshTables();
        }
      },
    });
  }

  load();
}

function insertRowSheet(t, reload) {
  const fields = t.columns
    .filter((c) => !c.generated)
    .map((c) => {
      const auto = c.primaryKey && /^INTEGER$/i.test(c.type);
      const placeholder = auto ? 'Automatic' : c.default != null ? `Default: ${c.default}` : c.notNull ? 'Required' : 'NULL';
      return { column: c, auto, input: h('input', { class: 'input', placeholder, spellcheck: false, autocomplete: 'off' }) };
    });
  const first = fields.find((f) => !f.auto);
  if (first) first.input.autofocus = true;
  sheet({
    title: 'Add Row',
    message: `Fields left empty use the column’s default.`,
    body: h(
      'div',
      { class: 'form' },
      fields.map(({ column, input }) => field(column.name, (column.type || 'any').toLowerCase(), input)),
    ),
    confirm: 'Add Row',
    onConfirm: async () => {
      const row = {};
      for (const { column, input } of fields) {
        if (input.value !== '') row[column.name] = coerce(column, input.value);
      }
      await api('POST', `${tablePath(t.name)}/rows`, row);
      await reload();
      refreshTables();
    },
  });
}

function structureTab(t, actions, body) {
  const isTable = t.kind === 'table';
  if (isTable) {
    actions.append(h('button', { class: 'btn primary', onclick: () => addColumnSheet(t) }, icon('plus', 14), 'Add Column'));
  }
  const describe = (c) =>
    [
      c.primaryKey ? 'Primary key' : null,
      c.notNull ? 'Required' : null,
      c.default != null ? `Default ${c.default}` : null,
      c.generated ? 'Generated' : null,
    ].filter(Boolean).join(' · ');

  body.append(
    h(
      'div',
      { class: 'page' },
      h(
        'section',
        { class: 'group' },
        h('h2', {}, 'Columns'),
        h(
          'div',
          { class: 'card' },
          t.columns.map((c) =>
            h(
              'div',
              { class: 'list-row' },
              h('span', { class: 'col-key' }, c.primaryKey ? icon('key') : null),
              h('span', { class: 'col-name' }, c.name),
              h('span', { class: 'chip' }, (c.type || 'any').toLowerCase()),
              h('span', { class: 'col-attrs' }, describe(c)),
              isTable && !c.primaryKey && t.columns.length > 1
                ? h(
                    'button',
                    {
                      class: 'btn icon-only quiet',
                      title: `Delete column ${c.name}`,
                      'aria-label': `Delete column ${c.name}`,
                      onclick: () => dropColumnSheet(t, c),
                    },
                    icon('trash'),
                  )
                : null,
            ),
          ),
        ),
      ),
      t.sql ? h('section', { class: 'group' }, h('h2', {}, 'Schema'), codeBlock(t.sql)) : null,
      h(
        'section',
        { class: 'group' },
        h(
          'div',
          { class: 'card' },
          h(
            'div',
            { class: 'list-row' },
            h(
              'div',
              { class: 'row-text' },
              h('strong', {}, `Delete ${isTable ? 'Table' : 'View'}`),
              h('span', {}, isTable ? 'Removes the table and every row in it.' : 'Removes the view. Its tables are untouched.'),
            ),
            h('button', { class: 'btn danger', onclick: () => dropTableSheet(t) }, 'Delete…'),
          ),
        ),
      ),
    ),
  );
}

async function schemaChanged() {
  await loadTables();
  await route();
}

function addColumnSheet(t) {
  const name = h('input', { class: 'input', placeholder: 'e.g. email', spellcheck: false, autocomplete: 'off', autofocus: true });
  const type = typeSelect();
  const fallback = h('input', { class: 'input', placeholder: 'None', spellcheck: false, autocomplete: 'off' });
  const required = h('input', { type: 'checkbox' });
  sheet({
    title: 'Add Column',
    message: `to “${t.name}”`,
    body: h(
      'div',
      { class: 'form' },
      field('Name', null, name),
      field('Type', null, type),
      field('Default', 'optional', fallback),
      h('label', { class: 'check-row' }, required, 'Required', h('em', {}, 'needs a default if the table has rows')),
    ),
    confirm: 'Add Column',
    onConfirm: async () => {
      await api('POST', `${tablePath(t.name)}/columns`, {
        name: name.value,
        type: type.value,
        default: fallback.value,
        notNull: required.checked,
      });
      await schemaChanged();
    },
  });
}

function dropColumnSheet(t, column) {
  sheet({
    title: `Delete Column “${column.name}”?`,
    message: `Every value stored in this column of “${t.name}” is permanently removed.`,
    confirm: 'Delete',
    danger: true,
    onConfirm: async () => {
      await api('DELETE', `${tablePath(t.name)}/columns/${enc(column.name)}`);
      await schemaChanged();
    },
  });
}

function dropTableSheet(t) {
  sheet({
    title: `Delete “${t.name}”?`,
    message:
      t.kind === 'view'
        ? 'The view is removed. The tables it reads from are untouched.'
        : `The table and its ${plural(t.rows ?? 0, 'row')} are permanently removed.`,
    confirm: 'Delete',
    danger: true,
    onConfirm: async () => {
      await api('DELETE', tablePath(t.name));
      await loadTables();
      await replace(state.db);
    },
  });
}

function newTableSheet() {
  const name = h('input', { class: 'input', placeholder: 'e.g. todos', spellcheck: false, autocomplete: 'off', autofocus: true });
  const list = h('div', { class: 'cols-list' });
  const rows = [];

  function addRow(focus = true) {
    const row = {
      name: h('input', { class: 'input', placeholder: 'Name', spellcheck: false, autocomplete: 'off', 'aria-label': 'Column name' }),
      type: typeSelect(),
      fallback: h('input', { class: 'input', placeholder: 'None', spellcheck: false, autocomplete: 'off', 'aria-label': 'Default value' }),
      required: h('input', { type: 'checkbox', 'aria-label': 'Required' }),
    };
    row.type.setAttribute('aria-label', 'Column type');
    row.el = h(
      'div',
      { class: 'cols-row' },
      row.name,
      row.type,
      row.fallback,
      h('span', { class: 'cols-check' }, row.required),
      h(
        'button',
        {
          class: 'btn icon-only quiet',
          type: 'button',
          title: 'Remove column',
          'aria-label': 'Remove column',
          onclick: () => {
            rows.splice(rows.indexOf(row), 1);
            row.el.remove();
          },
        },
        icon('x', 14),
      ),
    );
    rows.push(row);
    list.append(row.el);
    if (focus) row.name.focus();
  }

  addRow(false);
  sheet({
    title: 'New Table',
    wide: true,
    body: h(
      'div',
      { class: 'form' },
      field('Name', null, name),
      h(
        'div',
        { class: 'field' },
        h('span', { class: 'field-label' }, 'Columns'),
        h(
          'div',
          { class: 'cols' },
          h('div', { class: 'cols-row cols-head' }, h('span', {}, 'Name'), h('span', {}, 'Type'), h('span', {}, 'Default'), h('span', {}, 'Required'), h('span')),
          h(
            'div',
            { class: 'cols-row cols-locked' },
            h('span', { class: 'cols-id' }, icon('key', 14), 'id'),
            h('span', {}, 'Integer'),
            h('span', {}, 'Automatic'),
            h('span'),
            h('span'),
          ),
          list,
        ),
        h('button', { class: 'btn tinted add-col', type: 'button', onclick: () => addRow() }, icon('plus', 14), 'Add Column'),
      ),
    ),
    confirm: 'Create Table',
    onConfirm: async () => {
      const columns = rows
        .filter((row) => row.name.value.trim())
        .map((row) => ({
          name: row.name.value.trim(),
          type: row.type.value,
          default: row.fallback.value,
          notNull: row.required.checked,
        }));
      const created = await api('POST', `${dbPath()}/tables`, { name: name.value, columns });
      await loadTables();
      go(state.db, 't', created.name);
    },
  });
}

// ── Databases ─────────────────────────────────────────────────────────────

function newDatabaseSheet() {
  const name = h('input', { class: 'input', placeholder: 'e.g. my-app', spellcheck: false, autocomplete: 'off', autofocus: true });
  sheet({
    title: 'New Database',
    message: 'Each database is a single SQLite file. One per project works well.',
    body: h('div', { class: 'form' }, field('Name', 'letters, numbers, - and _', name)),
    confirm: 'Create',
    onConfirm: async () => {
      const created = await api('POST', '/api/db', { name: name.value.trim() });
      await loadDatabases();
      go(created.name);
    },
  });
}

function deleteDatabaseSheet(database) {
  sheet({
    title: `Delete “${database.name}”?`,
    message: `The database file and its ${plural(database.tables ?? 0, 'table')} are permanently removed from this Mac. This can’t be undone.`,
    confirm: 'Delete Database',
    danger: true,
    onConfirm: async () => {
      await api('DELETE', `/api/db/${enc(database.name)}`);
      localStorage.removeItem(`feathre:sql:${database.name}`);
      await loadDatabases();
      state.db = null;
      await replace();
    },
  });
}

// ── SQL console ───────────────────────────────────────────────────────────

function sqlView(main) {
  const draftKey = `feathre:sql:${state.db}`;
  const starter = state.tables.length
    ? `SELECT * FROM "${state.tables[0].name}" LIMIT 100;`
    : 'CREATE TABLE notes (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  body TEXT NOT NULL,\n  created_at DATETIME DEFAULT CURRENT_TIMESTAMP\n);';
  const editor = h('textarea', {
    class: 'editor',
    spellcheck: false,
    autocapitalize: 'off',
    'aria-label': 'SQL',
    value: localStorage.getItem(draftKey) ?? starter,
    oninput: () => localStorage.setItem(draftKey, editor.value),
  });
  const status = h('span', {});
  const out = h('div', { class: 'grid-scroll' }, emptyState(icon('terminal', 32), 'Run a Query', 'Results appear here. Select part of the text to run only that.'));
  const runButton = h('button', { class: 'btn primary', onclick: run }, icon('play', 14), 'Run', h('kbd', {}, '⌘↵'));

  async function run() {
    const selection = editor.value.slice(editor.selectionStart, editor.selectionEnd);
    const sql = selection.trim() ? selection : editor.value;
    if (!sql.trim()) return;
    runButton.disabled = true;
    try {
      const result = await api('POST', `${dbPath()}/query`, { sql, arrays: true });
      if (result.columns.length) {
        const shown = result.rows.slice(0, 1000);
        out.replaceChildren(
          h(
            'table',
            { class: 'grid' },
            h('thead', {}, h('tr', {}, result.columns.map((c) => h('th', {}, h('span', { class: 'th-button' }, h('span', { class: 'th-name' }, c)))))),
            h('tbody', {}, shown.map((row) => h('tr', {}, row.map((value) => h('td', {}, display(value)))))),
          ),
        );
        status.textContent =
          `${plural(result.rows.length, 'row')} · ${result.ms} ms` +
          (result.rows.length > shown.length ? ' · showing the first 1,000' : '');
      } else {
        out.replaceChildren(
          emptyState(
            icon('check', 32),
            'Done',
            result.changes ? `${plural(result.changes, 'row')} changed.` : `${plural(result.statements, 'statement')} ran.`,
          ),
        );
        status.textContent = `${result.ms} ms`;
      }
      await refreshTables();
    } catch (err) {
      out.replaceChildren(h('div', { class: 'sql-error', role: 'alert' }, h('strong', {}, 'The query didn’t run'), h('pre', {}, err.message)));
      status.textContent = '';
    } finally {
      runButton.disabled = false;
    }
  }

  editor.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      run();
    } else if (event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault();
      editor.setRangeText('  ', editor.selectionStart, editor.selectionEnd, 'end');
      localStorage.setItem(draftKey, editor.value);
    }
  });

  main.replaceChildren(
    toolbar('SQL Console', state.db, h('div', { class: 'toolbar-actions' }, runButton)),
    h('div', { class: 'content' }, h('div', { class: 'editor-wrap' }, editor), out, h('footer', { class: 'statusbar' }, status)),
  );
  editor.focus();
}

// ── Connect ───────────────────────────────────────────────────────────────

function connectView(main) {
  const origin = location.origin;
  const base = `${origin}/api/db/${enc(state.db)}`;
  const database = state.databases.find((d) => d.name === state.db);
  const table = state.tables.find((t) => t.kind === 'table') ?? { name: 'todos', columns: [{ name: 'title', type: 'TEXT' }] };
  const sample = table.columns.find((c) => !c.primaryKey && !c.generated && c.default == null) ?? { name: 'title' };
  const rows = `${base}/tables/${enc(table.name)}/rows`;

  const snippets = {
    curl: [
      '# List rows (filter with ?column=value, sort with ?order=column.desc)',
      `curl "${rows}?limit=20"`,
      '',
      '# Insert a row',
      `curl -X POST "${rows}" \\`,
      '  -H "Content-Type: application/json" \\',
      `  -d '{"${sample.name}": "Hello"}'`,
      '',
      '# Update and delete by id',
      `curl -X PATCH "${rows}/1" \\`,
      '  -H "Content-Type: application/json" \\',
      `  -d '{"${sample.name}": "Updated"}'`,
      `curl -X DELETE "${rows}/1"`,
      '',
      '# Run any SQL',
      `curl -X POST "${base}/query" \\`,
      '  -H "Content-Type: application/json" \\',
      `  -d '{"sql": "SELECT * FROM \\"${table.name}\\" WHERE id = ?", "params": [1]}'`,
    ].join('\n'),
    js: [
      `import { connect } from '${origin}/client.js';`,
      '',
      `const db = connect('${state.db}', { url: '${origin}' });`,
      `const ${'items'} = db.table('${table.name}');`,
      '',
      `const { rows, total } = await items.list({ limit: 20, order: 'id.desc' });`,
      `const row = await items.insert({ ${sample.name}: 'Hello' });`,
      `await items.update(row.id, { ${sample.name}: 'Updated' });`,
      `await items.delete(row.id);`,
      '',
      `const result = await db.query('SELECT count(*) AS n FROM "${table.name}"');`,
    ].join('\n'),
  };

  const copyRow = (label, value, note) =>
    h(
      'div',
      { class: 'list-row' },
      h('div', { class: 'row-text' }, h('strong', {}, label), h('code', {}, value), note ? h('span', {}, note) : null),
      copyButton(() => value),
    );

  main.replaceChildren(
    toolbar('Connect', `Use “${state.db}” from your project`),
    h(
      'div',
      { class: 'content' },
      h(
        'div',
        { class: 'page' },
        h(
          'section',
          { class: 'group' },
          h('h2', {}, 'Endpoints'),
          h(
            'div',
            { class: 'card' },
            copyRow('REST API', base),
            copyRow('Database file', database.path, 'A plain SQLite file. Any SQLite driver can open it directly.'),
          ),
        ),
        h(
          'section',
          { class: 'group' },
          h(
            'div',
            { class: 'group-head' },
            h('h2', {}, 'Examples'),
            segmented([['curl', 'curl'], ['js', 'JavaScript']], connectTab, (tab) => {
              connectTab = tab;
              connectView(main);
            }),
          ),
          codeBlock(snippets[connectTab]),
          h(
            'p',
            { class: 'footnote' },
            connectTab === 'js'
              ? 'Browsers can import the client by URL. For Node, copy public/client.js into your project.'
              : 'Requests are accepted from this machine only: pages on localhost, scripts and the command line.',
          ),
        ),
      ),
    ),
  );
}

// ── Boot ──────────────────────────────────────────────────────────────────

async function boot() {
  try {
    state.info = await api('GET', '/api/info');
    await loadDatabases();
  } catch (err) {
    $('#main').replaceChildren(emptyState(feather(44), 'Feathre Isn’t Running', err.message));
    return;
  }
  window.addEventListener('hashchange', route);
  // Coming back to the window: pick up whatever projects changed in the meantime.
  window.addEventListener('focus', async () => {
    try {
      await loadDatabases();
    } catch {
      return;
    }
    const current = state.databases.some((d) => d.name === state.db);
    if (current) refreshTables();
    else if (state.db || state.databases.length) route();
  });
  await route();
}

boot();
