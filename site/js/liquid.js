// Liquid distortion on the closing wordmark. The wordmark is drawn into a texture and a
// fragment shader pushes it around: ripples where the pointer moves, a lens that follows
// it, and a slow drift so it never sits perfectly still. Falls back to plain text when
// WebGL is not available.

const DISPLAY = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Helvetica Neue', Helvetica, Arial, sans-serif";
const INK = '#061418';
const TEXT = '#e6f0f2';
const ACCENT = '#f26b21';
const MAX_DROPS = 12;

const VERTEX = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAGMENT = `
precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_res;
uniform float u_time;
uniform float u_drift;
uniform vec3 u_lens;
uniform vec4 u_drops[${MAX_DROPS}];

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / u_res.y;
  vec2 off = vec2(0.0);

  for (int i = 0; i < ${MAX_DROPS}; i++) {
    vec4 d = u_drops[i];
    if (d.w <= 0.0) continue;
    vec2 dir = uv - d.xy;
    dir.x *= aspect;
    float r = length(dir);
    float front = d.z * 0.42;
    float band = exp(-pow((r - front) * 7.0, 2.0));
    float decay = exp(-d.z * 1.5);
    float wave = sin((r - front) * 42.0) * band * decay * d.w;
    off += (dir / max(r, 0.0001)) * wave * 0.028;
  }

  vec2 ld = uv - u_lens.xy;
  ld.x *= aspect;
  float lr2 = dot(ld, ld);
  off -= ld * exp(-lr2 * 18.0) * 0.2 * u_lens.z;

  off.x /= aspect;
  off += u_drift * 0.0035 * vec2(sin(uv.y * 7.0 + u_time * 0.8), cos(uv.x * 4.0 + u_time * 0.6));

  vec4 base = texture2D(u_tex, uv + off);
  float r = texture2D(u_tex, uv + off * 1.22).r;
  float b = texture2D(u_tex, uv + off * 0.8).b;
  vec3 col = vec3(r, base.g, b);
  float sheen = clamp(length(off) * 9.0, 0.0, 0.5) * base.g;
  col += vec3(0.95, 0.42, 0.13) * sheen;
  gl_FragColor = vec4(col, 1.0);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(log || 'Shader failed to compile');
  }
  return shader;
}

/** Draw the wordmark (feather + "Feathre") centred into a 2D canvas of the given size. */
function paintWordmark(target, width, height) {
  target.width = width;
  target.height = height;
  const c = target.getContext('2d');
  c.fillStyle = INK;
  c.fillRect(0, 0, width, height);

  let size = height * 0.86;
  const fit = () => {
    c.font = `700 ${size}px ${DISPLAY}`;
    const text = c.measureText('Feathre').width - size * 0.055 * 6;
    const mark = size * 0.74;
    return { text, mark, gap: size * 0.05 };
  };
  let m = fit();
  const room = width * 0.94;
  const total = () => m.mark + m.gap + m.text;
  if (total() > room) {
    size *= room / total();
    m = fit();
  }

  const left = (width - total()) / 2;
  const metrics = c.measureText('F');
  const capHeight = metrics.actualBoundingBoxAscent || size * 0.72;
  const baseline = height / 2 + capHeight / 2;

  // Feather mark, scaled from its 24 unit box to sit on the baseline.
  const k = m.mark / 24;
  c.save();
  c.translate(left, baseline - m.mark * 0.92);
  c.scale(k, k);
  c.fillStyle = ACCENT;
  c.strokeStyle = ACCENT;
  c.lineCap = 'round';
  c.fill(new Path2D('M20 4C13 3.5 7 7.5 6 14l-.6 4.6L10 18c6.5-1 10.5-7 10-14z'));
  c.lineWidth = 1.8;
  c.stroke(new Path2D('M3.5 20.5 8 16'));
  c.strokeStyle = INK;
  c.lineWidth = 1.4;
  c.stroke(new Path2D('m8 16 7.5-7.5'));
  c.restore();

  // Wordmark with tight tracking, drawn letter by letter.
  c.fillStyle = TEXT;
  c.textBaseline = 'alphabetic';
  let x = left + m.mark + m.gap;
  for (const ch of 'Feathre') {
    c.fillText(ch, x, baseline);
    x += c.measureText(ch).width - size * 0.055;
  }
}

export function createLiquid(container, { reduced = false } = {}) {
  const canvas = container.querySelector('canvas');
  const fallback = () => {
    container.classList.add('fallback');
    return { start() {}, stop() {} };
  };

  let gl;
  try {
    gl = canvas.getContext('webgl', { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
  } catch {
    gl = null;
  }
  if (!gl) return fallback();

  let program;
  try {
    program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'Link failed');
  } catch {
    return fallback();
  }
  gl.useProgram(program);

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, 'a_pos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const u = {
    tex: gl.getUniformLocation(program, 'u_tex'),
    res: gl.getUniformLocation(program, 'u_res'),
    time: gl.getUniformLocation(program, 'u_time'),
    drift: gl.getUniformLocation(program, 'u_drift'),
    lens: gl.getUniformLocation(program, 'u_lens'),
    drops: gl.getUniformLocation(program, 'u_drops'),
  };

  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.uniform1i(u.tex, 0);

  const source = document.createElement('canvas');
  const drops = [];
  const dropData = new Float32Array(MAX_DROPS * 4);
  const lens = { x: 0.5, y: 0.5, k: 0, target: 0 };
  let lastDrop = { x: -1, y: -1, t: 0 };
  let lastPointer = 0;
  let nextAmbient = 0;
  let running = false;
  let raf = 0;
  let last = performance.now();
  const t0 = last;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const maxSide = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
    const dpr = Math.min(window.devicePixelRatio || 1, 2, maxSide / rect.width, 4096 / rect.width);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    canvas.width = width;
    canvas.height = height;
    gl.viewport(0, 0, width, height);
    paintWordmark(source, width, height);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.uniform2f(u.res, width, height);
    render(performance.now());
  }

  function addDrop(x, y, strength) {
    drops.push({ x, y, age: 0, strength });
    if (drops.length > MAX_DROPS) drops.shift();
  }

  function render(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const time = (now - t0) / 1000;

    if (!reduced) {
      for (const d of drops) d.age += dt;
      while (drops.length && drops[0].age > 3) drops.shift();

      // With no pointer around, let a drop fall now and then so touch screens see it move.
      if (now - lastPointer > 2500 && now > nextAmbient) {
        addDrop(0.2 + Math.random() * 0.6, 0.3 + Math.random() * 0.4, 0.55);
        nextAmbient = now + 1700 + Math.random() * 1600;
      }
      lens.k += (lens.target - lens.k) * Math.min(1, dt * 6);
    }

    dropData.fill(0);
    drops.forEach((d, i) => {
      dropData.set([d.x, d.y, d.age, d.strength], i * 4);
    });
    gl.uniform4fv(u.drops, dropData);
    gl.uniform3f(u.lens, lens.x, lens.y, lens.k);
    gl.uniform1f(u.time, time);
    gl.uniform1f(u.drift, reduced ? 0 : 1);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  function loop(now) {
    render(now);
    raf = running ? requestAnimationFrame(loop) : 0;
  }

  function start() {
    if (reduced || running) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(raf);
    raf = 0;
  }

  if (!reduced) {
    container.addEventListener('pointermove', (event) => {
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width;
      const y = 1 - (event.clientY - rect.top) / rect.height;
      const now = performance.now();
      lastPointer = now;
      lens.x = x;
      lens.y = y;
      lens.target = event.pointerType === 'touch' ? 0 : 1;

      const dx = (x - lastDrop.x) * rect.width;
      const dy = (y - lastDrop.y) * rect.height;
      const moved = Math.hypot(dx, dy);
      if (moved > 26 || now - lastDrop.t > 140) {
        const speed = moved / Math.max(16, now - lastDrop.t);
        addDrop(x, y, Math.min(1, 0.3 + speed * 0.5));
        lastDrop = { x, y, t: now };
      }
    });
    container.addEventListener('pointerleave', () => {
      lens.target = 0;
    });
    container.addEventListener('pointerdown', (event) => {
      const rect = canvas.getBoundingClientRect();
      lastPointer = performance.now();
      addDrop((event.clientX - rect.left) / rect.width, 1 - (event.clientY - rect.top) / rect.height, 1);
    });
  }

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    stop();
    container.classList.add('fallback');
  });

  let resizeTimer = 0;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 100);
  }).observe(canvas);
  resize();

  return { start, stop };
}
