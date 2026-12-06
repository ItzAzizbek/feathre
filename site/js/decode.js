// Matrix decode: a heading starts as shifting glyphs and settles, left to right, into its text.
// Each letter keeps its own width while it is a glyph, so lines never reflow.

const POOL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789{}[]<>=;:*+#%/_';
const pick = () => POOL[(Math.random() * POOL.length) | 0];

const states = new WeakMap();

/** Swap the element's text for per-letter spans, all hidden. Safe to call more than once. */
export function prepare(el) {
  let state = states.get(el);
  if (state) return state;

  const original = Array.from(el.childNodes, (node) => node.cloneNode(true));
  const label = el.getAttribute('aria-label');
  const chars = [];

  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);

  for (const node of nodes) {
    const fragment = document.createDocumentFragment();
    for (const part of node.data.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        fragment.append(part);
        continue;
      }
      const word = document.createElement('span');
      word.className = 'dw';
      for (const ch of part) {
        const span = document.createElement('span');
        span.className = 'dc';
        span.textContent = ch;
        span.dataset.g = '';
        word.append(span);
        chars.push(span);
      }
      fragment.append(word);
    }
    node.replaceWith(fragment);
  }

  el.setAttribute('aria-label', el.textContent.replace(/\s+/g, ' ').trim());
  el.dataset.decoded = 'pending';
  state = { original, label, chars, played: false };
  states.set(el, state);
  return state;
}

/** Put the original text back exactly as it was. */
function restore(el, state) {
  el.replaceChildren(...state.original);
  if (state.label == null) el.removeAttribute('aria-label');
  else el.setAttribute('aria-label', state.label);
  el.dataset.decoded = 'done';
}

/** Run the decode once. Resolves when the text is final. */
export function play(el, { sweep = 760, settle = 340 } = {}) {
  const state = prepare(el);
  if (state.played) return Promise.resolve();
  state.played = true;

  const n = state.chars.length;
  if (!n) {
    restore(el, state);
    return Promise.resolve();
  }
  const step = Math.min(30, sweep / n);
  const starts = state.chars.map((_, i) => i * step);
  const ends = starts.map((s) => s + settle + Math.random() * 240);

  return new Promise((done) => {
    const t0 = performance.now();
    let lastSwap = -Infinity;

    function tick(now) {
      const t = now - t0;
      const swap = now - lastSwap > 50;
      if (swap) lastSwap = now;
      let pending = 0;
      for (let i = 0; i < n; i++) {
        const span = state.chars[i];
        if (t >= ends[i]) {
          if ('g' in span.dataset) delete span.dataset.g;
          continue;
        }
        pending++;
        if (t >= starts[i] && swap) span.dataset.g = pick();
      }
      if (pending) requestAnimationFrame(tick);
      else {
        restore(el, state);
        done();
      }
    }
    requestAnimationFrame(tick);
  });
}

/** Show the final text with no animation. */
export function settle(el) {
  const state = states.get(el);
  if (state) {
    state.played = true;
    restore(el, state);
  } else {
    el.dataset.decoded = 'done';
  }
}
