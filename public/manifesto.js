(() => {
  const section = document.getElementById("longing");
  const audio = document.getElementById("cello-audio");
  const button = document.getElementById("cello-play");
  const status = document.getElementById("cello-status");

  if (!section || !audio || !button || !status) return;

  let started = false;

  const setStatus = (text) => {
    status.hidden = !text;
    status.textContent = text || "";
  };

  const playCello = async () => {
    if (started) return;
    try {
      audio.currentTime = 0;
      await audio.play();
      started = true;
      button.hidden = true;
      setStatus("The glass cello is playing.");
    } catch {
      button.hidden = false;
      setStatus("Browsers wait for a tap before sound can start.");
    }
  };

  button.addEventListener("click", () => {
    playCello();
  });

  audio.addEventListener("ended", () => {
    setStatus("");
  });

  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        playCello();
      }
    },
    { threshold: 0.35 }
  );

  observer.observe(section);
})();

// Overflow wall: 100 tiles standing in for the thousand, one kept.
(() => {
  const wall = document.getElementById("overflow-wall");
  const wrap = document.getElementById("overflow");
  const button = document.getElementById("overflow-choose");
  const count = document.getElementById("overflow-count");
  const note = document.getElementById("overflow-note");
  if (!wall || !wrap || !button || !count || !note) return;

  const plates = [
    "/art/glass-cello.jpg",
    "/art/nine-hundred.jpg",
    "/art/staircase.jpg",
    "/art/museum.jpg",
    "/art/kitchen.jpg",
    "/art/last-sky.jpg",
  ];

  // Deterministic pseudo-random so every visitor argues with the same wall.
  let seed = 999;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };

  const TOTAL = 100;
  const keptIndex = 42; // the forty-third attempt
  const fragment = document.createDocumentFragment();

  for (let i = 0; i < TOTAL; i++) {
    const tile = document.createElement("div");
    tile.className = "overflow-tile" + (i === keptIndex ? " kept" : "");
    const img = document.createElement("img");
    img.src = plates[Math.floor(rand() * plates.length)];
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    const x = Math.floor(rand() * 100);
    const y = Math.floor(rand() * 100);
    const hue = Math.floor(rand() * 70) - 35;
    const sat = (0.55 + rand() * 1.1).toFixed(2);
    const con = (0.85 + rand() * 0.45).toFixed(2);
    const scale = (1.6 + rand() * 2.2).toFixed(2);
    img.style.objectPosition = `${x}% ${y}%`;
    img.style.transform = `scale(${scale})`;
    img.style.filter = `hue-rotate(${hue}deg) saturate(${sat}) contrast(${con})`;
    if (i === keptIndex) {
      img.src = "/art/nine-hundred.jpg";
      img.style.objectPosition = "50% 42%";
      img.style.transform = "scale(1.35)";
      img.style.filter = "none";
    }
    tile.appendChild(img);
    fragment.appendChild(tile);
  }
  wall.appendChild(fragment);

  let chosen = false;
  button.addEventListener("click", () => {
    if (chosen) {
      wrap.classList.remove("chosen");
      count.textContent = "1,000";
      note.textContent =
        "Every tile is a crop, a filter, a wrong turn of the six plates on this page. Overflow is cheap. Choosing is the work.";
      button.textContent = "Throw away nine hundred and ninety-nine";
      chosen = false;
      return;
    }
    chosen = true;
    wrap.classList.add("chosen");
    button.textContent = "Overflow again";
    note.textContent =
      "One kept: the forty-third tile. The machine said yes to all of them. No was the human's half of the work.";

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      count.textContent = "1";
      return;
    }
    const start = performance.now();
    const duration = 1400;
    const tick = (now) => {
      const t = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      const value = Math.max(1, Math.round(1000 - eased * 999));
      count.textContent = value.toLocaleString("en-GB");
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
})();
