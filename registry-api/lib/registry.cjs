const crypto = require("node:crypto");

const TOKEN_ISSUER = "control-optico";
const TOKEN_AUDIENCE = "sri-pichincha-registry";
const MAX_TOKEN_LIFETIME_SECONDS = 120;

function invalidToken() {
  return new Error("El token de consulta no es válido o expiró.");
}

function verifyLookupToken(token, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof token !== "string" || token.length > 4096 || typeof secret !== "string" || secret.length < 32) {
    throw invalidToken();
  }
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) throw invalidToken();

  let header;
  let claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw invalidToken();
  }
  if (!header || typeof header !== "object" || header.alg !== "HS256" || header.typ !== "JWT" ||
      !claims || typeof claims !== "object" || Array.isArray(claims)) {
    throw invalidToken();
  }

  const expected = crypto.createHmac("sha256", secret).update(`${parts[0]}.${parts[1]}`).digest();
  const actual = Buffer.from(parts[2], "base64url");
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) throw invalidToken();

  const lifetime = claims.exp - claims.iat;
  if (claims.iss !== TOKEN_ISSUER || claims.aud !== TOKEN_AUDIENCE ||
      typeof claims.sub !== "string" || !claims.sub ||
      typeof claims.opticaId !== "string" || !claims.opticaId ||
      typeof claims.jti !== "string" || !claims.jti ||
      !Number.isInteger(claims.iat) || !Number.isInteger(claims.exp) ||
      claims.iat > nowSeconds + 30 || claims.exp <= nowSeconds ||
      lifetime < 1 || lifetime > MAX_TOKEN_LIFETIME_SECONDS ||
      !claims.permissions || typeof claims.permissions.clinic !== "boolean" ||
      typeof claims.permissions.sales !== "boolean") {
    throw invalidToken();
  }
  return claims;
}

function normalizeLookupIdentifier(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 40 || !/^[0-9 .-]+$/.test(raw)) {
    throw new Error("Ingresa solo los dígitos de la cédula o del RUC.");
  }
  const digits = raw.replace(/[ .-]/g, "");
  if (digits.length === 10) return { ruc: `${digits}001`, inputType: "cedula" };
  if (digits.length === 13) return { ruc: digits, inputType: "ruc" };
  throw new Error("Ingresa una cédula de 10 dígitos o un RUC de 13 dígitos.");
}

function registryLocation(record) {
  return [record.parish, record.canton, record.province]
    .map(value => String(value || "").trim())
    .filter(Boolean)
    .join(", ");
}

module.exports = {
  TOKEN_AUDIENCE,
  TOKEN_ISSUER,
  normalizeLookupIdentifier,
  registryLocation,
  verifyLookupToken,
};
