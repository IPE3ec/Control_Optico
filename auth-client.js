const firebaseBase = "https://www.gstatic.com/firebasejs/11.10.0";

let pendingApiRequests = 0;
let apiLoaderHideTimer = 0;
let apiLoaderVisibleAt = 0;
let apiLoader = null;
let apiLoaderHost = null;
let previousHostBusy = null;

const apiResponseCachePrefix = "control-optico-api-cache-v1:";
const apiResponseCacheTtlMs = 60_000;
const apiResponseCacheMaxLength = 1_000_000;
const cacheableApiActions = new Set([
  "licenseStatus", "getConfig", "listUsers", "listAuditLog", "getAppointments",
  "listLabOrders", "listPrescriptions", "listInventory", "listSales", "listExpenses",
  "listCashClosures", "getFinanceSummary", "listPatients", "listPatientDirectory", "getPatient",
]);
const mutatingApiActions = new Set([
  "registerOpticaProfile", "setConfig", "saveUser", "saveAppointment", "deleteAppointment",
  "saveLabOrder", "updateLabOrderStatus", "savePrescription", "saveInventoryItem",
  "adjustInventory", "createSale", "saveExpense", "closeCashRegister", "savePatient",
  "deletePatient",
]);

function stableApiCacheValue(value) {
  if (Array.isArray(value)) return `[${value.map(stableApiCacheValue).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + stableApiCacheValue(value[key])
    ).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function hashApiCacheValue(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  }
  return (hash >>> 0).toString(36);
}

function getApiResponseCacheScope(user, values) {
  const opticaId = String(values.opticaId || new URLSearchParams(location.search).get("cliente") || "").trim();
  const userId = String(user.uid || user.email || "").trim().toLowerCase();
  if (!opticaId || !userId) return null;
  return apiResponseCachePrefix + hashApiCacheValue(userId + "\u001f" + opticaId) + ":";
}

function readCachedApiResponse(key) {
  try {
    const storage = window.sessionStorage;
    const raw = storage && storage.getItem(key);
    if (!raw) return null;
    let entry;
    try {
      entry = JSON.parse(raw);
    } catch (error) {
      storage.removeItem(key);
      console.warn("Se eliminó una respuesta dañada de la caché temporal.", error);
      return null;
    }
    const age = Date.now() - Number(entry.cachedAt);
    if (!Number.isFinite(entry.cachedAt) || age < 0 || age > apiResponseCacheTtlMs ||
        !Object.prototype.hasOwnProperty.call(entry, "value")) {
      storage.removeItem(key);
      return null;
    }
    return entry.value;
  } catch (error) {
    console.warn("No se pudo leer la caché temporal del navegador.", error);
    return null;
  }
}

function cacheApiResponse(scope, key, value) {
  try {
    const storage = window.sessionStorage;
    if (!storage) return;
    const now = Date.now();
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const existingKey = storage.key(index);
      if (!existingKey || !existingKey.startsWith(scope)) continue;
      try {
        const existing = JSON.parse(storage.getItem(existingKey));
        const age = now - Number(existing.cachedAt);
        if (!Number.isFinite(existing.cachedAt) || age < 0 || age > apiResponseCacheTtlMs) {
          storage.removeItem(existingKey);
        }
      } catch (error) {
        storage.removeItem(existingKey);
        console.warn("Se eliminó una respuesta dañada de la caché temporal.", error);
      }
    }
    const serialized = JSON.stringify({ cachedAt: now, value });
    if (serialized.length > apiResponseCacheMaxLength) {
      console.warn("Se omitió la caché temporal porque la respuesta es demasiado grande.");
      return;
    }
    storage.setItem(key, serialized);
  } catch (error) {
    console.warn("No se pudo guardar la respuesta en la caché temporal del navegador.", error);
  }
}

function clearApiResponseCache(scope) {
  try {
    const storage = window.sessionStorage;
    if (!storage) return;
    const prefix = scope || apiResponseCachePrefix;
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const key = storage.key(index);
      if (key && key.startsWith(prefix)) storage.removeItem(key);
    }
  } catch (error) {
    console.warn("No se pudo borrar la caché temporal del navegador.", error);
  }
}

function getApiLoader() {
  if (apiLoader) return apiLoader;

  apiLoaderHost = document.body;
  previousHostBusy = apiLoaderHost.getAttribute("aria-busy");
  apiLoaderHost.classList.add("api-request-skeleton-host");

  apiLoader = document.createElement("div");
  apiLoader.className = "api-request-skeleton";
  apiLoader.setAttribute("role", "status");
  apiLoader.setAttribute("aria-live", "polite");
  apiLoader.setAttribute("aria-label", "Sincronizando información de la óptica");
  apiLoader.innerHTML = `
    <div class="api-request-skeleton__status">
      <span class="api-request-skeleton__icon-wrap" aria-hidden="true">
        <svg class="api-request-skeleton__icon" viewBox="0 0 48 48" focusable="false">
          <circle class="api-request-skeleton__orbit" cx="24" cy="24" r="21"></circle>
          <circle class="api-request-skeleton__lens" cx="16" cy="25" r="8.5"></circle>
          <circle class="api-request-skeleton__lens" cx="32" cy="25" r="8.5"></circle>
          <path class="api-request-skeleton__bridge" d="M24.5 24h-1"></path>
          <circle class="api-request-skeleton__pupil" cx="16" cy="25" r="3"></circle>
          <circle class="api-request-skeleton__pupil" cx="32" cy="25" r="3"></circle>
          <path class="api-request-skeleton__arm" d="M7.5 21 4 19M40.5 21 44 19"></path>
        </svg>
      </span>
      <span class="api-request-skeleton__copy">
        <span class="api-request-skeleton__caption">Sincronizando información de la óptica</span>
        <span class="api-request-skeleton__detail">Cargando datos y preparando la pantalla…</span>
      </span>
    </div>
    <div class="api-request-skeleton__grid" aria-hidden="true">
      <div class="api-request-skeleton__panel">
        <span class="api-request-skeleton__bar api-request-skeleton__bar--title app-skeleton-shimmer"></span>
        <span class="api-request-skeleton__bar api-request-skeleton__bar--full app-skeleton-shimmer"></span>
        <span class="api-request-skeleton__bar api-request-skeleton__bar--medium app-skeleton-shimmer"></span>
      </div>
      <div class="api-request-skeleton__panel">
        <span class="api-request-skeleton__bar api-request-skeleton__bar--short app-skeleton-shimmer"></span>
        <span class="api-request-skeleton__bar api-request-skeleton__bar--full app-skeleton-shimmer"></span>
        <span class="api-request-skeleton__bar api-request-skeleton__bar--medium app-skeleton-shimmer"></span>
      </div>
      <div class="api-request-skeleton__panel">
        <span class="api-request-skeleton__bar api-request-skeleton__bar--short app-skeleton-shimmer"></span>
        <span class="api-request-skeleton__bar api-request-skeleton__bar--full app-skeleton-shimmer"></span>
        <span class="api-request-skeleton__bar api-request-skeleton__bar--medium app-skeleton-shimmer"></span>
      </div>
    </div>
  `;
  apiLoader.hidden = true;
  apiLoaderHost.append(apiLoader);
  return apiLoader;
}

function beginApiRequest() {
  pendingApiRequests += 1;
  const loader = getApiLoader();
  window.clearTimeout(apiLoaderHideTimer);

  if (loader.hidden) {
    apiLoaderVisibleAt = Date.now();
    apiLoaderHost.setAttribute("aria-busy", "true");
    loader.hidden = false;
  }
}

function hideApiLoader() {
  if (apiLoader) {
    apiLoader.remove();
    apiLoader = null;
  }
  if (apiLoaderHost) {
    apiLoaderHost.classList.remove("api-request-skeleton-host");
    if (previousHostBusy === null) apiLoaderHost.removeAttribute("aria-busy");
    else apiLoaderHost.setAttribute("aria-busy", previousHostBusy);
  }
  apiLoaderHost = null;
  previousHostBusy = null;
}

function endApiRequest() {
  pendingApiRequests = Math.max(0, pendingApiRequests - 1);
  if (pendingApiRequests !== 0) return;

  const visibleDuration = apiLoader && !apiLoader.hidden ? Date.now() - apiLoaderVisibleAt : 0;
  const remainingDuration = Math.max(0, 480 - visibleDuration);
  apiLoaderHideTimer = window.setTimeout(() => {
    if (pendingApiRequests === 0) hideApiLoader();
  }, remainingDuration);
}

function holdApiLoading() {
  beginApiRequest();
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    endApiRequest();
  };
}

beginApiRequest();
window.ControlOpticoAPIReady = (async () => {
  try {
    const [appSdk, authSdk] = await Promise.all([
      import(`${firebaseBase}/firebase-app.js`),
      import(`${firebaseBase}/firebase-auth.js`),
    ]);
    const firebase = window.CONTROL_OPTICO_CONFIG?.firebase;
    if (!firebase || !firebase.apiKey || !firebase.authDomain || !firebase.projectId || !firebase.appId) {
      throw new Error("Falta configurar Firebase para Control Óptico.");
    }
    const app = appSdk.initializeApp(firebase, "control-optico");
    const auth = authSdk.getAuth(app);
    authSdk.onAuthStateChanged(auth, user => {
      if (!user) clearApiResponseCache();
    });
    const readyUser = new Promise((resolve, reject) => {
      let unsubscribe = () => {};
      unsubscribe = authSdk.onAuthStateChanged(auth, (user) => {
        unsubscribe();
        resolve(user);
      }, reject);
    });

    window.ControlOpticoAuth = {
      get currentUser() {
        return auth.currentUser;
      },
      getReadyUser() {
        return readyUser;
      },
      signIn(email, password) {
        return authSdk.signInWithEmailAndPassword(auth, email, password);
      },
      signInWithGoogle() {
        const provider = new authSdk.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        return authSdk.signInWithPopup(auth, provider);
      },
      sendPasswordReset(email) {
        return authSdk.sendPasswordResetEmail(auth, email);
      },
      async signUp(email, password, displayName) {
        const credential = await authSdk.createUserWithEmailAndPassword(auth, email, password);
        if (displayName) await authSdk.updateProfile(credential.user, { displayName });
        await authSdk.sendEmailVerification(credential.user);
        return credential.user;
      },
      sendVerification(user) {
        return authSdk.sendEmailVerification(user);
      },
      signOut() {
        return authSdk.signOut(auth);
      },
    };

    window.ControlOpticoAPI = {
      beginLoading: holdApiLoading,
      clearCache: () => clearApiResponseCache(),
      async request(action, values = {}) {
        const user = auth.currentUser;
        if (!user) throw new Error("Inicia sesión para continuar.");
        const cacheScope = getApiResponseCacheScope(user, values);
        const cacheKey = cacheableApiActions.has(action) && cacheScope
          ? cacheScope + action + ":" + hashApiCacheValue(stableApiCacheValue(values))
          : null;
        if (cacheKey) {
          const cached = readCachedApiResponse(cacheKey);
          if (cached !== null) return cached;
        }
        beginApiRequest();
        try {
          const apiUrl = String(window.CONTROL_OPTICO_CONFIG?.apiUrl || "").trim();
          if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(apiUrl)) {
            throw new Error("Configura la URL /exec del nuevo Apps Script de Control Óptico.");
          }
          const idToken = await user.getIdToken();
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 15000);
          let response;
          let body;
          try {
            response = await fetch(apiUrl, {
              method: "POST",
              mode: "cors",
              headers: { "Content-Type": "text/plain;charset=utf-8" },
              body: JSON.stringify({ ...values, action, idToken }),
              signal: controller.signal,
            });
            body = await response.text();
          } catch (error) {
            if (error.name === "AbortError") {
              throw new Error("El servidor tardó demasiado en responder. Intenta de nuevo.");
            }
            throw error;
          } finally {
            clearTimeout(timeout);
          }
          let result;
          try {
            result = JSON.parse(body);
          } catch {
            const isHtml = /^\s*(?:<!doctype\s+html|<html)/i.test(body);
            const message = isHtml
              ? "El Apps Script devolvió HTML en lugar de JSON. Verifica que la URL /exec corresponda a un despliegue activo y que sus permisos permitan recibir esta solicitud."
              : "El Apps Script devolvió una respuesta no válida. Verifica su despliegue y vuelve a intentarlo.";
            throw new Error(`${message} (HTTP ${response.status}).`);
          }
          if (!response.ok || !result.success) {
            const error = new Error(result.message || `Apps Script respondió ${response.status}.`);
            error.code = result.reason || result.code || "";
            throw error;
          }
          if (mutatingApiActions.has(action)) {
            clearApiResponseCache(cacheScope);
          } else if (cacheKey) {
            cacheApiResponse(cacheScope, cacheKey, result);
          }
          return result;
        } finally {
          endApiRequest();
        }
      },
      async lookupSRIRegistry({ opticaId, identification, permission }) {
        if (permission !== "clinic" && permission !== "sales") {
          throw new Error("El módulo de consulta no es válido.");
        }
        const rawLookupUrl = String(window.CONTROL_OPTICO_CONFIG?.registryLookupApiUrl || "").trim();
        let lookupUrl;
        try {
          lookupUrl = new URL(rawLookupUrl);
        } catch {
          throw new Error("La consulta al registro SRI todavía no está configurada.");
        }
        const localDevelopmentHost = ["localhost", "127.0.0.1"].includes(lookupUrl.hostname);
        if (lookupUrl.pathname !== "/api/v1/lookup" || lookupUrl.search || lookupUrl.hash ||
            lookupUrl.username || lookupUrl.password ||
            (lookupUrl.protocol !== "https:" && !(localDevelopmentHost && lookupUrl.protocol === "http:"))) {
          throw new Error("La URL del servicio SRI debe usar HTTPS y la ruta /api/v1/lookup.");
        }

        const user = window.ControlOpticoAuth.currentUser;
        if (!user) throw new Error("Inicia sesión para consultar el registro.");
        const idToken = await user.getIdToken();

        beginApiRequest();
        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 20000);
          let response;
          let body;
          try {
            response = await fetch(lookupUrl.href, {
              method: "POST",
              mode: "cors",
              cache: "no-store",
              headers: {
                "Authorization": `Bearer ${idToken}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                identification: String(identification || "").trim(),
                permission: permission,
                opticaId: String(opticaId || "").trim(),
              }),
              signal: controller.signal,
            });
            body = await response.text();
          } catch (error) {
            if (error.name === "AbortError") {
              throw new Error("La consulta al registro SRI tardó demasiado. Intenta nuevamente.");
            }
            throw error;
          } finally {
            clearTimeout(timeout);
          }

          let result;
          try {
            result = JSON.parse(body);
          } catch {
            throw new Error(`El servicio SRI devolvió una respuesta no válida (HTTP ${response.status}).`);
          }
          if (!response.ok || !result.success) {
            throw new Error(result.message || `El servicio SRI respondió ${response.status}.`);
          }
          if (!Array.isArray(result.results)) {
            throw new Error("El servicio SRI devolvió resultados con formato no válido.");
          }
          return result;
        } finally {
          endApiRequest();
        }
      },
    };

    return { app, auth };
  } finally {
    endApiRequest();
  }
})();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(error => {
      console.warn("No se pudo registrar el Service Worker:", error);
    });
  }, { once: true });
}
