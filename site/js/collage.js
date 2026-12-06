// Grid collage. Tiles start scattered below their cells and settle into the grid
// as they scroll into view. Positions come from offsetTop, which ignores transforms,
// so moving a tile never changes where it is measured from.

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const easeOut = (t) => 1 - (1 - t) ** 3;

export function createCollage(grid) {
  const tiles = Array.from(grid.children);
  const seeds = tiles.map((_, i) => {
    const side = i % 2 ? 1 : -1;
    return {
      x: side * (40 + ((i * 37) % 70)),
      y: 120 + ((i * 53) % 110),
      r: side * (2 + ((i * 29) % 4)),
    };
  });

  function update() {
    const vh = window.innerHeight;
    const narrow = window.innerWidth < 680;
    const gridTop = grid.getBoundingClientRect().top;

    tiles.forEach((tile, i) => {
      const top = gridTop + tile.offsetTop;
      const p = easeOut(clamp((vh - top) / (vh * 0.6)));
      const seed = seeds[i];
      const k = 1 - p;
      const x = (narrow ? seed.x * 0.25 : seed.x) * k;
      const y = seed.y * k;
      const r = seed.r * k;
      const s = 0.94 + 0.06 * p;
      tile.style.transform = p >= 1 ? '' : `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${r.toFixed(2)}deg) scale(${s.toFixed(4)})`;
      tile.style.opacity = clamp(p * 1.6).toFixed(3);
    });
  }

  return { update };
}
