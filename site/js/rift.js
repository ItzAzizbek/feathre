// Rift transition. The dark statement cracks along a jagged line, then its two halves
// pull apart to uncover the light dashboard underneath. Driven by scroll position.

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// Small seeded generator so the crack has the same shape on every visit.
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A fracture: short irregular steps that wander around a shallow diagonal,
// with the odd sharp kink. Coordinates are percentages of the piece.
function crack() {
  const rand = seeded(23);
  const points = [[0, 57]];
  let x = 0;
  let drift = 0;
  while (x < 100) {
    x = Math.min(100, x + 0.8 + rand() * 3.2);
    const kink = rand() < 0.14 ? (rand() - 0.5) * 7 : 0;
    drift = drift * 0.55 + (rand() - 0.5) * 2.6 + kink;
    const base = 57 - (x / 100) * 13;
    const y = x >= 100 ? base : base + Math.max(-6, Math.min(6, drift));
    points.push([Number(x.toFixed(2)), Number(y.toFixed(2))]);
  }
  return points;
}

// Phases along the section's scroll progress.
const CRACK = [0.1, 0.3];
const SPLIT = [0.3, 0.82];

export function createRift(section, { onReveal } = {}) {
  const top = section.querySelector('.rift-top');
  const bottom = section.querySelector('.rift-bottom');
  const backing = section.querySelector('.rift-backing');
  const under = section.querySelector('.rift-under');
  const edges = section.querySelectorAll('.rift-edge');

  const points = crack();
  const line = points.map(([x, y]) => `${x}% ${y}%`);
  top.style.clipPath = `polygon(0% 0%, 100% 0%, ${line.slice().reverse().join(', ')})`;
  bottom.style.clipPath = `polygon(${line.join(', ')}, 100% 100%, 0% 100%)`;
  const d = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
  for (const svg of edges) svg.querySelector('path').setAttribute('d', d);

  let revealed = false;
  let progress = 0;

  function update() {
    const rect = section.getBoundingClientRect();
    const travel = rect.height - window.innerHeight;
    progress = travel > 0 ? clamp(-rect.top / travel) : 0;

    const c = clamp((progress - CRACK[0]) / (CRACK[1] - CRACK[0]));
    const s = easeInOut(clamp((progress - SPLIT[0]) / (SPLIT[1] - SPLIT[0])));

    // The crack runs across from left to right.
    const draw = `inset(-20% ${(100 - c * 100).toFixed(2)}% -20% 0)`;
    for (const svg of edges) {
      svg.style.clipPath = draw;
      svg.style.opacity = c > 0 ? '1' : '0';
    }

    // While the crack forms, the halves tremble and open a hairline seam.
    const shake = s === 0 && c > 0 && c < 1 ? Math.sin(progress * 900) * 2.2 * (1 - c) : 0;
    const seam = c * 3;
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    top.style.transform = `translate3d(${(-s * vw * 0.04 + shake).toFixed(2)}px, ${(-seam - s * vh * 0.9).toFixed(2)}px, 0) rotate(${(-s * 4).toFixed(3)}deg)`;
    bottom.style.transform = `translate3d(${(s * vw * 0.04 - shake).toFixed(2)}px, ${(seam + s * vh * 0.9).toFixed(2)}px, 0) rotate(${(s * 3).toFixed(3)}deg)`;

    const gone = s >= 1;
    top.style.visibility = gone ? 'hidden' : 'visible';
    bottom.style.visibility = gone ? 'hidden' : 'visible';
    backing.style.visibility = s > 0 ? 'hidden' : 'visible';

    under.style.transform = `translate3d(0, ${((1 - s) * 5).toFixed(2)}vh, 0) scale(${(0.93 + s * 0.07).toFixed(4)})`;
    under.style.opacity = (0.35 + s * 0.65).toFixed(3);

    if (!revealed && s > 0.45) {
      revealed = true;
      onReveal?.();
    }
  }

  return {
    update,
    get progress() {
      return progress;
    },
    get open() {
      return progress >= SPLIT[1];
    },
  };
}
