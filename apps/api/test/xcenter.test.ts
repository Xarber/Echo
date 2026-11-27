// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import test from "node:test";
import { buildServer } from "../src/server.ts";

test("X-Center pickup binds proof, consumes the transaction and isolates account settings", async () => {
  const folder = mkdtempSync(join(tmpdir(), "echo-xcenter-test-"));
  const path = join(folder, "echo.db");
  const config = {
    XCENTER_CLIENT_ID: "test-client",
    XCENTER_CLIENT_SECRET: "test-only",
    XCENTER_REDIRECT_URI: "https://echo.example/api/auth/xcenter/callback",
    XCENTER_DATABASE_KEY: "",
  };
  const previous = Object.fromEntries(
    Object.keys(config).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, config);
  const app = await buildServer({ databasePath: path });
  const db = new DatabaseSync(path);
  try {
    const proof = "a".repeat(64);
    const challenge = createHash("sha256").update(proof).digest("hex");
    const prepare = await app.inject({
      method: "POST",
      url: "/auth/xcenter/prepare",
      payload: { challenge },
    });
    assert.equal(prepare.statusCode, 200);
    const { id } = prepare.json();
    const claim = (value = proof) =>
      app.inject({
        method: "POST",
        url: "/auth/xcenter/claim",
        payload: { id, proof: value },
      });
    assert.equal((await claim("b".repeat(64))).statusCode, 410);
    assert.equal((await claim()).statusCode, 202);
    // Substitute the result of an already validated provider callback.
    db.prepare("UPDATE xcenter_logins SET subject=? WHERE id=?").run(
      "provider-user",
      id,
    );
    const completed = await claim();
    assert.equal(completed.statusCode, 200);
    assert.equal((await claim()).statusCode, 410);
    const settingsUrl = "/auth/xcenter/settings";
    const headers = { authorization: `Bearer ${completed.json().token}` };
    assert.equal((await app.inject(settingsUrl)).statusCode, 401);
    const payload = {
      revision: 0,
      settings: { theme: "dark", autoCheck: true },
    };
    const save = () =>
      app.inject({ method: "PUT", url: settingsUrl, headers, payload });
    assert.equal((await save()).statusCode, 200);
    assert.equal((await save()).statusCode, 409);
    assert.deepEqual((await app.inject({ url: settingsUrl, headers })).json(), {
      revision: 1,
      settings: payload.settings,
    });
  } finally {
    db.close();
    await app.close();
    rmSync(folder, { recursive: true, force: true });
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
