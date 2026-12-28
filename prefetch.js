(() => {
  const PRELOAD_ATTR = "data-preload";
  const seen = new Set();

  function preload(url) {
    if (!url || seen.has(url)) return;
    seen.add(url);
    if (document.querySelector(`link[rel="prefetch"][href="${url}"]`)) return;
    const link = document.createElement("link");
    link.rel = "prefetch";
    link.href = url;
    link.setAttribute(PRELOAD_ATTR, "");
    document.head.appendChild(link);
  }

  function init() {
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(() => {
        document.querySelectorAll(`a[href]:not([target]):not([download])`).forEach((a) => {
          const href = a.getAttribute("href");
          if (href && !href.startsWith("#") && !href.startsWith("http") && !href.startsWith("mailto:")) {
            preload(new URL(href, location.href).href);
          }
        });
      }, { timeout: 2000 });
    } else {
      setTimeout(() => {
        document.querySelectorAll(`a[href]:not([target]):not([download])`).forEach((a) => {
          const href = a.getAttribute("href");
          if (href && !href.startsWith("#") && !href.startsWith("http") && !href.startsWith("mailto:")) {
            preload(new URL(href, location.href).href);
          }
        });
      }, 1200);
    }

    document.addEventListener("pointerenter", (event) => {
      const anchor = event.target.closest?.("a[href]");
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (href && !href.startsWith("#") && !href.startsWith("http") && !href.startsWith("mailto:")) {
        preload(new URL(href, location.href).href);
      }
    }, true);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();