import { SignJWT } from "jose";

const TOKEN_ISSUER = "control-optico";
const TOKEN_AUDIENCE = "sri-pichincha-registry";
const TOKEN_LIFETIME_SECONDS = 120;

export async function createLookupToken({ secret, sub, opticaId, permissions, nowSeconds = Math.floor(Date.now() / 1000) }) {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new Error("El secreto de consulta no está configurado.");
  }
  if (typeof sub !== "string" || !sub || typeof opticaId !== "string" || !opticaId) {
    throw new Error("La identidad de consulta no es válida.");
  }
  if (!permissions || typeof permissions.clinic !== "boolean" ||
      typeof permissions.sales !== "boolean" || (!permissions.clinic && !permissions.sales)) {
    throw new Error("El usuario no tiene permisos para consultar el registro.");
  }

  return new SignJWT({ opticaId, permissions })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(TOKEN_ISSUER)
    .setAudience(TOKEN_AUDIENCE)
    .setSubject(sub)
    .setIssuedAt(nowSeconds)
    .setExpirationTime(nowSeconds + TOKEN_LIFETIME_SECONDS)
    .setJti(crypto.randomUUID())
    .sign(new TextEncoder().encode(secret));
}
