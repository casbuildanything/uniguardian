/**
 * SSE + REST API for the dashboard.
 *
 *   GET  /health            → liveness
 *   GET  /state             → current .agent-state.json
 *   GET  /events            → SSE stream of GuardianEvent
 *   GET  /recent            → last N events (default 50)
 *   GET  /skill-counts      → OKX skill usage tally
 *   POST /unwind-now        → force a single unwind cycle (respects DRY_RUN)
 */
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { getConfig } from "../config.js";
import { getLogger } from "../lib/logger.js";
import { loadState } from "../lib/state.js";
import { getEventBus } from "./events.js";
import { getSkillCounts } from "../lib/okx-cli.js";
import { executeUnwind } from "../core/action.js";
import { DASHBOARD_HTML } from "./dashboard-html.js";

const log = getLogger("api");

export function startApiServer(opts: { port?: number } = {}): { close: () => void } {
  const cfg = getConfig();
  const port = opts.port ?? cfg.AGENT_API_PORT;
  const app = new Hono();
  const bus = getEventBus();

  app.get("/", (c) => c.html(DASHBOARD_HTML));
  app.get("/health", (c) => c.json({ ok: true, uptime: process.uptime() }));

  app.get("/state", async (c) => c.json(await loadState()));

  app.get("/recent", (c) => {
    const n = Number(c.req.query("n") ?? 50);
    const snap = bus.snapshot();
    return c.json(snap.slice(-n));
  });

  app.get("/skill-counts", (c) => c.json(getSkillCounts()));

  app.get("/events", (c) => {
    return streamSSE(c, async (stream) => {
      // replay last 20 events on connect
      for (const e of bus.snapshot().slice(-20)) {
        await stream.writeSSE({ event: e.type, data: JSON.stringify(e) });
      }
      const unsub = bus.subscribe(async (e) => {
        try {
          await stream.writeSSE({ event: e.type, data: JSON.stringify(e) });
        } catch { /* client gone */ }
      });
      const keepalive = setInterval(() => {
        stream.writeSSE({ event: "ping", data: JSON.stringify({ t: Date.now() }) }).catch(() => {});
      }, 15_000);
      c.req.raw.signal.addEventListener("abort", () => {
        unsub();
        clearInterval(keepalive);
      });
      // hold the stream open
      await new Promise<void>((resolve) => {
        c.req.raw.signal.addEventListener("abort", () => resolve());
      });
    });
  });

  app.post("/unwind-now", async (c) => {
    const cfgNow = getConfig();
    if (!cfgNow.LP_POSITION_TOKEN_ID) {
      return c.json({ ok: false, error: "LP_POSITION_TOKEN_ID missing" }, 400);
    }
    bus.emit({ type: "unwind_start", ts: Date.now(), reason: "manual /unwind-now" });
    const res = await executeUnwind({
      positionTokenId: BigInt(cfgNow.LP_POSITION_TOKEN_ID),
      ilBps: 0,
      feeAprBps: 0,
      reason: "manual trigger via /unwind-now",
      use7702: true,
    });
    bus.emit({ type: "unwind_done", ts: Date.now(), ok: res.ok, path: res.path, txHash: res.txHash, reason: res.reason });
    return c.json(res);
  });

  const server = serve({ fetch: app.fetch, port }, (info) => {
    log.info({ port: info.port }, "api server listening");
  });

  return {
    close: () => {
      (server as unknown as { close: () => void }).close?.();
    },
  };
}
