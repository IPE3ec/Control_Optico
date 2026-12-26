const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");
const {
  TOKEN_AUDIENCE,
  TOKEN_ISSUER,
  normalizeLookupIdentifier,
  registryLocation,
  verifyLookupToken,
} = require("../lib/registry.cjs");

const secret = "test-secret-with-at-least-thirty-two-bytes";

function signClaims(overrides = {}) {
  const now = 1_800_000_000;
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const claims = Buffer.from(JSON.stringify({
    iss: TOKEN_ISSUER,
    aud: TOKEN_AUDIENCE,
    sub: "staff-1",
    opticaId: "optica-1",
    permissions: { clinic: true, sales: false },
    iat: now,
    exp: now + 120,
    jti: "nonce-1",
    ...overrides,
  })).toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(`${header}.${claims}`).digest("base64url");
  return { token: `${header}.${claims}.${signature}`, now };
}

test("validates short-lived registry tokens and rejects altered signatures", () => {
  const { token, now } = signClaims();
  assert.equal(verifyLookupToken(token, secret, now).sub, "staff-1");
  assert.throws(() => verifyLookupToken(token + "x", secret, now), /token de consulta/);
});

test("rejects expired, overlong, and wrong-audience tokens", () => {
  const expired = signClaims({ exp: 1_799_999_999 });
  const longLived = signClaims({ exp: 1_800_000_121 });
  const wrongAudience = signClaims({ aud: "other" });
  const [header] = signClaims().token.split(".");
  const nullClaims = Buffer.from("null").toString("base64url");
  const nullSignature = crypto.createHmac("sha256", secret)
    .update(`${header}.${nullClaims}`)
    .digest("base64url");
  assert.throws(() => verifyLookupToken(expired.token, secret, expired.now), /expiró/);
  assert.throws(() => verifyLookupToken(longLived.token, secret, longLived.now), /expiró/);
  assert.throws(() => verifyLookupToken(wrongAudience.token, secret, wrongAudience.now), /expiró/);
  assert.throws(() => verifyLookupToken(`${header}.${nullClaims}.${nullSignature}`, secret), /expiró/);
});

test("looks up ten-digit cédulas through their natural-person RUC and accepts exact RUCs", () => {
  assert.deepEqual(normalizeLookupIdentifier(" 1712345678 "), {
    ruc: "1712345678001",
    inputType: "cedula",
  });
  assert.deepEqual(normalizeLookupIdentifier("17-12345678001"), {
    ruc: "1712345678001",
    inputType: "ruc",
  });
  assert.throws(() => normalizeLookupIdentifier("123456789"), /10 dígitos/);
  assert.throws(() => normalizeLookupIdentifier("1712345678X"), /solo los dígitos/);
});

test("formats only the SRI geographic fields as a location", () => {
  assert.equal(registryLocation({ parish: "Centro", canton: "Quito", province: "Pichincha" }), "Centro, Quito, Pichincha");
  assert.equal(registryLocation({ parish: "", canton: "Quito", province: "Pichincha" }), "Quito, Pichincha");
});
