window.escapeOpticalHtml = function (value) {
  return String(value || "").replace(/[&<>"']/g, function (char) {
    return {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[char];
  });
};

function renderOpticalNavigation() {
  if (typeof document.querySelectorAll !== "function" ||
      typeof document.createElement !== "function") return;
  const navs = Array.from(document.querySelectorAll('nav[aria-label="Navegación principal"]'));
  if (!navs.some(nav => nav.closest("aside"))) return;
  document.querySelectorAll('nav[aria-label="Navegación móvil"]').forEach(nav => nav.remove());

  const items = [
    { page: "dashboard.html", label: "Resumen general", icon: "dashboard" },
    { page: "gestion_paciente.html", label: "Pacientes", icon: "groups", permission: "clinic" },
    { page: "agenda-citas.html", label: "Agenda", icon: "calendar_month", permission: "clinic" },
    { page: "ordenes_laboratorio.html", label: "Laboratorio", icon: "precision_manufacturing", permission: "clinic" },
    { page: "ventas.html", label: "Ventas", icon: "point_of_sale", permission: "sales" },
    { page: "inventario.html", label: "Inventario", icon: "inventory_2", permission: "inventory" },
    { page: "finanzas.html", label: "Finanzas", icon: "payments", permission: "finance" },
    { page: "usuarios.html", label: "Equipo", icon: "manage_accounts", admin: true },
    { page: "config.html", label: "Configuración", icon: "settings", admin: true },
  ];
  const route = location.pathname.split("/").pop();
  const activePage = {
    "historia_clinica.html": "gestion_paciente.html",
    "receta-oftalmologica.html": "gestion_paciente.html",
    "nueva-cita.html": "agenda-citas.html",
  }[route] || route;
  const opticaId = new URLSearchParams(location.search).get("cliente") || "";
  const permissionAttributes = {
    clinic: "clinicOnly",
    sales: "salesOnly",
    inventory: "inventoryOnly",
    finance: "financeOnly",
  };

  navs.forEach(function (nav) {
    const sidebar = nav.closest("aside");
    if (!sidebar) return;
    sidebar.classList.add("optical-navigation-sidebar");
    nav.id = "optical-main-navigation";
    nav.replaceChildren(...items.map(function (item) {
      const link = document.createElement("a");
      link.className = "optical-navigation-link";
      link.href = item.page + (opticaId ? "?cliente=" + encodeURIComponent(opticaId) : "");
      link.dataset.modulePage = item.page;
      link.dataset.page = item.page;
      if (item.permission) {
        link.dataset.modulePermission = item.permission;
        link.dataset[permissionAttributes[item.permission]] = "true";
        link.hidden = true;
        link.classList.add("hidden");
      }
      if (item.admin) {
        link.dataset.adminOnly = "true";
        link.hidden = true;
        link.classList.add("hidden");
      }
      if (item.page === activePage) link.setAttribute("aria-current", "page");

      const icon = document.createElement("span");
      icon.className = "material-symbols-outlined";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = item.icon;
      const label = document.createElement("span");
      label.className = "optical-navigation-label";
      label.textContent = item.label;
      link.append(icon, label);
      return link;
    }));

    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "optical-mobile-menu-close";
    closeButton.setAttribute("aria-label", "Cerrar menú");
    const closeIcon = document.createElement("span");
    closeIcon.className = "material-symbols-outlined";
    closeIcon.setAttribute("aria-hidden", "true");
    closeIcon.textContent = "close";
    const closeLabel = document.createElement("span");
    closeLabel.textContent = "Cerrar menú";
    closeButton.append(closeIcon, closeLabel);
    sidebar.insertBefore(closeButton, sidebar.firstChild);

    const header = document.querySelector("header");
    const menuButton = document.createElement("button");
    menuButton.type = "button";
    menuButton.className = "optical-mobile-menu-toggle";
    menuButton.setAttribute("aria-label", "Abrir menú");
    menuButton.setAttribute("aria-controls", nav.id);
    menuButton.setAttribute("aria-expanded", "false");
    const menuIcon = document.createElement("span");
    menuIcon.className = "material-symbols-outlined";
    menuIcon.setAttribute("aria-hidden", "true");
    menuIcon.textContent = "menu";
    menuButton.append(menuIcon);
    if (header) header.insertBefore(menuButton, header.firstChild);
    else document.body.insertBefore(menuButton, document.body.firstChild);

    let backdrop = document.querySelector(".optical-mobile-menu-backdrop");
    if (!backdrop) {
      backdrop = document.createElement("button");
      backdrop.type = "button";
      backdrop.className = "optical-mobile-menu-backdrop";
      backdrop.setAttribute("aria-label", "Cerrar menú");
      document.body.append(backdrop);
    }
    const setMenuOpen = function (open) {
      document.body.classList.toggle("optical-navigation-open", open);
      menuButton.setAttribute("aria-expanded", String(open));
      if (open) closeButton.focus();
      else menuButton.focus();
    };
    menuButton.addEventListener("click", () => setMenuOpen(true));
    closeButton.addEventListener("click", () => setMenuOpen(false));
    backdrop.addEventListener("click", () => setMenuOpen(false));
    nav.addEventListener("click", event => {
      if (event.target.closest("a")) setMenuOpen(false);
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && document.body.classList.contains("optical-navigation-open")) {
        setMenuOpen(false);
      }
    });
  });
}

renderOpticalNavigation();

window.mountOpticalSessionActions = function (opticaId) {
  if (typeof document.querySelectorAll !== "function") return;
  const logoutRedirect = opticaId
    ? "login.html?cliente=" + encodeURIComponent(opticaId)
    : "login.html";
  const bindButton = function (button) {
    if (!button || button.dataset.logoutBound === "1") return;
    button.dataset.logoutBound = "1";
    button.addEventListener("click", async function () {
      button.disabled = true;
      try {
        if (window.ControlOpticoAuth && typeof window.ControlOpticoAuth.signOut === "function") {
          await window.ControlOpticoAuth.signOut();
        }
      } finally {
        window.ControlOpticoAPI?.clearCache?.();
        location.replace(logoutRedirect);
      }
    });
  };
  document.querySelectorAll("[data-logout-button]").forEach(bindButton);
};

window.populateOpticalBranchList = function (branches) {
  if (!Array.isArray(branches) || !branches.length ||
      typeof document.createElement !== "function" || !document.body) {
    return;
  }
  let datalist = document.getElementById("opticalBranchList");
  if (!datalist) {
    datalist = document.createElement("datalist");
    datalist.id = "opticalBranchList";
    document.body.append(datalist);
  }
  datalist.replaceChildren(...branches.map(function (branch) {
    const option = document.createElement("option");
    option.value = branch;
    return option;
  }));
  const selectors = [
    "[data-branch-input]",
    "#saleBranch", "#productBranch", "#cashBranch", "#expenseBranch",
    "#patientBranch", "#appointmentBranchInput", "#userBranch",
  ].join(", ");
  document.querySelectorAll(selectors).forEach(function (input) {
    if (input && typeof input.setAttribute === "function") {
      input.setAttribute("list", "opticalBranchList");
    }
  });
};

window.initializeOpticalModule = async function (permission, options = {}) {
  let finishLoading;
  let loadingTransferred = false;
  try {
    const opticaId = new URLSearchParams(location.search).get("cliente") || "";
    document.querySelectorAll("[data-module-page]").forEach(function (link) {
      link.href = link.dataset.modulePage + "?cliente=" + encodeURIComponent(opticaId);
    });
    document.querySelectorAll("[data-page]").forEach(function (link) {
      link.href = link.dataset.page + "?cliente=" + encodeURIComponent(opticaId);
    });
    await window.ControlOpticoAPIReady;
    finishLoading = window.ControlOpticoAPI.beginLoading();
    const user = options.user || await window.ControlOpticoAuth.getReadyUser();
    if (!user || !opticaId) {
      location.replace("login.html");
      return null;
    }
    const nameElements = document.querySelectorAll("[data-user-name]");
    const needsConfig = nameElements.length ||
      document.querySelectorAll("[data-clinic-logo], [data-brand-name], #brandName, #brandNameHeader, #brandNameHeaderTop").length;
    const configResponsePromise = needsConfig
      ? Promise.resolve(options.configPromise ||
        window.ControlOpticoAPI.request("getConfig", { opticaId: opticaId }))
        .then(result => ({ result }), error => ({ error }))
      : Promise.resolve(null);
    const access = await (options.accessPromise ||
      window.ControlOpticoAPI.request("licenseStatus", { opticaId: opticaId }));
    if (permission && access.role !== "admin" && access.permissions[permission] !== true) {
      location.replace("dashboard.html?cliente=" + encodeURIComponent(opticaId));
      return null;
    }
    document.querySelectorAll("[data-admin-only]").forEach(function (element) {
      element.hidden = access.role !== "admin";
      if (element.classList) element.classList.toggle("hidden", access.role !== "admin");
    });
    document.querySelectorAll("[data-module-permission]").forEach(function (element) {
      const requiredPermission = element.dataset.modulePermission;
      const hide = access.role !== "admin" &&
        (!access.permissions || access.permissions[requiredPermission] !== true);
      element.hidden = hide;
      if (element.classList) element.classList.toggle("hidden", hide);
    });
    [
      ["clinic", "[data-clinic-only]"],
      ["sales", "[data-sales-only]"],
      ["inventory", "[data-inventory-only]"],
      ["finance", "[data-finance-only]"],
    ].forEach(function (entry) {
      const permKey = entry[0];
      const selector = entry[1];
      const hide = access.role !== "admin" &&
        (!access.permissions || access.permissions[permKey] !== true);
      document.querySelectorAll(selector).forEach(function (element) {
        element.hidden = hide;
        if (element.classList) element.classList.toggle("hidden", hide);
      });
    });
    window.mountOpticalSessionActions(opticaId);
    window.populateOpticalBranchList(access.branches);
    const roleLabel = access.role === "admin" ? "Administrador" : access.jobRole;
    const displayName = String(user.displayName || "").trim() ||
      (access.role === "admin" ? "Administrador" : roleLabel || "Personal");
    nameElements.forEach(function (element) {
      element.textContent = displayName;
    });
    document.querySelectorAll("[data-user-role]").forEach(function (element) {
      element.textContent = roleLabel || "Personal";
    });
    const configReady = needsConfig
      ? configResponsePromise.then(function (outcome) {
          if (outcome.error) throw outcome.error;
          const result = outcome.result;
          const config = result.config || {};
          const configuredDoctor = String(config.nombre_doctor || "").trim();
          if (configuredDoctor) {
            nameElements.forEach(function (element) {
              element.textContent = configuredDoctor;
            });
          }
          window.applyOpticalBrand(config);
          return config;
        }).catch(function (error) {
          console.warn("No se pudo cargar la configuración visual de la óptica.", error);
          return null;
        })
      : Promise.resolve(null);
    loadingTransferred = true;
    configReady.then(finishLoading, finishLoading);
    return { opticaId: opticaId, access: access, user: user, configReady: configReady };
  } finally {
    if (!loadingTransferred) finishLoading?.();
  }
};

window.applyOpticalBrand = function (config) {
  window.opticalBrandConfig = config;
  const brandName = String(config.nombre_optica || "").trim();
  const tagline = String(config.eslogan || "").trim();
  if (brandName) {
    document.querySelectorAll("[data-brand-name], #brandName, #brandNameHeader, #brandNameHeaderTop")
      .forEach(function (element) { element.textContent = brandName; });
  }
  if (tagline) {
    document.querySelectorAll("[data-brand-tagline], #brandTagline").forEach(function (element) {
      element.textContent = tagline;
    });
  }
  [
    ["primary", "--clinic-primary"],
    ["secondary", "--clinic-secondary"],
    ["tertiary", "--clinic-tertiary"],
    ["neutral", "--clinic-neutral"],
  ].forEach(function (entry) {
    const value = String(config[entry[0]] || "");
    if (/^#[0-9A-Fa-f]{6}$/.test(value)) {
      document.documentElement.style.setProperty(entry[1], value);
    }
  });
  const rootStyle = document.documentElement.style;
  if (document.documentElement.classList.contains("dark")) {
    ["--clinic-text", "--clinic-background", "--clinic-surface"].forEach(name => rootStyle.removeProperty(name));
  } else {
    const defaultBackground = "#f6faf8";
    const defaultText = "#171d1b";
    const requestedBackground = /^#[0-9A-Fa-f]{6}$/.test(config.color_fondo || "")
      ? config.color_fondo
      : defaultBackground;
    const requestedText = /^#[0-9A-Fa-f]{6}$/.test(config.color_texto || "")
      ? config.color_texto
      : defaultText;
    const text = opticalContrastRatio(requestedText, "#ffffff") >= 4.5
      ? requestedText
      : defaultText;
    const background = opticalContrastRatio(text, requestedBackground) >= 4.5
      ? requestedBackground
      : defaultBackground;
    const safeText = opticalContrastRatio(text, background) >= 4.5 ? text : defaultText;
    rootStyle.setProperty("--clinic-background", background);
    rootStyle.setProperty("--clinic-surface", background);
    rootStyle.setProperty("--clinic-text", safeText);
  }
  const fontFamily = String(config.font_family || "").trim();
  if (/^[A-Za-z0-9 ,'-]{1,80}$/.test(fontFamily)) {
    document.documentElement.style.setProperty("--clinic-font-family", `"${fontFamily}", sans-serif`);
  }

  const logo = String(config.logo_data || "");
  const validLogo = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(logo);
  document.querySelectorAll("[data-clinic-logo]").forEach(function (image) {
    image.hidden = !validLogo;
    image.classList.toggle("hidden", !validLogo);
    if (validLogo && image.src !== logo) image.src = logo;
  });
  document.querySelectorAll("[data-default-brand-icon]").forEach(function (icon) {
    icon.hidden = validLogo;
    icon.classList.toggle("hidden", validLogo);
  });
};

window.formatOpticalMoney = function (value) {
  return new Intl.NumberFormat("es-EC", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
  }).format(Number(value) || 0);
};

function opticalColorLuminance(color) {
  const match = /^#([0-9A-Fa-f]{6})$/.exec(String(color || ""));
  if (!match) return -1;
  const channels = match[1].match(/.{2}/g).map(channel => parseInt(channel, 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function opticalContrastRatio(first, second) {
  const firstLuminance = opticalColorLuminance(first);
  const secondLuminance = opticalColorLuminance(second);
  if (firstLuminance < 0 || secondLuminance < 0) return 0;
  return (Math.max(firstLuminance, secondLuminance) + 0.05) /
    (Math.min(firstLuminance, secondLuminance) + 0.05);
}

window.opticalMonth = function () {
  const now = new Date();
  return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
};
