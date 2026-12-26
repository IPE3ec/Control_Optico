const http = require("node:http");
const { Pool } = require("pg");
const {
  normalizeLookupIdentifier,
  registryLocation,
  verifyLookupToken,
} = require("./lib/registry.cjs");

const MAX_BODY_BYTES = 2048;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_REQUESTS = 30;
const MAX_RESULTS = 20;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "La solicitud excede el tamaño permitido.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "El cuerpo de la solicitud no es JSON válido.");
  }
}

function createRateLimiter(now = Date.now) {
  const windows = new Map();
  return function allow(subject) {
    const currentTime = now();
    let entry = windows.get(subject);
    if (!entry || currentTime - entry.startedAt >= RATE_LIMIT_WINDOW_MS) {
      entry = { startedAt: currentTime, count: 0 };
      windows.set(subject, entry);
    }
    if (entry.count >= RATE_LIMIT_REQUESTS) return false;
    entry.count += 1;
    if (windows.size > 5000) {
      for (const [key, value] of windows) {
        if (currentTime - value.startedAt >= RATE_LIMIT_WINDOW_MS) windows.delete(key);
      }
    }
    return true;
  };
}

function createServer({ pool, secret, allowedOrigins, now }) {
  if (!pool || typeof pool.query !== "function") throw new Error("Se requiere un pool PostgreSQL.");
  if (typeof secret !== "string" || secret.length < 32) throw new Error("El secreto de consulta debe tener al menos 32 caracteres.");
  if (!(allowedOrigins instanceof Set) || !allowedOrigins.size) throw new Error("Configura al menos un origen permitido.");
  const allowRequest = createRateLimiter(now);

  return http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "GET" && url.pathname === "/healthz") {
      try {
        await pool.query("SELECT 1");
        sendJson(response, 200, { success: true });
      } catch (error) {
        console.error("Registry database health check failed:", error.code || "query error");
        sendJson(response, 503, { success: false });
      }
      return;
    }

    const origin = request.headers.origin;
    if (!origin || !allowedOrigins.has(origin)) {
      sendJson(response, 403, { success: false, message: "Origen no autorizado." });
      return;
    }
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    response.setHeader("Vary", "Origin");

    if (request.method === "OPTIONS") {
      response.writeHead(204, { "Cache-Control": "no-store" });
      response.end();
      return;
    }

    if (request.method !== "POST" || url.pathname !== "/api/v1/lookup" || url.search) {
      sendJson(response, 404, { success: false, message: "Ruta no encontrada." });
      return;
    }

    try {
      const authorization = String(request.headers.authorization || "");
      const token = authorization.match(/^Bearer ([A-Za-z0-9_.-]+)$/)?.[1] || "";
      let claims;
      try {
        claims = verifyLookupToken(token, secret);
      } catch {
        throw new HttpError(401, "La autorización de consulta expiró. Intenta nuevamente.");
      }

      const contentType = String(request.headers["content-type"] || "")
        .split(";")[0]
        .trim()
        .toLowerCase();
      if (contentType !== "application/json") {
        throw new HttpError(415, "La solicitud debe usar formato JSON.");
      }
      const body = await readJson(request);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new HttpError(400, "El cuerpo de la solicitud debe ser un objeto JSON.");
      }
      const permission = body.permission;
      if (permission !== "clinic" && permission !== "sales") {
        throw new HttpError(400, "El módulo de consulta no es válido.");
      }
      if (claims.permissions[permission] !== true) {
        throw new HttpError(403, "Tu usuario no tiene permiso para consultar el registro.");
      }
      if (!allowRequest(`${claims.sub}:${permission}`)) {
        throw new HttpError(429, "Se alcanzó el límite temporal de consultas. Intenta más tarde.");
      }

      let lookup;
      try {
        lookup = normalizeLookupIdentifier(body.identification);
      } catch (error) {
        throw new HttpError(400, error.message);
      }
      const query = await pool.query(
        `SELECT ruc, legal_name, commercial_name, taxpayer_status, contributor_class,
                contributor_type, establishment_number, establishment_status,
                province, canton, parish
         FROM public.sri_registry_pichincha
         WHERE ruc = $1
         ORDER BY
           (upper(taxpayer_status) = 'ACTIVO') DESC,
           (upper(establishment_status) IN ('ABIERTO', 'ACTIVO')) DESC,
           (establishment_number = '001') DESC,
           establishment_number
         LIMIT $2`,
        [lookup.ruc, MAX_RESULTS + 1],
      );
      const results = query.rows.slice(0, MAX_RESULTS).map(record => ({
        legalName: record.legal_name,
        commercialName: record.commercial_name,
        taxpayerStatus: record.taxpayer_status,
        contributorClass: record.contributor_class,
        contributorType: record.contributor_type,
        establishmentNumber: record.establishment_number,
        establishmentStatus: record.establishment_status,
        province: record.province,
        canton: record.canton,
        parish: record.parish,
        location: registryLocation(record),
      }));
      sendJson(response, 200, {
        success: true,
        found: results.length > 0,
        inputType: lookup.inputType,
        truncated: query.rows.length > MAX_RESULTS,
        results: results,
      });
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 503;
      if (status === 503) console.error("SRI registry lookup failed:", error.message);
      sendJson(response, status, {
        success: false,
        message: status === 503 ? "El servicio de consulta no está disponible temporalmente." : error.message,
      });
    }
  });
}

function parseAllowedOrigins(value) {
  const entries = String(value || "").split(",").map(entry => entry.trim()).filter(Boolean);
  if (!entries.length) throw new Error("Falta configurar APP_ALLOWED_ORIGINS.");
  return new Set(entries.map(entry => {
    const url = new URL(entry);
    if (url.origin !== entry || url.protocol !== "https:" &&
        !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
      throw new Error("APP_ALLOWED_ORIGINS contiene un origen no permitido.");
    }
    return url.origin;
  }));
}

function startServer() {
  const databaseUrl = String(process.env.DATABASE_URL || "").trim();
  const secret = String(process.env.SRI_REGISTRY_LOOKUP_SECRET || "");
  const port = Number(process.env.PORT || 3100);
  if (!databaseUrl) throw new Error("Falta configurar DATABASE_URL.");
  if (secret.length < 32) throw new Error("SRI_REGISTRY_LOOKUP_SECRET debe tener al menos 32 caracteres.");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT no es válido.");

  const poolOptions = { connectionString: databaseUrl, max: 5 };
  if (process.env.PGSSLROOTCERT) {
    const fs = require("node:fs");
    poolOptions.ssl = { ca: fs.readFileSync(process.env.PGSSLROOTCERT, "utf8"), rejectUnauthorized: true };
  }
  const pool = new Pool(poolOptions);
  const server = createServer({
    pool: pool,
    secret: secret,
    allowedOrigins: parseAllowedOrigins(process.env.APP_ALLOWED_ORIGINS),
  });

  pool.query("SELECT 1")
    .then(() => server.listen(port, "127.0.0.1"))
    .catch(error => {
      console.error("Could not connect to the private PostgreSQL database:", error.code || "connection error");
      process.exitCode = 1;
      return pool.end();
    });

  server.on("close", () => pool.end());
  return server;
}

if (require.main === module) startServer();

module.exports = { createRateLimiter, createServer, parseAllowedOrigins };
