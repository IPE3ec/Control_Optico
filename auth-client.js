const firebaseBase = "https://www.gstatic.com/firebasejs/11.10.0";

window.ControlOpticoAPIReady = (async () => {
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
  const readyUser = new Promise((resolve, reject) => {
    let unsubscribe = () => {};
    unsubscribe = authSdk.onAuthStateChanged(auth, (user) => {
      unsubscribe();
      resolve(user);
    }, reject);
  });

  let pendingApiRequests = 0;
  let apiLoaderTimer = 0;
  let apiLoader = null;
  function getApiLoader() {
    if (apiLoader) return apiLoader;
    const style = document.createElement("style");
    style.textContent = `
      @keyframes control-optico-spin { to { transform: rotate(360deg); } }
      .control-optico-api-loader {
        position: fixed; right: 1rem; bottom: 1rem; z-index: 120;
        display: inline-flex; align-items: center; gap: .65rem;
        border: 1px solid #bcc9c6; border-radius: 9999px;
        background: #fff; color: #173a35; padding: .7rem 1rem;
        box-shadow: 0 8px 24px rgba(15, 23, 42, .16);
        font: 600 .85rem/1.2 "Instrument Sans", sans-serif;
      }
      .control-optico-api-loader[hidden] { display: none; }
      .control-optico-api-loader::before {
        width: 1rem; height: 1rem; content: "";
        border: 2px solid #b8d8d1; border-top-color: #00685e;
        border-radius: 50%; animation: control-optico-spin .7s linear infinite;
      }
      @media (prefers-reduced-motion: reduce) {
        .control-optico-api-loader::before { animation-duration: 2s; }
      }
    `;
    document.head.append(style);
    apiLoader = document.createElement("div");
    apiLoader.className = "control-optico-api-loader";
    apiLoader.setAttribute("role", "status");
    apiLoader.setAttribute("aria-live", "polite");
    apiLoader.textContent = "Cargando información...";
    apiLoader.hidden = true;
    document.body.append(apiLoader);
    return apiLoader;
  }
  function beginApiRequest() {
    pendingApiRequests += 1;
    const loader = getApiLoader();
    if (pendingApiRequests === 1) {
      apiLoaderTimer = window.setTimeout(() => { loader.hidden = false; }, 180);
    }
  }
  function endApiRequest() {
    pendingApiRequests = Math.max(0, pendingApiRequests - 1);
    if (pendingApiRequests === 0) {
      window.clearTimeout(apiLoaderTimer);
      if (apiLoader) apiLoader.hidden = true;
    }
  }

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
    async request(action, values = {}) {
      beginApiRequest();
      try {
        const user = auth.currentUser;
        if (!user) throw new Error("Inicia sesión para continuar.");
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
        return result;
      } finally {
        endApiRequest();
      }
    },
  };

  return { app, auth };
})();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(error => {
      console.warn("No se pudo registrar el Service Worker:", error);
    });
  }, { once: true });
}
