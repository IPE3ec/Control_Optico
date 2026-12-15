window.initializeOpticalModule = async function (permission) {
  await window.ControlOpticoAPIReady;
  const opticaId = new URLSearchParams(location.search).get("cliente") || "";
  const user = await window.ControlOpticoAuth.getReadyUser();
  if (!user || !opticaId) {
    location.replace("login.html");
    return null;
  }
  const access = await window.ControlOpticoAPI.request("licenseStatus", { opticaId: opticaId });
  if (permission && access.role !== "admin" && access.permissions[permission] !== true) {
    location.replace("dashboard.html?cliente=" + encodeURIComponent(opticaId));
    return null;
  }
  const configResult = await window.ControlOpticoAPI.request("getConfig", { opticaId: opticaId });
  const configuredDoctor = String(configResult.config?.nombre_doctor || "").trim();
  document.querySelectorAll("[data-module-page]").forEach(function (link) {
    link.href = link.dataset.modulePage + "?cliente=" + encodeURIComponent(opticaId);
  });
  document.querySelectorAll("[data-admin-only]").forEach(function (element) {
    element.hidden = access.role !== "admin";
  });
  document.querySelectorAll("[data-module-permission]").forEach(function (element) {
    const requiredPermission = element.dataset.modulePermission;
    element.hidden = access.role !== "admin" &&
      (!access.permissions || access.permissions[requiredPermission] !== true);
  });
  const roleLabel = access.role === "admin" ? "Administrador" : access.jobRole;
  const displayName = configuredDoctor || String(user.displayName || "").trim() ||
    (access.role === "admin" ? "Administrador" : roleLabel || "Personal");
  document.querySelectorAll("[data-user-name]").forEach(function (element) {
    element.textContent = displayName;
  });
  document.querySelectorAll("[data-user-role]").forEach(function (element) {
    element.textContent = roleLabel || "Personal";
  });
  return { opticaId: opticaId, access: access, user: user, config: configResult.config };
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
