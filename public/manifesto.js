(() => {
  let audioUnlocked = false;

  const unlockAudio = () => {
    if (audioUnlocked) return;
    audioUnlocked = true;
  };

  document.addEventListener("pointerdown", unlockAudio, { once: true });
  document.addEventListener("keydown", unlockAudio, { once: true });

  let kitchenAudio = null;

  const KITCHEN_CLIPS = {
    kettle: "/audio/kitchen/kettle.mp3",
    violin: "/audio/kitchen/violin.mp3",
    cello: "/audio/kitchen/cello.mp3",
    "double-bass": "/audio/kitchen/double-bass.mp3",
    clarinet: "/audio/kitchen/clarinet.mp3",
    "french-horn": "/audio/kitchen/french-horn.mp3",
    tuba: "/audio/kitchen/tuba.mp3",
  };

  const initKitchenSymphony = () => {
    const stage = document.querySelector(".kitchen-stage");
    if (!stage) return;

    kitchenAudio = new Audio();

    const playHotspot = async (button) => {
      if (!audioUnlocked) return;

      const sound = button.dataset.sound;
      const src = KITCHEN_CLIPS[sound];
      if (!src) return;

      if (kitchenAudio.src !== new URL(src, window.location.href).href) {
        kitchenAudio.src = src;
      }

      kitchenAudio.currentTime = 0;

      const celloAudio = document.getElementById("cello-audio");
      if (celloAudio && !celloAudio.paused) {
        celloAudio.pause();
      }

      try {
        await kitchenAudio.play();
      } catch {
        /* autoplay policy or missing file */
      }
    };

    stage.querySelectorAll(".kitchen-hotspot").forEach((button) => {
      button.addEventListener("pointerenter", () => playHotspot(button));
      button.addEventListener("focus", () => playHotspot(button));
      button.addEventListener("click", () => playHotspot(button));
    });
  };

  const initCelloCue = () => {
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
        if (kitchenAudio && !kitchenAudio.paused) {
          kitchenAudio.pause();
        }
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
      unlockAudio();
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
  };

  initCelloCue();
  initKitchenSymphony();
})();
