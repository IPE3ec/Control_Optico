const assert = require("node:assert/strict");
const test = require("node:test");
const { verifyLookupToken } = require("../../lib/registry.cjs");

const secret = "test-secret-with-at-least-thirty-two-bytes";

test("Worker lookup token matches the private API format and limits permissions", async () => {
  const { createLookupToken } = await import("../src/token.js");
  const token = await createLookupToken({
    secret,
    sub: "firebase-user-1",
    opticaId: "optica-1",
    permissions: { clinic: true, sales: false },
    nowSeconds: 1_800_000_000,
  });

  const claims = verifyLookupToken(token, secret, 1_800_000_001);
  assert.equal(claims.sub, "firebase-user-1");
  assert.equal(claims.opticaId, "optica-1");
  assert.deepEqual(JSON.parse(JSON.stringify(claims.permissions)), { clinic: true, sales: false });
  assert.equal(claims.exp - claims.iat, 120);
});

test("Worker refuses missing secrets and users without lookup permissions", async () => {
  const { createLookupToken } = await import("../src/token.js");
  await assert.rejects(() => createLookupToken({
    secret: "too-short",
    sub: "firebase-user-1",
    opticaId: "optica-1",
    permissions: { clinic: true, sales: false },
  }), /secreto de consulta/);
  await assert.rejects(() => createLookupToken({
    secret,
    sub: "firebase-user-1",
    opticaId: "optica-1",
    permissions: { clinic: false, sales: false },
  }), /no tiene permisos/);
});
