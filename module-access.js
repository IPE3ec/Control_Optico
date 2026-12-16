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
  const opticaId = new URLSearchParams(location.search).get("cliente") || "";
  document.querySelectorAll("[data-module-page]").forEach(function (link) {
    link.href = link.dataset.modulePage + "?cliente=" + encodeURIComponent(opticaId);
  });
  document.querySelectorAll("[data-page]").forEach(function (link) {
    link.href = link.dataset.page + "?cliente=" + encodeURIComponent(opticaId);
  });
  await window.ControlOpticoAPIReady;
  const user = options.user || await window.ControlOpticoAuth.getReadyUser();
  if (!user || !opticaId) {
    location.replace("login.html");
    return null;
  }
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
  const nameElements = document.querySelectorAll("[data-user-name]");
  nameElements.forEach(function (element) {
    element.textContent = displayName;
  });
  document.querySelectorAll("[data-user-role]").forEach(function (element) {
    element.textContent = roleLabel || "Personal";
  });
  const needsConfig = nameElements.length ||
    document.querySelectorAll("[data-clinic-logo], [data-brand-name], #brandName, #brandNameHeader, #brandNameHeaderTop").length;
  const configReady = needsConfig
    ? (options.configPromise || window.ControlOpticoAPI.request("getConfig", { opticaId: opticaId }))
      .then(function (result) {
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
  return { opticaId: opticaId, access: access, user: user, configReady: configReady };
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
