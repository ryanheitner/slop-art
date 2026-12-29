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
