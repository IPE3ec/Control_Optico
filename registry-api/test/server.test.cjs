const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");
const { createServer } = require("../server.cjs");

const secret = "test-secret-with-at-least-thirty-two-bytes";
const origin = "http://127.0.0.1:4173";

function createToken(permissions) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const claims = Buffer.from(JSON.stringify({
    iss: "control-optico",
    aud: "sri-pichincha-registry",
    sub: "staff-1",
    opticaId: "optica-1",
    permissions: permissions,
    iat: now,
    exp: now + 120,
    jti: crypto.randomUUID(),
  })).toString("base64url");
  const signature = crypto.createHmac("sha256", secret)
    .update(`${header}.${claims}`)
    .digest("base64url");
  return `${header}.${claims}.${signature}`;
}

async function withServer(pool, action) {
  const server = createServer({
    pool: pool,
    secret: secret,
    allowedOrigins: new Set([origin]),
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    await action(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("registry endpoint enforces per-module permission and applies the short-lived token", async () => {
  const queries = [];
  const pool = {
    async query(sql, values) {
      queries.push({ sql, values });
      return {
        rows: [{
          ruc: "1712345678001",
          legal_name: "Nombre SRI",
          commercial_name: "Óptica Demo",
          taxpayer_status: "ACTIVO",
          contributor_class: "OTROS",
          contributor_type: "PERSONA NATURAL",
          establishment_number: "001",
          establishment_status: "ABIERTO",
          province: "Pichincha",
          canton: "Quito",
          parish: "Centro",
        }],
      };
    },
  };

  await withServer(pool, async baseUrl => {
    const forbidden = await fetch(`${baseUrl}/api/v1/lookup`, {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: `Bearer ${createToken({ clinic: false, sales: false })}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ identification: "1712345678", permission: "clinic" }),
    });
    assert.equal(forbidden.status, 403);
    assert.equal(queries.length, 0);

    const response = await fetch(`${baseUrl}/api/v1/lookup`, {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: `Bearer ${createToken({ clinic: true, sales: false })}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ identification: "1712345678", permission: "clinic" }),
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(result.found, true);
    assert.equal(result.results[0].location, "Centro, Quito, Pichincha");
    assert.equal(result.results[0].legalName, "Nombre SRI");
    assert.equal(Object.hasOwn(result.results[0], "commercialName"), false);
    assert.doesNotMatch(queries[0].sql, /commercial_name/);
    assert.equal(Object.hasOwn(result.results[0], "ruc"), false);
    assert.deepEqual(queries[0].values, ["1712345678001", 21]);
  });
});

test("registry endpoint rejects unapproved origins and invalid identification before querying", async () => {
  let queryCount = 0;
  const pool = { async query() { queryCount += 1; return { rows: [] }; } };
  await withServer(pool, async baseUrl => {
    const originResponse = await fetch(`${baseUrl}/api/v1/lookup`, {
      method: "POST",
      headers: {
        Origin: "https://unapproved.example",
        Authorization: `Bearer ${createToken({ clinic: true, sales: true })}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ identification: "1712345678", permission: "clinic" }),
    });
    assert.equal(originResponse.status, 403);

    const invalidIdResponse = await fetch(`${baseUrl}/api/v1/lookup`, {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: `Bearer ${createToken({ clinic: true, sales: true })}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ identification: "123", permission: "clinic" }),
    });
    assert.equal(invalidIdResponse.status, 400);

    const invalidContentType = await fetch(`${baseUrl}/api/v1/lookup`, {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: `Bearer ${createToken({ clinic: true, sales: true })}`,
        "Content-Type": "text/plain",
      },
      body: JSON.stringify({ identification: "1712345678", permission: "clinic" }),
    });
    assert.equal(invalidContentType.status, 415);

    const invalidBody = await fetch(`${baseUrl}/api/v1/lookup`, {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: `Bearer ${createToken({ clinic: true, sales: true })}`,
        "Content-Type": "application/json",
      },
      body: "null",
    });
    assert.equal(invalidBody.status, 400);
    assert.equal(queryCount, 0);
  });
});
