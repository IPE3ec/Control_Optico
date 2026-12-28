(() => {
  const ENABLED_KEY = "control-optico-notifications-enabled";
  const TOAST_ID = "control-optico-toast";
  let enabled = false;
  let audioCtx = null;
  let toastEl = null;

  function ensureAudio() {
    if (!audioCtx) {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return null;
      try {
        audioCtx = new AudioCtor();
      } catch {
        return null;
      }
    }
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function playChime() {
    try {
      const ctx = ensureAudio();
      if (!ctx) return;
      const start = ctx.currentTime;
      const notes = [
        { freq: 880, at: 0, dur: 0.18 },
        { freq: 1174.66, at: 0.16, dur: 0.22 },
      ];
      notes.forEach(({ freq, at, dur }) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, start + at);
        gain.gain.exponentialRampToValueAtTime(0.22, start + at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + at + dur);
        osc.connect(gain).connect(ctx.destination);
        osc.start(start + at);
        osc.stop(start + at + dur + 0.05);
      });
    } catch {
      /* audio not available */
    }
  }

  function speak(text) {
    try {
      if (!("speechSynthesis" in window)) return;
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "es-EC";
      utterance.rate = 1;
      utterance.pitch = 1;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    } catch {
      /* speech not available */
    }
  }

  function ensureToast() {
    if (toastEl && toastEl.isConnected) return toastEl;
    toastEl = document.createElement("div");
    toastEl.id = TOAST_ID;
    toastEl.setAttribute("role", "status");
    toastEl.setAttribute("aria-live", "polite");
    toastEl.className =
      "fixed top-4 right-4 z-[100] max-w-sm rounded-xl border border-outline-variant bg-surface px-4 py-3 shadow-xl";
    toastEl.style.display = "none";
    document.body.appendChild(toastEl);
    return toastEl;
  }

  function showToast(title, message) {
    const el = ensureToast();
    el.replaceChildren();
    const strong = document.createElement("strong");
    strong.textContent = title;
    const p = document.createElement("p");
    p.className = "mt-1 text-sm text-on-surface-variant";
    p.textContent = message || "";
    el.append(strong, p);
    el.style.display = "block";
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      el.style.display = "none";
    }, 8000);
  }

  function notify(title, message, options = {}) {
    const doSpeak = options.speak !== false && enabled;
    if (options.sound !== false) playChime();
    showToast(title, message);
    if (doSpeak) speak(`${title}. ${message || ""}`.trim());
  }

  function enable() {
    if (enabled) return;
    enabled = true;
    try {
      localStorage.setItem(ENABLED_KEY, "1");
    } catch {
      /* storage unavailable */
    }
    ensureAudio();
    showToast("Notificaciones activadas", "Recibirás avisos con sonido y voz.");
  }

  function disable() {
    enabled = false;
    try {
      localStorage.removeItem(ENABLED_KEY);
    } catch {
      /* storage unavailable */
    }
    try {
      window.speechSynthesis?.cancel?.();
    } catch {
      /* ignore */
    }
    if (toastEl) toastEl.style.display = "none";
  }

  function isEnabled() {
    return enabled;
  }

  function readEnabled() {
    try {
      enabled = localStorage.getItem(ENABLED_KEY) === "1";
    } catch {
      enabled = false;
    }
  }

  function watchNew(fetchIds, storageKey, onNew, options = {}) {
    const {
      intervalMs = 45000,
      silentFirst = true,
      announceAllOnStart = false,
    } = options;
    let baseline = null;
    let timer = null;

    const snapshotKey = `control-optico-snapshot:${storageKey}`;

    const readIds = () => {
      try {
        const raw = localStorage.getItem(snapshotKey);
        return raw ? new Set(JSON.parse(raw)) : null;
      } catch {
        return null;
      }
    };

    const writeIds = (ids) => {
      try {
        localStorage.setItem(snapshotKey, JSON.stringify([...ids]));
      } catch {
        /* storage unavailable */
      }
    };

    const run = async (first) => {
      try {
        const ids = await fetchIds();
        if (!Array.isArray(ids)) return;
        const current = new Set(ids.map(String));
        const prev = first ? null : readIds();
        if (first && silentFirst) {
          writeIds(current);
          baseline = current;
          return;
        }
        if (!prev) {
          writeIds(current);
          baseline = current;
          return;
        }
        const fresh = ids
          .map(String)
          .filter((id) => !prev.has(id));
        writeIds(current);
        baseline = current;
        if (fresh.length && enabled) {
          if (typeof onNew === "function") onNew(fresh, ids);
        }
      } catch {
        /* keep watching */
      }
    };

    const start = () => {
      run(silentFirst && !announceAllOnStart);
      if (timer) clearInterval(timer);
      timer = setInterval(() => {
        if (document.visibilityState === "visible") run(false);
      }, intervalMs);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") run(false);
      });
    };

    start();
    return { stop: () => clearInterval(timer) };
  }

  function init() {
    readEnabled();
    if (enabled) return;
    const unlock = () => enable();
    window.addEventListener("pointerdown", unlock, { once: true, capture: true });
    window.addEventListener("keydown", unlock, { once: true, capture: true });
  }

  window.ControlOpticoNotifications = {
    notify,
    enable,
    disable,
    isEnabled,
    init,
    watchNew,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();