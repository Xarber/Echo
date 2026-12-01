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
    XCENTER_REDIRECT_URI: "https://echo.example/api/account/callback",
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
    const profile = {
      name: "Example Writer",
      username: "example-writer",
      picture: "data:image/png;base64,AA==",
    };
    db.prepare("UPDATE xcenter_logins SET subject=?,profile=? WHERE id=?").run(
      "provider-user",
      JSON.stringify(profile),
      id,
    );
    const completed = await claim();
    assert.equal(completed.statusCode, 200);
    const webStart = await app.inject({
      method: "POST",
      url: "/auth/xcenter/prepare",
      payload: { challenge },
    });
    const webId = webStart.json().id;
    db.prepare("UPDATE xcenter_logins SET subject=?,renewal=? WHERE id=?").run(
      "provider-user",
      JSON.stringify({
        expiry: Date.now() + 600_000,
        refresh: "fixture-refresh",
      }),
      webId,
    );
    const web = await app.inject({
      method: "POST",
      url: "/auth/xcenter/claim",
      headers: { origin: "https://echo.example" },
      payload: { id: webId, proof, web: true },
    });
    assert.equal(web.statusCode, 200);
    assert.equal(web.json().token, undefined);
    const cookie = String(web.headers["set-cookie"]);
    assert.match(cookie, /Secure; HttpOnly; SameSite=Strict; Max-Age=1209600/);
    const cookieHeader = cookie.split(";")[0];
    assert.equal(
      (
        await app.inject({
          url: "/account",
          headers: {
            cookie: cookieHeader,
            "x-echo-account": web.json().userId,
          },
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: "/auth/logout",
          headers: { cookie: cookieHeader, origin: "https://other.example" },
        })
      ).statusCode,
      401,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: "/auth/logout",
          headers: { cookie: cookieHeader, origin: "https://echo.example" },
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await app.inject({
          url: "/account",
          headers: {
            cookie: cookieHeader,
            "x-echo-account": web.json().userId,
          },
        })
      ).statusCode,
      401,
    );
    assert.equal((await claim()).statusCode, 410);
    const settingsUrl = "/auth/xcenter/settings";
    const headers = { authorization: `Bearer ${completed.json().token}` };
    assert.equal((await app.inject(settingsUrl)).statusCode, 401);
    const account = await app.inject({ url: "/account", headers });
    assert.equal(account.headers["cache-control"], "no-store");
    assert.deepEqual(account.json().profile, profile);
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
    const legacyToken = "legacy-session";
    db.prepare("INSERT INTO users VALUES(?,?,?,?)").run(
      "legacy-id",
      "legacy@example.test",
      "retired-password-hash",
      new Date().toISOString(),
    );
    db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
      createHash("sha256").update(legacyToken).digest("hex"),
      "legacy-id",
      Date.now() + 60_000,
    );
    const legacyHeaders = { authorization: `Bearer ${legacyToken}` };
    const linked = await app.inject({
      method: "POST",
      url: "/auth/xcenter/prepare",
      headers: legacyHeaders,
      payload: { challenge },
    });
    const linkId = linked.json().id;
    db.prepare("UPDATE xcenter_logins SET subject=? WHERE id=?").run(
      "legacy-provider-user",
      linkId,
    );
    const linkRequest = {
      method: "POST" as const,
      url: "/auth/xcenter/claim",
      payload: { id: linkId, proof },
    };
    assert.equal((await app.inject(linkRequest)).statusCode, 403);
    const upgraded = await app.inject({
      ...linkRequest,
      headers: legacyHeaders,
    });
    assert.equal(upgraded.statusCode, 200);
    assert.equal(upgraded.json().userId, "legacy-id");
    assert.equal(
      db.prepare("SELECT password FROM users WHERE id=?").get("legacy-id")
        ?.password,
      "external",
    );
    const returning = await app.inject({
      method: "POST",
      url: "/auth/xcenter/prepare",
      payload: { challenge },
    });
    const returningId = returning.json().id;
    db.prepare("UPDATE xcenter_logins SET subject=? WHERE id=?").run(
      "legacy-provider-user",
      returningId,
    );
    assert.equal(
      (
        await app.inject({
          ...linkRequest,
          payload: { id: returningId, proof },
        })
      ).json().userId,
      "legacy-id",
    );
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
