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
