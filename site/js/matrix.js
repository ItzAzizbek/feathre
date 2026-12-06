// Dark matrix reveal for the hero.
// Columns of glyphs rain down and leave a quiet field behind them. Inside the field,
// cells that fall within the feather mark light up in the accent colour, so the mark
// is revealed by the rain. The pointer lights up the glyphs around it.

const GLYPHS = 'SELECTFROMWHEREINSERTUPDATEJOINLIMIT0123456789abcdef{}[]()<>=;:*+?#%_/.'
  .split('')
  .filter((ch, i, all) => all.indexOf(ch) === i);

const MONO = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace";
const LEVELS = 12;

// Tones: 0 field (teal), 1 lit (pale teal), 2 mark (orange), 3 head (near white)
const TONES = ['#4fa9ba', '#a9e3ee', '#f26b21', '#eafaff'];

const FEATHER_BODY = 'M20 4C13 3.5 7 7.5 6 14l-.6 4.6L10 18c6.5-1 10.5-7 10-14z';
const FEATHER_STEM = 'M3.5 20.5 8 16';
const FEATHER_QUILL = 'm8 16 7.5-7.5';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function createMatrix(canvas, { reduced = false } = {}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { start() {}, stop() {} };

  let w = 0;
  let h = 0;
  let cw = 14;
  let ch = 19;
  let cols = 0;
  let rows = 0;
  let chars = new Uint8Array(0);
  let noise = new Float32Array(0);
  let mask = new Float32Array(0);
  let colDelay = new Float32Array(0);
  let colSpeed = new Float32Array(0);
  let drops = [];

  const buckets = Array.from({ length: TONES.length * LEVELS }, () => []);
  const pointer = { x: -1e5, y: -1e5 };
  let t0 = performance.now();
  let last = t0;
  let raf = 0;
  let running = false;

  function layout() {
    const rect = canvas.getBoundingClientRect();
    w = Math.max(1, rect.width);
    h = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    cw = Math.round(clamp(w / 92, 12, 18));
    ch = Math.round(cw * 1.38);
    cols = Math.ceil(w / cw) + 1;
    rows = Math.ceil(h / ch) + 1;

    const n = cols * rows;
    chars = new Uint8Array(n);
    noise = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      chars[i] = (Math.random() * GLYPHS.length) | 0;
      noise[i] = Math.random();
    }
    colDelay = new Float32Array(cols);
    colSpeed = new Float32Array(cols);
    drops = [];
    for (let c = 0; c < cols; c++) {
      colDelay[c] = Math.random() * 0.9;
      colSpeed[c] = 24 + Math.random() * 34;
      drops.push({ y: -1, speed: 10 + Math.random() * 16, next: 3 + Math.random() * 10 });
    }
    mask = buildMask();

    ctx.font = `500 ${Math.round(cw * 0.95)}px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
  }

  // Draw the feather into a canvas with one pixel per cell, then read its coverage.
  function buildMask() {
    const off = document.createElement('canvas');
    off.width = cols;
    off.height = rows;
    const o = off.getContext('2d');
    const wide = w >= 680;
    const size = wide ? Math.min(w * 0.44, h * 0.8) : Math.min(w * 0.92, h * 0.5);
    const cx = wide ? w * 0.745 : w * 0.58;
    const cy = wide ? h * 0.5 : h * 0.3;
    const k = size / 24;

    o.setTransform(k / cw, 0, 0, k / ch, (cx - size / 2) / cw, (cy - size / 2) / ch);
    o.fillStyle = '#000';
    o.strokeStyle = '#000';
    o.lineCap = 'round';
    o.fill(new Path2D(FEATHER_BODY));
    o.lineWidth = 1.8;
    o.stroke(new Path2D(FEATHER_STEM));
    o.globalCompositeOperation = 'destination-out';
    o.lineWidth = 1.4;
    o.stroke(new Path2D(FEATHER_QUILL));

    const data = o.getImageData(0, 0, cols, rows).data;
    const out = new Float32Array(cols * rows);
    for (let i = 0; i < out.length; i++) out[i] = data[i * 4 + 3] / 255;
    return out;
  }

  function draw(now) {
    const t = reduced ? 1e4 : (now - t0) / 1000;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    for (const b of buckets) b.length = 0;

    const radius = Math.max(120, w * 0.09);
    const r2 = radius * radius;

    for (let c = 0; c < cols; c++) {
      const head = (t - colDelay[c]) * colSpeed[c];
      if (head < 0) continue;

      const drop = drops[c];
      if (!reduced) {
        if (drop.y < 0 && t > drop.next) drop.y = 0;
        if (drop.y >= 0) {
          drop.y += dt * drop.speed;
          if (drop.y > rows + 10) {
            drop.y = -1;
            drop.next = t + 4 + Math.random() * 12;
          }
        }
      }

      const x = c * cw + cw / 2;
      const dx = x - pointer.x;
      const maxRow = Math.min(rows, Math.ceil(head));

      for (let r = 0; r < maxRow; r++) {
        const i = r * cols + c;
        const since = head - r;
        const m = mask[i];
        let tone = 0;
        let a = 0.05 + noise[i] * 0.11;

        if (m > 0.35) {
          const lit = clamp((since - 2) / 14, 0, 1);
          const pulse = 0.82 + 0.18 * Math.sin(t * 1.7 + noise[i] * 6.28);
          const ma = (0.42 + 0.56 * m) * pulse * lit;
          if (ma > a) {
            a = ma;
            tone = 2;
          }
        }

        if (!reduced && since < 12) a += (1 - since / 12) * 0.6;

        if (drop.y >= 0) {
          const d = drop.y - r;
          if (d >= 0 && d < 9) a += (1 - d / 9) * 0.32;
        }

        const y = r * ch + ch / 2;
        const dy = y - pointer.y;
        const dist2 = dx * dx + dy * dy;
        if (dist2 < r2) {
          const f = 1 - Math.sqrt(dist2) / radius;
          a += f * f * 0.7;
          if (tone === 0) tone = 1;
          if (Math.random() < 0.05 * f) chars[i] = (Math.random() * GLYPHS.length) | 0;
        }

        if (!reduced && since < 1) {
          tone = 3;
          a = 1;
          chars[i] = (Math.random() * GLYPHS.length) | 0;
        } else if (!reduced && Math.random() < 0.0016) {
          chars[i] = (Math.random() * GLYPHS.length) | 0;
        }

        const level = Math.min(LEVELS - 1, Math.floor(clamp(a, 0, 1) * LEVELS));
        if (level > 0) buckets[tone * LEVELS + level].push(i);
      }
    }

    ctx.clearRect(0, 0, w, h);
    for (let tone = 0; tone < TONES.length; tone++) {
      ctx.fillStyle = TONES[tone];
      for (let level = 1; level < LEVELS; level++) {
        const list = buckets[tone * LEVELS + level];
        if (!list.length) continue;
        ctx.globalAlpha = (level + 0.5) / LEVELS;
        for (let k = 0; k < list.length; k++) {
          const i = list[k];
          const c = i % cols;
          const r = (i - c) / cols;
          ctx.fillText(GLYPHS[chars[i]], c * cw + cw / 2, r * ch + ch / 2);
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  function loop(now) {
    draw(now);
    raf = running ? requestAnimationFrame(loop) : 0;
  }

  function start() {
    if (reduced) {
      draw(performance.now());
      return;
    }
    if (running) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(raf);
    raf = 0;
  }

  let resizeTimer = 0;
  const observer = new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const before = `${w}x${h}`;
      const rect = canvas.getBoundingClientRect();
      if (`${Math.max(1, rect.width)}x${Math.max(1, rect.height)}` === before) return;
      layout();
      // A new layout keeps the field revealed rather than replaying the rain.
      t0 = performance.now() - 6000;
      if (reduced || !running) draw(performance.now());
    }, 120);
  });

  layout();
  observer.observe(canvas);

  if (!reduced) {
    const host = canvas.parentElement;
    host.addEventListener('pointermove', (event) => {
      if (event.pointerType === 'touch') return;
      const rect = canvas.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
    });
    host.addEventListener('pointerleave', () => {
      pointer.x = -1e5;
      pointer.y = -1e5;
    });
  }

  return { start, stop };
}
