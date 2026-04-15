#!/usr/bin/env tsx
/**
 * x402 V2 reusable-session mock server for Uni-Guardian's IL risk feed.
 *
 * Adapted from IntentHub's price-feed mock. Session semantics are real
 * (402 payload, sessionId issuance, TTL + quota enforcement); the risk values
 * themselves are either:
 *   - injected via /debug/set-risk (DEMO_MODE) for deterministic pitches, or
 *   - generated from a σ·√t stub model.
 *
 * Replacing with a real x402 provider = change X402_MOCK_BASE_URL in .env.
 */
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { randomUUID } from "node:crypto";
import { getConfig } from "../config.js";
import { getLogger } from "../lib/logger.js";

const log = getLogger("x402-mock");

interface Session {
  id: string;
  openedAt: number;
  expiresAt: number;
  maxQueries: number;
  queriesUsed: number;
  paymentProof?: { signature: string; authorization: unknown };
}

const sessions = new Map<string, Session>();
const riskOverrides = new Map<string, { ilBps: number; feeAprBps: number; volatility: number }>();

function validSession(id: string | undefined | null): Session | null {
  if (!id) return null;
  const s = sessions.get(id);
  if (!s) return null;
  if (Date.now() > s.expiresAt) return null;
  if (s.queriesUsed >= s.maxQueries) return null;
  return s;
}

function stubRisk(positionTokenId: string) {
  const seed = Number(BigInt.asUintN(32, BigInt(`0x${Buffer.from(positionTokenId).toString("hex").slice(0, 8) || "1"}`))) / 0xffffffff;
  const vol = 0.3 + seed * 0.5;                    // 30%–80% annualized
  const horizon = 24;
  const tYears = horizon / (24 * 365);
  const oneSigma = vol * Math.sqrt(tYears);
  const il = Math.abs((2 * Math.sqrt(1 + oneSigma)) / (2 + oneSigma) - 1) * 4; // exaggerate for leverage
  const ilBps = Math.round(il * 10_000);
  const feeAprBps = Math.round(80 + seed * 120);   // 80–200 bps
  return {
    ilBps,
    feeAprBps,
    volatility: Number(vol.toFixed(4)),
    horizonHours: horizon,
    volume24hUsd: 5_000_000 + seed * 20_000_000,
  };
}

export function buildApp() {
  const cfg = getConfig();
  const app = new Hono();

  app.get("/health", (c) =>
    c.json({ ok: true, sessions: sessions.size, uptime: process.uptime() }),
  );

  // --- 402 entrypoint (IL risk) ---
  app.get("/risk", async (c) => {
    const sid = c.req.query("session") ?? c.req.header("X-Session-Id");
    const tokenId = c.req.query("position") ?? "0";
    const s = validSession(sid);
    if (!s) {
      const payload = {
        x402Version: 2,
        accepts: [
          {
            network: "eip155:196",
            amount: cfg.X402_PAYMENT_AMOUNT.toString(),
            payTo: cfg.X402_PAYTO_ADDRESS,
            asset: cfg.X402_ASSET_ADDRESS,
            maxTimeoutSeconds: 300,
            description: "Uni-Guardian IL risk feed reusable session (1000 queries / 5 min)",
          },
        ],
      };
      c.status(402);
      c.header("Content-Type", "application/json");
      return c.json(payload);
    }
    s.queriesUsed += 1;

    const stub = stubRisk(tokenId);
    const override = riskOverrides.get(tokenId);
    const out = {
      ilBps: override?.ilBps ?? stub.ilBps,
      feeAprBps: override?.feeAprBps ?? stub.feeAprBps,
      volatility: override?.volatility ?? stub.volatility,
      horizonHours: stub.horizonHours,
      volume24hUsd: stub.volume24hUsd,
      sourceTxHash: `0x${randomUUID().replace(/-/g, "").padEnd(64, "0")}`,
      session: {
        id: s.id,
        queriesUsed: s.queriesUsed,
        queriesLeft: s.maxQueries - s.queriesUsed,
        expiresAt: s.expiresAt,
      },
      t: Date.now(),
    };
    return c.json(out);
  });

  // --- Session open ---
  app.post("/session/open", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body) return c.json({ ok: false, error: "invalid json" }, 400);
    const { signature, authorization, maxQueries, ttlSeconds } = body as {
      signature?: string;
      authorization?: unknown;
      maxQueries?: number;
      ttlSeconds?: number;
    };
    if (!signature || !authorization) {
      return c.json({ ok: false, error: "signature+authorization required" }, 400);
    }
    const id = `s_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = Date.now();
    const ttl = Math.max(60, Math.min(3600, ttlSeconds ?? 300));
    sessions.set(id, {
      id,
      openedAt: now,
      expiresAt: now + ttl * 1000,
      maxQueries: Math.max(1, Math.min(100_000, maxQueries ?? 1000)),
      queriesUsed: 0,
      paymentProof: { signature, authorization },
    });
    log.info({ id, ttl, maxQueries: maxQueries ?? 1000 }, "session opened");
    return c.json({
      ok: true,
      sessionId: id,
      ttlSeconds: ttl,
      maxQueries: maxQueries ?? 1000,
    });
  });

  app.get("/session/:id", (c) => {
    const s = sessions.get(c.req.param("id"));
    if (!s) return c.json({ ok: false, error: "unknown session" }, 404);
    return c.json({
      ok: true,
      id: s.id,
      openedAt: s.openedAt,
      expiresAt: s.expiresAt,
      maxQueries: s.maxQueries,
      queriesUsed: s.queriesUsed,
      alive: Date.now() < s.expiresAt && s.queriesUsed < s.maxQueries,
    });
  });

  // --- Admin (DEMO_MODE only) ---
  if (cfg.DEMO_MODE) {
    app.post("/debug/fake-session", (c) => {
      const id = `s_demo_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
      const now = Date.now();
      sessions.set(id, {
        id,
        openedAt: now,
        expiresAt: now + 10 * 60 * 1000,
        maxQueries: 10_000,
        queriesUsed: 0,
      });
      return c.json({ ok: true, sessionId: id, note: "DEMO_MODE fake session" });
    });

    app.post("/debug/set-risk", async (c) => {
      const body = await c.req.json().catch(() => null) as {
        position?: string; ilBps?: number; feeAprBps?: number; volatility?: number;
      } | null;
      if (!body?.position) return c.json({ ok: false, error: "position required" }, 400);
      riskOverrides.set(body.position, {
        ilBps: body.ilBps ?? 500,
        feeAprBps: body.feeAprBps ?? 100,
        volatility: body.volatility ?? 0.5,
      });
      return c.json({ ok: true, override: riskOverrides.get(body.position) });
    });
  }

  return app;
}

const isMain = typeof process !== "undefined" && process.argv[1]?.includes("x402-mock");
if (isMain) {
  const cfg = getConfig();
  const app = buildApp();
  serve({ fetch: app.fetch, port: cfg.X402_MOCK_SERVER_PORT }, (info) => {
    log.info({ port: info.port }, "x402 mock server listening");
  });
}
