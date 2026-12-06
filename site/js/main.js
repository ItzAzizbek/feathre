import { prepare, play, settle } from './decode.js';
import { createMatrix } from './matrix.js';
import { createRift } from './rift.js';
import { createCollage } from './collage.js';
import { createLiquid } from './liquid.js';

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

// Run each part on its own, so one failing never takes the rest of the page down.
function safely(name, fn) {
  try {
    return fn();
  } catch (error) {
    console.error(`[feathre] ${name}:`, error);
    return null;
  }
}

/** Start and stop an animation as its element enters and leaves the viewport. */
function whileVisible(el, anim, margin = '0px') {
  if (!el || !anim) return;
  new IntersectionObserver(
    ([entry]) => (entry.isIntersecting ? anim.start() : anim.stop()),
    { rootMargin: margin },
  ).observe(el);
}

// ── Headings ───────────────────────────────────────────────────────────────

const decodables = $$('[data-decode]');

safely('decode', () => {
  if (reduced) {
    decodables.forEach(settle);
    return;
  }
  decodables.forEach(prepare);

  const hero = decodables.find((el) => el.dataset.decode === 'hero');
  if (hero) setTimeout(() => play(hero, { sweep: 900 }), 240);

  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        io.unobserve(entry.target);
        play(entry.target);
      }
    },
    { threshold: 0.6 },
  );
  decodables.filter((el) => !el.dataset.decode).forEach((el) => io.observe(el));
});

// ── Hero field ─────────────────────────────────────────────────────────────

safely('matrix', () => {
  const canvas = $('.hero-field');
  const field = createMatrix(canvas, { reduced });
  if (reduced) field.start();
  else whileVisible($('.hero'), field);
});

// ── Rift, collage, navigation: all follow the scroll position ──────────────

const nav = $('.nav');
const sections = $$('main > section');
const riftSection = $('.rift');

const rift = reduced
  ? null
  : safely('rift', () =>
      createRift(riftSection, {
        onReveal: () => play($('#dash-title')),
      }),
    );

if (!rift) {
  safely('rift fallback', () => {
    for (const el of $$('.rift-piece, .rift-backing')) el.style.display = 'none';
    const title = $('#dash-title');
    if (reduced) settle(title);
    else play(title);
  });
}

const collage = reduced ? null : safely('collage', () => createCollage($('.collage')));

function navTheme() {
  const y = 32;
  for (const section of sections) {
    const rect = section.getBoundingClientRect();
    if (rect.top <= y && rect.bottom > y) {
      if (section === riftSection && rift) return rift.progress < 0.56 ? 'dark' : 'light';
      return section.dataset.theme || 'dark';
    }
  }
  return 'dark';
}

let queued = false;
function update() {
  queued = false;
  safely('rift update', () => rift?.update());
  safely('collage update', () => collage?.update());
  nav.dataset.theme = navTheme();
  nav.classList.toggle('scrolled', window.scrollY > 8);
}

function queue() {
  if (!queued) {
    queued = true;
    requestAnimationFrame(update);
  }
}

// Links to the dashboard land after the tear, where the dashboard is fully open.
if (rift) {
  for (const link of $$('a[href="#dashboard"]')) {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      const top = riftSection.getBoundingClientRect().top + window.scrollY;
      const travel = riftSection.offsetHeight - window.innerHeight;
      window.scrollTo({ top: top + travel * 0.9, behavior: 'smooth' });
      history.pushState(null, '', '#dashboard');
    });
  }
}

window.addEventListener('scroll', queue, { passive: true });
window.addEventListener('resize', queue);
update();

// ── Dashboard replica: a cell gets edited every few seconds ────────────────

safely('dashboard', () => {
  if (reduced) return;
  const dash = $('.dash');
  const cells = $$('.v-done', dash);
  let visible = false;
  let index = 2;
  let timers = [];

  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
  }).observe(dash);

  const later = (fn, ms) => timers.push(setTimeout(fn, ms));

  function edit() {
    timers = [];
    const ready = visible && (!rift || rift.open) && document.visibilityState === 'visible';
    if (ready) {
      const cell = cells[index % cells.length];
      index += 4;
      const next = cell.textContent.trim() === '1' ? '0' : '1';
      const value = document.createElement('span');
      value.className = 'cell-v';
      value.textContent = cell.textContent.trim();
      cell.replaceChildren(value);
      cell.classList.add('editing');
      later(() => {
        value.textContent = next;
      }, 650);
      later(() => {
        cell.classList.remove('editing');
        cell.replaceChildren(next);
        cell.classList.remove('saved');
        void cell.offsetWidth;
        cell.classList.add('saved');
      }, 1250);
    }
    later(edit, ready ? 3200 : 800);
  }
  edit();
});

// ── Liquid wordmark ────────────────────────────────────────────────────────

safely('liquid', () => {
  const container = $('.liquid');
  const liquid = createLiquid(container, { reduced });
  whileVisible(container, liquid, '100px 0px');
});

// ── Tabs ───────────────────────────────────────────────────────────────────

safely('tabs', () => {
  const tabs = $$('[role="tab"]');
  function select(tab, focus) {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(t.getAttribute('aria-controls'));
      panel.hidden = !on;
      const note = $(`[data-note-for="${panel.id}"]`);
      if (note) note.hidden = !on;
    }
    if (focus) tab.focus();
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(tab, false));
    tab.addEventListener('keydown', (event) => {
      let next = null;
      if (event.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
      else if (event.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (event.key === 'Home') next = tabs[0];
      else if (event.key === 'End') next = tabs[tabs.length - 1];
      if (next) {
        event.preventDefault();
        select(next, true);
      }
    });
  });
});

// ── Copy buttons ───────────────────────────────────────────────────────────

safely('copy', () => {
  const live = $('#live');

  async function write(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch {
        // Fall through to the older way below.
      }
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) throw new Error('Copy failed');
  }

  for (const button of $$('.copy')) {
    const use = $('use', button);
    const label = button.getAttribute('aria-label');
    let timer = 0;
    button.addEventListener('click', async () => {
      const target = button.dataset.copyTarget ? $(button.dataset.copyTarget, button.closest('.code-panel')) : null;
      const text = target ? target.textContent : button.dataset.copy;
      try {
        await write(text);
      } catch {
        live.textContent = 'Copying didn’t work. Select the text and copy it instead.';
        return;
      }
      clearTimeout(timer);
      button.classList.add('done');
      use.setAttribute('href', '#i-check');
      button.setAttribute('aria-label', 'Copied');
      live.textContent = 'Copied to the clipboard.';
      timer = setTimeout(() => {
        button.classList.remove('done');
        use.setAttribute('href', '#i-copy');
        button.setAttribute('aria-label', label);
      }, 1600);
    });
  }
});
