window.initializeOpticalModule = async function (permission, options = {}) {
  const opticaId = new URLSearchParams(location.search).get("cliente") || "";
  document.querySelectorAll("[data-module-page]").forEach(function (link) {
    link.href = link.dataset.modulePage + "?cliente=" + encodeURIComponent(opticaId);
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
  });
  document.querySelectorAll("[data-module-permission]").forEach(function (element) {
    const requiredPermission = element.dataset.modulePermission;
    element.hidden = access.role !== "admin" &&
      (!access.permissions || access.permissions[requiredPermission] !== true);
  });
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
    ["color_texto", "--clinic-text"],
    ["color_fondo", "--clinic-background"],
  ].forEach(function (entry) {
    const value = String(config[entry[0]] || "");
    if (/^#[0-9A-Fa-f]{6}$/.test(value)) {
      document.documentElement.style.setProperty(entry[1], value);
    }
  });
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

window.opticalMonth = function () {
  const now = new Date();
  return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
};
