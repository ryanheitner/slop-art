// Drag, strum, or key across The Kitchen Symphony to play plucked strings.
(() => {
  const figure = [...document.querySelectorAll("figure")].find((el) =>
    el.querySelector('img[src="/art/kitchen.jpg"]')
  );
  if (!figure) return;

  figure.classList.add("symphony");
  figure.tabIndex = 0;
  figure.setAttribute("role", "application");
  figure.setAttribute(
    "aria-label",
    "The Kitchen Symphony. Drag or strum across the painting to play the strings. Arrow keys move, Enter or Space plays a note."
  );
  const img = figure.querySelector("img");
  if (img) img.draggable = false;

  const SCALE = [0, 2, 4, 7, 9];
  const BASE = 146.83; // D3
  let ctx = null;
  let master = null;
  let unlocked = false;
  let dragging = false;
  let lastString = -1;
  let lastY = 0.5;
  let cursor = { x: 0.62, y: 0.42 };
  const voices = [];
  const cache = new Map();

  const surface = () => figure.querySelector(".stage") || img || figure;

  const unlock = () => {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!ctx) {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.22;
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended") ctx.resume();
    unlocked = ctx.state === "running" || ctx.state === "suspended";
  };

  const midiAt = (x, y) => {
    const col = Math.round(Math.min(1, Math.max(0, x)) * 16);
    const fret = Math.round((1 - Math.min(1, Math.max(0, y))) * 6);
    const degree = col + fret;
    const octave = Math.floor(degree / SCALE.length);
    const step = SCALE[((degree % SCALE.length) + SCALE.length) % SCALE.length];
    return 50 + octave * 12 + step; // D3 upward
  };

  const freqOf = (midi) => BASE * 2 ** ((midi - 50) / 12);

  const timbreAt = (x, y) => {
    if (x < 0.38 || y > 0.62) return "cello";
    if (x > 0.7 && y < 0.48) return "violin";
    return "guitar";
  };

  const pluckBuffer = (freq, kind) => {
    const key = `${kind}:${freq.toFixed(2)}`;
    if (cache.has(key)) return cache.get(key);
    const sr = ctx.sampleRate;
    const n = Math.max(2, Math.round(sr / freq));
    const seconds = kind === "cello" ? 2.1 : kind === "violin" ? 1.35 : 1.6;
    const length = Math.floor(sr * seconds);
    const buffer = ctx.createBuffer(1, length, sr);
    const data = buffer.getChannelData(0);
    const brightness = kind === "violin" ? 0.72 : kind === "cello" ? 0.38 : 0.55;
    const decay = kind === "cello" ? 0.996 : kind === "violin" ? 0.992 : 0.994;
    for (let i = 0; i < n; i++) {
      const noise = Math.random() * 2 - 1;
      data[i] = noise * (0.35 + 0.65 * brightness);
    }
    for (let i = n; i < length; i++) {
      const a = data[i - n];
      const b = data[i - n + 1] || a;
      data[i] = decay * ((1 - brightness) * a + brightness * 0.5 * (a + b));
    }
    let peak = 0;
    for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(data[i]));
    if (peak > 0) {
      const norm = 0.9 / peak;
      for (let i = 0; i < length; i++) data[i] *= norm;
    }
    cache.set(key, buffer);
    return buffer;
  };

  const playAt = (x, y, force = 1) => {
    unlock();
    if (!ctx || !master) return;
    const midi = midiAt(x, y);
    const kind = timbreAt(x, y);
    const src = ctx.createBufferSource();
    src.buffer = pluckBuffer(freqOf(midi), kind);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = kind === "violin" ? 4200 : kind === "cello" ? 1800 : 2800;
    filter.Q.value = kind === "cello" ? 0.7 : 0.9;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const amp = 0.18 + 0.55 * Math.min(1, force);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(amp, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (kind === "cello" ? 1.9 : 1.35));
    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    src.start(now);
    src.stop(now + 2.2);
    voices.push(src);
    if (voices.length > 10) {
      const old = voices.shift();
      try { old.stop(); } catch { /* already ended */ }
    }
    src.onended = () => {
      const i = voices.indexOf(src);
      if (i >= 0) voices.splice(i, 1);
    };
  };

  const pointOn = (clientX, clientY) => {
    const r = surface().getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return null;
    if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return null;
    return {
      x: (clientX - r.left) / r.width,
      y: (clientY - r.top) / r.height,
      n: r.width > r.height ? 16 : 12,
    };
  };

  const stringOf = (p) => Math.max(0, Math.min(p.n - 1, Math.floor(p.x * p.n)));

  const strumTo = (clientX, clientY, force) => {
    const p = pointOn(clientX, clientY);
    if (!p) return;
    cursor = { x: p.x, y: p.y };
    const s = stringOf(p);
    if (lastString < 0) {
      playAt(p.x, p.y, force);
      lastString = s;
      lastY = p.y;
      return;
    }
    if (s === lastString && Math.abs(p.y - lastY) < 0.045) return;
    const dir = s === lastString ? 0 : Math.sign(s - lastString);
    if (dir === 0) {
      playAt(p.x, p.y, force * 0.85);
    } else {
      for (let i = lastString + dir; dir > 0 ? i <= s : i >= s; i += dir) {
        const x = (i + 0.5) / p.n;
        playAt(x, p.y, force);
      }
    }
    lastString = s;
    lastY = p.y;
  };

  const onPointerDown = (e) => {
    unlock();
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const p = pointOn(e.clientX, e.clientY);
    if (!p) return;
    dragging = true;
    lastString = -1;
    figure.setPointerCapture?.(e.pointerId);
    strumTo(e.clientX, e.clientY, 0.9);
  };

  const onPointerMove = (e) => {
    const over = pointOn(e.clientX, e.clientY);
    if (!over) {
      if (!dragging) lastString = -1;
      return;
    }
    if (dragging) {
      strumTo(e.clientX, e.clientY, e.pointerType === "touch" ? 0.8 : 1);
      return;
    }
    if (e.pointerType === "mouse" && unlocked) {
      strumTo(e.clientX, e.clientY, 0.55);
    }
  };

  const endDrag = () => {
    dragging = false;
    lastString = -1;
  };

  figure.addEventListener("pointerdown", onPointerDown);
  figure.addEventListener("pointermove", onPointerMove);
  figure.addEventListener("pointerup", endDrag);
  figure.addEventListener("pointercancel", endDrag);
  figure.addEventListener("lostpointercapture", endDrag);

  figure.addEventListener("keydown", (e) => {
    unlock();
    const stepX = 1 / 16;
    const stepY = 0.08;
    if (e.key === "ArrowRight") { cursor.x = Math.min(1, cursor.x + stepX); e.preventDefault(); }
    else if (e.key === "ArrowLeft") { cursor.x = Math.max(0, cursor.x - stepX); e.preventDefault(); }
    else if (e.key === "ArrowUp") { cursor.y = Math.max(0, cursor.y - stepY); e.preventDefault(); }
    else if (e.key === "ArrowDown") { cursor.y = Math.min(1, cursor.y + stepY); e.preventDefault(); }
    else if (e.key === "Enter" || e.key === " ") {
      playAt(cursor.x, cursor.y, 1);
      e.preventDefault();
      return;
    } else if (/^[1-9]$/.test(e.key)) {
      const i = Number(e.key) - 1;
      cursor.x = (i + 0.5) / 9;
      playAt(cursor.x, cursor.y, 1);
      e.preventDefault();
      return;
    } else {
      return;
    }
    playAt(cursor.x, cursor.y, 0.9);
  });

  addEventListener("pointerdown", unlock, { passive: true });
  addEventListener("keydown", unlock, { passive: true });
  addEventListener("touchstart", unlock, { passive: true });
})();
