import { createRemoteJWKSet, jwtVerify } from "jose";
import { createLookupToken } from "./token.js";

const FIREBASE_PROJECT_ID = "ipe3-engineering";
const FIREBASE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);
const LOOKUP_PATH = "/api/v1/lookup";
const MAX_BODY_BYTES = 2048;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_REQUESTS = 30;
const ALLOWED_ORIGINS = new Set([
  "https://corp360-opticas.onrender.com",
  "http://127.0.0.1:4173",
]);
const requestWindows = new Map();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function responseHeaders(origin) {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Origin",
  });
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  }
  return headers;
}

function jsonResponse(status, body, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: responseHeaders(origin),
  });
}

function allowRequest(subject, now = Date.now()) {
  let entry = requestWindows.get(subject);
  if (!entry || now - entry.startedAt >= RATE_LIMIT_WINDOW_MS) {
    entry = { startedAt: now, count: 0 };
    requestWindows.set(subject, entry);
  }
  if (entry.count >= RATE_LIMIT_REQUESTS) return false;
  entry.count += 1;
  if (requestWindows.size > 5000) {
    for (const [key, value] of requestWindows) {
      if (now - value.startedAt >= RATE_LIMIT_WINDOW_MS) requestWindows.delete(key);
    }
  }
  return true;
}

async function readJson(request) {
  if (!request.body) throw new HttpError(400, "El cuerpo de la solicitud está vacío.");
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "La solicitud excede el tamaño permitido.");
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new HttpError(400, "El cuerpo de la solicitud no es JSON válido.");
  }
}

async function verifyFirebaseIdentity(request) {
  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.match(/^Bearer ([A-Za-z0-9_.-]+)$/)?.[1] || "";
  if (!token || token.length > 4096) throw new HttpError(401, "Inicia sesión para consultar el registro.");

  let payload;
  try {
    ({ payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`,
      audience: FIREBASE_PROJECT_ID,
    }));
  } catch {
    throw new HttpError(401, "La sesión expiró. Inicia sesión nuevamente.");
  }
  if (payload.email_verified !== true || typeof payload.sub !== "string" || !payload.sub) {
    throw new HttpError(403, "Se requiere una cuenta verificada para consultar el registro.");
  }
  return payload;
}

async function getLicenseStatus(env, idToken, opticaId) {
  const scriptUrl = String(env.CONTROL_OPTICO_APPS_SCRIPT_URL || "").trim();
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(scriptUrl)) {
    throw new HttpError(503, "La autorización de Control Óptico no está configurada.");
  }

  let response;
  let body;
  try {
    response = await fetch(scriptUrl, {
      method: "POST",
      redirect: "follow",
      cache: "no-store",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "licenseStatus",
        idToken,
        opticaId,
      }),
    });
    body = await response.text();
  } catch {
    throw new HttpError(503, "No se pudo validar el acceso de la óptica.");
  }

  let result;
  try {
    result = JSON.parse(body);
  } catch {
    throw new HttpError(503, "La autorización de Control Óptico devolvió una respuesta no válida.");
  }
  if (!response.ok) throw new HttpError(503, "No se pudo validar el acceso de la óptica.");
  if (result.success !== true || result.licensed !== true || result.opticaId !== opticaId) {
    throw new HttpError(403, result.message || "La óptica o el usuario no tienen acceso al servicio.");
  }
  return result;
}

async function handleLookup(request, env, origin) {
  if (request.method !== "POST") {
    return jsonResponse(405, { success: false, message: "Método no permitido." }, origin);
  }
  const contentType = String(request.headers.get("Content-Type") || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    return jsonResponse(415, { success: false, message: "La solicitud debe usar formato JSON." }, origin);
  }

  const body = await readJson(request);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "El cuerpo de la solicitud debe ser un objeto JSON.");
  }
  const permission = body.permission;
  const opticaId = String(body.opticaId || "").trim();
  if (permission !== "clinic" && permission !== "sales") {
    throw new HttpError(400, "El módulo de consulta no es válido.");
  }
  if (!opticaId || opticaId.length > 120) {
    throw new HttpError(400, "No se pudo validar la óptica seleccionada.");
  }

  const firebaseToken = String(request.headers.get("Authorization") || "").slice(7);
  const identity = await verifyFirebaseIdentity(request);
  if (!allowRequest(identity.sub)) {
    throw new HttpError(429, "Se alcanzó el límite temporal de consultas. Intenta más tarde.");
  }
  const license = await getLicenseStatus(env, firebaseToken, opticaId);
  const isAdmin = license.role === "admin";
  const permissions = {
    clinic: isAdmin || license.permissions?.clinic === true,
    sales: isAdmin || license.permissions?.sales === true,
  };
  if (!permissions[permission]) {
    throw new HttpError(403, "Tu usuario no tiene permiso para consultar el registro en este módulo.");
  }

  let lookupToken;
  try {
    lookupToken = await createLookupToken({
      secret: env.SRI_REGISTRY_LOOKUP_SECRET,
      sub: identity.sub,
      opticaId,
      permissions,
    });
  } catch {
    throw new HttpError(503, "El servicio de consulta todavía no está configurado.");
  }

  let upstream;
  try {
    upstream = await env.REGISTRY_API.fetch("http://127.0.0.1:3100/api/v1/lookup", {
      method: "POST",
      cache: "no-store",
      headers: {
        "Authorization": `Bearer ${lookupToken}`,
        "Content-Type": "application/json",
        "Origin": origin,
      },
      body: JSON.stringify({
        identification: String(body.identification || "").trim(),
        permission,
      }),
    });
  } catch {
    throw new HttpError(503, "El servidor privado de consulta no está disponible.");
  }

  const headers = responseHeaders(origin);
  const upstreamContentType = upstream.headers.get("Content-Type");
  if (upstreamContentType) headers.set("Content-Type", upstreamContentType);
  return new Response(upstream.body, {
    status: upstream.status,
    headers,
  });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (!ALLOWED_ORIGINS.has(origin)) {
      return jsonResponse(403, { success: false, message: "Origen no autorizado." }, "");
    }

    const url = new URL(request.url);
    if (url.pathname !== LOOKUP_PATH || url.search) {
      return jsonResponse(404, { success: false, message: "Ruta no encontrada." }, origin);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: responseHeaders(origin) });
    }

    try {
      return await handleLookup(request, env, origin);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 503;
      const message = error instanceof HttpError
        ? error.message
        : "El servicio de consulta no está disponible temporalmente.";
      return jsonResponse(status, { success: false, message }, origin);
    }
  },
};
