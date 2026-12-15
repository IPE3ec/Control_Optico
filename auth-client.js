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
    },
  };

  return { app, auth };
})();
