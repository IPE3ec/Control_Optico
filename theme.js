(function () {
  const storageKey = "control-optico-theme";
  let savedTheme = "";
  try {
    savedTheme = localStorage.getItem(storageKey) || "";
  } catch (error) {
    console.warn("No se pudo leer la preferencia del tema.", error);
  }

  let currentTheme = savedTheme === "light" || savedTheme === "dark"
    ? savedTheme
    : (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

  function applyTheme(theme) {
    currentTheme = theme;
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.classList.toggle("light", theme === "light");
    document.documentElement.dataset.theme = theme;

    let themeColor = document.querySelector('meta[name="theme-color"]');
    if (!themeColor) {
      themeColor = document.createElement("meta");
      themeColor.name = "theme-color";
      document.head.append(themeColor);
    }
    themeColor.content = theme === "dark" ? "#0f172a" : "#00685E";

    const button = document.getElementById("themeToggle");
    if (button) {
      const icon = button.querySelector("[data-theme-icon]");
      const label = button.querySelector("[data-theme-label]");
      const nextTheme = theme === "dark" ? "claro" : "oscuro";
      button.setAttribute("aria-label", `Cambiar a tema ${nextTheme}`);
      button.setAttribute("aria-pressed", String(theme === "dark"));
      button.title = `Cambiar a tema ${nextTheme}`;
      icon.textContent = theme === "dark" ? "light_mode" : "dark_mode";
      label.textContent = `Modo ${theme === "dark" ? "oscuro" : "claro"}`;
    }
    if (window.opticalBrandConfig && typeof window.applyOpticalBrand === "function") {
      window.applyOpticalBrand(window.opticalBrandConfig);
    }
  }

  function addThemeToggle() {
    const button = document.createElement("button");
    button.id = "themeToggle";
    button.type = "button";
    button.className = "optical-theme-toggle";

    const icon = document.createElement("span");
    icon.className = "material-symbols-outlined";
    icon.dataset.themeIcon = "";
    icon.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.dataset.themeLabel = "";

    button.append(icon, label);
    button.addEventListener("click", function () {
      const nextTheme = currentTheme === "dark" ? "light" : "dark";
      applyTheme(nextTheme);
      try {
        localStorage.setItem(storageKey, nextTheme);
      } catch (error) {
        console.error("No se pudo guardar la preferencia del tema para otras páginas.", error);
      }
    });

    const headers = Array.from(document.querySelectorAll("header"));
    const header = headers.find(el => !el.classList.contains("md:hidden")) || null;
    const host = header && (header.classList.contains("flex")
      ? header
      : header.querySelector(":scope > div.flex") || header);
    if (host) {
      host.append(button);
    } else {
      button.classList.add("optical-theme-toggle-floating");
      document.body.append(button);
    }
    applyTheme(currentTheme);
  }

  applyTheme(currentTheme);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", addThemeToggle, { once: true });
  } else {
    addThemeToggle();
  }
})();
