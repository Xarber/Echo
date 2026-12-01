// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import {
  createServiceClient,
  createUserClient,
  createXCenterOIDC,
  issuer,
  type LoginTransaction,
} from "@xcenter-id/server";
import { z } from "zod";

const proofSchema = z.string().regex(/^[a-f0-9]{64}$/);
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const cookieName = "__Host-echo-xid";
const browserCookie = (value: string, age: number) =>
  `${cookieName}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;

export function registerXCenter(
  app: FastifyInstance,
  db: DatabaseSync,
  issue: (
    user: string,
    expiry: number,
    refresh?: string,
    accessExpiry?: number,
  ) => string,
  findOwner: (request: {
    headers: { authorization?: string };
  }) => Promise<string>,
) {
  const {
    XCENTER_CLIENT_ID: clientId,
    XCENTER_CLIENT_SECRET: clientSecret,
    XCENTER_REDIRECT_URI: redirectUri,
  } = process.env;
  if (!clientId || !clientSecret || !redirectUri) return;
  const callback = new URL(redirectUri);
  if (
    callback.protocol !== "https:" ||
    callback.username ||
    callback.password ||
    callback.search ||
    callback.hash ||
    callback.pathname !== "/api/account/callback"
  )
    throw new Error("Invalid Echo X-Center callback configuration");

  const databaseKey = process.env.XCENTER_DATABASE_KEY;
  if (databaseKey) {
    const service = createServiceClient({ clientId, databaseKey, file: false });
    app.get("/auth/xcenter/service-status", async (req, reply) => {
      await findOwner(req);
      try {
        await service.records.list("service_status", {
          signal: AbortSignal.timeout(5000),
        });
        return { ready: true };
      } catch {
        return reply
          .code(503)
          .send({ message: "Echo service storage is unavailable." });
      }
    });
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS xcenter_identities (
      issuer TEXT NOT NULL, subject TEXT NOT NULL,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY(issuer, subject)
    );
    CREATE TABLE IF NOT EXISTS xcenter_settings (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, settings TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS xcenter_logins (
      id TEXT PRIMARY KEY, proof TEXT NOT NULL, expiry INTEGER NOT NULL,
      link_user TEXT REFERENCES users(id) ON DELETE CASCADE,
      browser TEXT, state TEXT UNIQUE, tx TEXT, subject TEXT
    );
  `);

  for (const table of ["xcenter_logins", "xcenter_identities"] as const) {
    if (
      !db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .some((column) => column.name === "profile")
    )
      db.exec(`ALTER TABLE ${table} ADD COLUMN profile TEXT`);
  }

  if (
    !db
      .prepare("PRAGMA table_info(xcenter_logins)")
      .all()
      .some((column) => column.name === "renewal")
  )
    db.exec("ALTER TABLE xcenter_logins ADD COLUMN renewal TEXT");

  let sdk: ReturnType<typeof createXCenterOIDC> | undefined;
  function oidc() {
    return (sdk ??= createXCenterOIDC({
      clientId,
      clientSecret,
      redirectUri,
      file: false,
      scopes: ["openid", "profile", "offline_access"],
    }).catch((error) => {
      sdk = undefined;
      throw error;
    }));
  }
  const sessionCookie = "__Host-echo-session";
  const cookie = (token: string, age: number) =>
    `${sessionCookie}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;
  app.addHook("onRequest", async (req, reply) => {
    if (req.headers.authorization) return;
    if (
      !["GET", "HEAD"].includes(req.method) &&
      req.headers.origin !== callback.origin
    )
      return;
    const token = req.headers.cookie?.match(
      /(?:^|;\s*)__Host-echo-session=([A-Za-z0-9_-]{43})(?:;|$)/,
    )?.[1];
    if (!token) return;
    if (req.url !== "/auth/logout" && req.url !== "/auth/xcenter/claim") {
      const session = db
        .prepare("SELECT user_id FROM sessions WHERE token_hash=?")
        .get(digest(token));
      if (!session || session.user_id !== req.headers["x-echo-account"]) return;
    }
    req.headers.authorization = `Bearer ${token}`;
    if (req.url === "/auth/logout") reply.header("Set-Cookie", cookie("", 0));
  });

  const inFlight = new Map<string, Promise<void>>();
  app.addHook("onRequest", async (req, reply) => {
    const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (!bearer || req.url === "/auth/logout") return;
    const hash = digest(bearer);
    const pending = inFlight.get(hash);
    if (pending) return pending;
    const now = Date.now();
    const row = db
      .prepare(
        `SELECT r.refresh FROM xcenter_session_renewal r
      JOIN sessions s USING(token_hash) WHERE r.token_hash=? AND r.access_expiry<=? AND s.expires_at>?`,
      )
      .get(hash, now + 60_000, now) as { refresh: string | null } | undefined;
    if (!row) return;
    if (!row.refresh) {
      db.prepare("DELETE FROM sessions WHERE token_hash=?").run(hash);
      return;
    }
    const refresh = row.refresh;
    const locked = db
      .prepare(
        "UPDATE xcenter_session_renewal SET refresh=NULL WHERE token_hash=? AND refresh=?",
      )
      .run(hash, refresh);
    if (!locked.changes) return;
    const operation = (async () => {
      try {
        const tokens = await (await oidc()).refresh(refresh);
        if (!tokens.refresh_token || tokens.refresh_token === refresh)
          throw new Error("Missing rotated refresh token");
        const updatedAt = Date.now();
        db.exec("BEGIN IMMEDIATE");
        try {
          db.prepare(
            "UPDATE xcenter_session_renewal SET refresh=?,access_expiry=? WHERE token_hash=?",
          ).run(
            tokens.refresh_token,
            updatedAt +
              Math.min(600, Math.max(0, tokens.expires_in ?? 600)) * 1000,
            hash,
          );
          db.prepare("UPDATE sessions SET expires_at=? WHERE token_hash=?").run(
            updatedAt + 14 * 86400000,
            hash,
          );
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      } catch {
        // A consumed token must never be attempted a second time.
        db.prepare("DELETE FROM sessions WHERE token_hash=?").run(hash);
      }
    })();
    inFlight.set(hash, operation);
    try {
      await operation;
      if (
        req.headers.cookie?.includes(`${sessionCookie}=${bearer}`) &&
        db.prepare("SELECT 1 FROM sessions WHERE token_hash=?").get(hash)
      )
        reply.header("Set-Cookie", cookie(bearer, 14 * 86400));
    } finally {
      inFlight.delete(hash);
    }
  });
  app.get("/auth/xcenter", async (_, reply) =>
    reply.header("Cache-Control", "no-store").send({ clientId }),
  );
  async function linkedOwner(req: { headers: { authorization?: string } }) {
    const id = await findOwner(req);
    if (!db.prepare("SELECT 1 FROM xcenter_identities WHERE user_id=?").get(id))
      throw Object.assign(new Error("Link your X-Center ID first"), {
        statusCode: 403,
      });
    return id;
  }
  const settingsSchema = z
    .object({
      theme: z.enum(["system", "light", "dark"]),
      autoCheck: z.boolean(),
    })
    .strict();
  app.get("/auth/xcenter/settings", async (req) => {
    const id = await linkedOwner(req);
    const row = db
      .prepare("SELECT revision,settings FROM xcenter_settings WHERE user_id=?")
      .get(id) as { revision: number; settings: string } | undefined;
    return row
      ? {
          revision: row.revision,
          settings: settingsSchema.parse(JSON.parse(row.settings)),
        }
      : { revision: 0, settings: null };
  });
  app.put("/auth/xcenter/settings", async (req, reply) => {
    const id = await linkedOwner(req);
    const { revision, settings } = z
      .object({
        revision: z.number().int().nonnegative(),
        settings: settingsSchema,
      })
      .parse(req.body);
    const payload = JSON.stringify(settings);
    const result =
      revision === 0
        ? db
            .prepare("INSERT OR IGNORE INTO xcenter_settings VALUES(?,1,?)")
            .run(id, payload)
        : db
            .prepare(
              "UPDATE xcenter_settings SET settings=?,revision=revision+1 WHERE user_id=? AND revision=?",
            )
            .run(payload, id, revision);
    if (!result.changes)
      return reply.code(409).send({
        message:
          "Saved settings changed on another device. Reload them before trying again.",
      });
    return { revision: revision + 1, settings };
  });
  app.post(
    "/auth/xcenter/prepare",
    { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { challenge } = z
        .object({ challenge: proofSchema })
        .parse(req.body);
      const user = req.headers.authorization ? await findOwner(req) : null;
      const id = randomBytes(32).toString("hex");
      db.prepare("DELETE FROM xcenter_logins WHERE expiry <= ?").run(
        Date.now(),
      );
      db.prepare(
        "INSERT INTO xcenter_logins (id,proof,expiry,link_user) VALUES(?,?,?,?)",
      ).run(id, challenge, Date.now() + 10 * 60_000, user);
      return reply.header("Cache-Control", "no-store").send({
        id,
        url: new URL(`/api/auth/xcenter/start/${id}`, callback).href,
      });
    },
  );
  app.get("/auth/xcenter/start/:id", async (req, reply) => {
    const { id } = z.object({ id: proofSchema }).parse(req.params);
    const { url, transaction } = await (await oidc()).begin();
    const key = randomBytes(32).toString("hex");
    const row = db
      .prepare(
        `UPDATE xcenter_logins SET browser=?,state=?,tx=?
      WHERE id=? AND expiry>? AND state IS NULL`,
      )
      .run(
        digest(key),
        transaction.state,
        JSON.stringify(transaction),
        id,
        Date.now(),
      );
    if (!row.changes)
      return reply
        .code(410)
        .send({ message: "Sign-in expired. Please try again." });
    return reply
      .header("Set-Cookie", browserCookie(key, 600))
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .redirect(url.href);
  });
  app.get("/account/callback", async (req, reply) => {
    reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer");
    const url = new URL(callback);
    url.search = req.url.slice(
      req.url.indexOf("?") < 0 ? req.url.length : req.url.indexOf("?"),
    );
    const key = req.headers.cookie
      ?.split(/;\s*/)
      .find((value) => value.startsWith(`${cookieName}=`))
      ?.slice(cookieName.length + 1);
    const state = url.searchParams.get("state");
    if (!key || !state)
      return reply
        .code(400)
        .send("Sign-in expired. Return to Echo and try again.");
    const row = db
      .prepare(
        `SELECT id,tx FROM xcenter_logins
      WHERE state=? AND browser=? AND expiry>? AND tx IS NOT NULL`,
      )
      .get(state, digest(key), Date.now()) as
      { id: string; tx: string } | undefined;
    if (!row)
      return reply
        .code(400)
        .send("Sign-in expired. Return to Echo and try again.");
    db.prepare("UPDATE xcenter_logins SET tx=NULL WHERE id=?").run(row.id);
    reply.header("Set-Cookie", browserCookie("", 0));
    try {
      const { identity, tokens } = await (
        await oidc()
      ).complete(url, JSON.parse(row.tx) as LoginTransaction);
      if (!identity.sub) throw new Error("Missing account identity");
      const name =
        typeof identity.name === "string"
          ? identity.name.trim().slice(0, 256)
          : "";
      const username =
        typeof identity.preferred_username === "string"
          ? identity.preferred_username.trim().slice(0, 128)
          : "";
      const picture = await accountPhoto(clientId, tokens.access_token);
      const profile =
        name || username
          ? JSON.stringify({ name: name || username, username, picture })
          : null;
      const expiry =
        Date.now() +
        Math.min(600, Math.max(0, tokens.expires_in ?? 600)) * 1000;
      const renewal = JSON.stringify({ expiry, refresh: tokens.refresh_token });
      db.prepare(
        "UPDATE xcenter_logins SET subject=?,profile=?,renewal=? WHERE id=? AND expiry>?",
      ).run(identity.sub, profile, renewal, row.id, Date.now());
      return reply.redirect(
        new URL("/settings?echoAccount=complete", callback).href,
      );
    } catch {
      db.prepare("DELETE FROM xcenter_logins WHERE id=?").run(row.id);
      return reply.redirect(
        new URL("/settings?echoAccount=retry", callback).href,
      );
    }
  });
  app.post("/auth/xcenter/claim", async (req, reply) => {
    const { id, proof, web } = z
      .object({
        id: proofSchema,
        proof: proofSchema,
        web: z.boolean().optional(),
      })
      .parse(req.body);
    reply.header("Cache-Control", "no-store");
    const linkOwner = req.headers.authorization ? await findOwner(req) : null;
    db.exec("BEGIN IMMEDIATE");
    try {
      const row = db
        .prepare(
          "SELECT subject,link_user,profile,renewal FROM xcenter_logins WHERE id=? AND proof=? AND expiry>?",
        )
        .get(id, digest(proof), Date.now()) as
        | {
            subject: string | null;
            link_user: string | null;
            profile: string | null;
            renewal: string | null;
          }
        | undefined;
      if (!row) {
        db.exec("ROLLBACK");
        return reply
          .code(410)
          .send({ message: "Sign-in expired. Please try again." });
      }
      if (row.link_user !== linkOwner) {
        db.exec("ROLLBACK");
        return reply
          .code(403)
          .send({ message: "Sign-in account changed. Start again." });
      }
      if (!row.subject) {
        db.exec("ROLLBACK");
        return reply.code(202).send({ pending: true });
      }
      const existing = db
        .prepare(
          "SELECT user_id FROM xcenter_identities WHERE issuer=? AND subject=?",
        )
        .get(issuer, row.subject) as { user_id: string } | undefined;
      if (
        row.link_user &&
        (existing
          ? existing.user_id !== row.link_user
          : db
              .prepare("SELECT 1 FROM xcenter_identities WHERE user_id=?")
              .get(row.link_user))
      ) {
        db.prepare("DELETE FROM xcenter_logins WHERE id=?").run(id);
        db.exec("COMMIT");
        return reply.code(409).send({
          message: "That X-Center ID is already linked to another account.",
        });
      }
      const userId = existing?.user_id ?? row.link_user ?? randomUUID();
      if (!existing) {
        if (!row.link_user)
          db.prepare("INSERT INTO users VALUES(?,?,?,?)").run(
            userId,
            `${userId}@xcenter.invalid`,
            "external",
            new Date().toISOString(),
          );
        if (row.link_user)
          db.prepare(
            "UPDATE users SET email=?,password='external' WHERE id=?",
          ).run(`${userId}@xcenter.invalid`, userId);
        db.prepare(
          "INSERT INTO xcenter_identities (issuer,subject,user_id) VALUES(?,?,?)",
        ).run(issuer, row.subject, userId);
      }
      db.prepare("DELETE FROM xcenter_logins WHERE id=?").run(id);
      if (row.profile)
        db.prepare(
          "UPDATE xcenter_identities SET profile=? WHERE user_id=?",
        ).run(row.profile, userId);
      const { expiry, refresh } = row.renewal
        ? (JSON.parse(row.renewal) as { expiry: number; refresh?: string })
        : { expiry: Date.now() + 600_000, refresh: undefined };
      const token = issue(
        userId,
        refresh ? Date.now() + 14 * 86400000 : expiry,
        refresh,
        expiry,
      );
      db.exec("COMMIT");
      if (web && req.headers.origin === callback.origin) {
        reply.header(
          "Set-Cookie",
          refresh
            ? cookie(token, 14 * 86400)
            : cookie(
                token,
                Math.max(0, Math.floor((expiry - Date.now()) / 1000)),
              ),
        );
        return { userId };
      }
      return { userId, token };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  });
}

const photoTypes = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
]);
const photoLimit = 1024 * 1024;

async function accountPhoto(clientId: string, accessToken: string) {
  try {
    const client = createUserClient({
      clientId,
      getAccessToken: () => accessToken,
    });
    const response = await client.avatar({ signal: AbortSignal.timeout(2500) });
    const type = response.headers.get("content-type")?.split(";")[0].trim();
    if (
      !type ||
      !photoTypes.has(type) ||
      !response.body ||
      Number(response.headers.get("content-length")) > photoLimit
    ) {
      await response.body?.cancel();
      return;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > photoLimit) {
        await reader.cancel();
        return;
      }
      chunks.push(value);
    }
    if (size)
      return `data:${type};base64,${Buffer.concat(chunks).toString("base64")}`;
  } catch {
    // An unavailable or missing photo must never interrupt sign-in.
  }
}
