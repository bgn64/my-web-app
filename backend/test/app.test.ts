import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.js";

test("GET /api/health reports that the API is ready", async (t) => {
  const app = buildApp();
  t.after(() => app.close());

  const response = await app.inject({
    method: "GET",
    url: "/api/health",
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: "ok" });
});

test("Swagger UI and its spec are unavailable by default", async (t) => {
  const app = buildApp();
  t.after(() => app.close());

  for (const url of ["/api/docs", "/api/docs/json"]) {
    assert.equal((await app.inject({ url })).statusCode, 404);
  }
});

test("Swagger UI serves its assets and an app spec for the same origin when enabled", async (t) => {
  const app = buildApp({ enableSwaggerUi: true });
  t.after(() => app.close());

  const ui = await app.inject({ url: "/api/docs" });
  assert.equal(ui.statusCode, 200);
  assert.match(ui.body, /swagger-ui-bundle\.js/);
  const asset = await app.inject({ url: "/api/docs/static/swagger-ui-bundle.js" });
  assert.equal(asset.statusCode, 200);
  assert.match(asset.headers["content-type"] ?? "", /javascript/);

  const spec = await app.inject({ url: "/api/docs/json" });
  assert.equal(spec.statusCode, 200);
  assert.deepEqual(spec.json().servers, [{ url: "/" }]);
  assert.ok(spec.json().paths["/api/health"].get);
  assert.equal(spec.json().paths["/api/docs"], undefined);
});
