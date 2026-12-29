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

(() => {
  const image = document.querySelector("#museum img");
  const button = document.querySelector("#museum .motion-control");
  if (!image || !button) return;

  const still = image.src;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  // GIFs have no pause API. Restore the original painting to stop motion.
  function setPlaying(playing) {
    image.src = playing ? image.dataset.animation : still;
    button.classList.toggle("playing", playing);
    button.title = playing ? "Pause museum animation" : "Play museum animation";
    button.setAttribute("aria-label", button.title);
  }

  button.addEventListener("click", () => setPlaying(image.src === still));
  reduced.addEventListener("change", () => setPlaying(!reduced.matches));
  image.addEventListener("error", () => {
    if (image.src !== still) image.src = still;
    button.hidden = true;
  });

  setPlaying(!reduced.matches);
  button.hidden = false;
})();
