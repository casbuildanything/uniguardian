/**
 * The 24/7 monitor loop.
 *
 * Boot:  wallet status → open x402 session → probe 7702 → enter loop.
 * Tick:  fetch risk → decide verdict → apply dwell/cooldown → fire action or heartbeat.
 * Shut:  SIGINT → flush state → exit.
 *
 * The action step is deliberately a stub (`executeUnwind`) — filling it out
 * with live NPM.positions() reads + swap quote + 7702 signing is Phase 2 work.
 * What exists here is the *control loop*, so it can already run end-to-end
 * against the x402 mock and emit heartbeats.
 */
import { effectiveIlThresholdBps, getConfig } from "../config.js";
import { getLogger } from "../lib/logger.js";
import { getSkillCounts, runOkx } from "../lib/okx-cli.js";
import { probe7702Support } from "../lib/eip7702.js";
import {
  getRisk,
  needsRefresh,
  openSession,
  type X402SessionHandle,
} from "../clients/x402-session.js";
import { decideFromFeed } from "../core/risk-engine.js";
import { executeUnwind } from "../core/action.js";
import { getEventBus } from "../api/events.js";

const log = getLogger("monitor");

interface MonitorState {
  lastTriggerStart: number; // unix ms
  lastUnwindTs: number;
  tickCount: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function openOrRefreshSession(
  existing: X402SessionHandle | null,
  baseUrl: string,
): Promise<X402SessionHandle> {
  if (existing && !needsRefresh(existing)) return existing;
  log.info({ refreshing: Boolean(existing) }, "opening x402 session");
  return openSession(baseUrl, {
    // Mock facilitator accepts anything shaped like a signature. Real x402
    // would need a real EIP-3009 `transferWithAuthorization` signed by the EOA.
    signature: "0x" + "00".repeat(65),
    authorization: { note: "uni-guardian placeholder authorization" },
    ttlSeconds: 300,
    maxQueries: 1000,
  });
}

export async function runMonitor(): Promise<void> {
  const cfg = getConfig();
  if (!cfg.LP_POSITION_TOKEN_ID) {
    log.warn("no LP_POSITION_TOKEN_ID set — entering heartbeat-only mode");
  }

  // Precondition: Agentic Wallet logged in.
  const status = await runOkx<{ loggedIn?: boolean }>("wallet", "status");
  if (!status.ok || !("loggedIn" in (status.data ?? {}) ? (status.data as { loggedIn: boolean }).loggedIn : false)) {
    log.warn({ resp: status }, "wallet not logged in — continuing in read-only mode");
  }

  // 7702 support probe (once at boot).
  const support = await probe7702Support(async (c, s, a) => {
    const r = await runOkx(c, s, a ?? []);
    return { ok: r.ok, raw: r.ok ? r.raw : (r as { raw?: string }).raw ?? "" };
  });
  log.info({ support }, "eip-7702 probe");
  getEventBus().emit({ type: "boot", ts: Date.now(), mode: "monitor", support7702: support });

  const thresholdBps = effectiveIlThresholdBps(cfg);
  let session: X402SessionHandle | null = null;
  const state: MonitorState = { lastTriggerStart: 0, lastUnwindTs: 0, tickCount: 0 };
  const stop = new AbortController();
  const bus = getEventBus();

  process.on("SIGINT", () => {
    log.info("SIGINT — shutting down");
    stop.abort();
  });
  process.on("SIGTERM", () => {
    log.info("SIGTERM — shutting down");
    stop.abort();
  });

  while (!stop.signal.aborted) {
    try {
      session = await openOrRefreshSession(session, cfg.X402_MOCK_BASE_URL);
      const tokenId = cfg.LP_POSITION_TOKEN_ID || "0";
      const feed = await getRisk(session, tokenId);
      const report = decideFromFeed(feed, thresholdBps);
      const now = Date.now();
      state.tickCount += 1;

      log.info(
        {
          tick: state.tickCount,
          ilBps: report.ilBps,
          feeAprBps: report.feeAprBps,
          thresholdBps,
          verdict: report.verdict,
          queriesLeft: session.queriesLeft,
          fallback7702: !support.signing,
        },
        `heartbeat — ${report.verdict}`,
      );
      bus.emit({
        type: "heartbeat",
        ts: now,
        tick: state.tickCount,
        ilBps: report.ilBps,
        feeAprBps: report.feeAprBps,
        thresholdBps,
        verdict: report.verdict,
        queriesLeft: session.queriesLeft,
      });

      if (report.verdict === "HOLD") {
        state.lastTriggerStart = 0;
      } else if (report.verdict === "WAIT") {
        if (state.lastTriggerStart === 0) state.lastTriggerStart = now;
      } else if (report.verdict === "UNWIND") {
        if (state.lastTriggerStart === 0) state.lastTriggerStart = now;
        const dwellMs = now - state.lastTriggerStart;
        const cooldownMs = now - state.lastUnwindTs;
        if (dwellMs < cfg.MIN_TRIGGER_SECONDS * 1000) {
          log.info({ dwellMs }, "UNWIND signal but dwell-timer not met");
        } else if (state.lastUnwindTs && cooldownMs < cfg.UNWIND_COOLDOWN_SECONDS * 1000) {
          log.info({ cooldownMs }, "UNWIND signal but cooldown active");
        } else if (!cfg.SILENT_MODE && !cfg.DRY_RUN) {
          log.warn("UNWIND required but SILENT_MODE=false — emitting action_required");
          bus.emit({ type: "action_required", reason: report.reason, ts: now });
        } else {
          bus.emit({ type: "unwind_start", reason: report.reason, ts: now });
          const res = await executeUnwind({
            positionTokenId: BigInt(cfg.LP_POSITION_TOKEN_ID || "0"),
            ilBps: report.ilBps,
            feeAprBps: report.feeAprBps,
            reason: report.reason,
            use7702: support.signing && support.sending,
          });
          bus.emit({ type: "unwind_done", ok: res.ok, path: res.path, txHash: res.txHash, reason: res.reason, ts: Date.now() });
          if (res.ok) {
            state.lastUnwindTs = now;
            state.lastTriggerStart = 0;
          }
        }
      }
    } catch (err) {
      log.error({ err }, "tick failed");
    }

    try {
      await sleep(cfg.POLL_INTERVAL_MS);
    } catch {
      /* aborted */
    }
  }

  getEventBus().emit({ type: "shutdown", ts: Date.now() });
  log.info({ skillCounts: getSkillCounts(), state }, "monitor stopped");
}
