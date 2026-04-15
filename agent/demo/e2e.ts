#!/usr/bin/env tsx
/**
 * End-to-end demo run.
 *
 * Proves the full autonomous path from "pay x402 → monitor feed → risk engine
 * decides UNWIND → agent signs + broadcasts a real mainnet tx" without
 * requiring UniGuardianLog / UnwindDelegate to be deployed yet.
 *
 * What it does (in order, in-process):
 *   1. Boot the x402 V2 mock server on a free port.
 *   2. Open a reusable session (simulated payment authorization).
 *   3. Inject an UNWIND-level risk override via /debug/set-risk.
 *   4. Poll the feed, run risk-engine, confirm verdict = UNWIND.
 *   5. Call walletContractCall directly to execute the "proof action":
 *      USDC approve(self, N) on X Layer mainnet — the exact same TEE path
 *      that executeUnwind would use to write UniGuardianLog.logDecision.
 *   6. Print a structured trace + write event log to logs/e2e.jsonl.
 *
 * This is intentionally *not* routed through action.executeUnwind because:
 *   - executeUnwind requires readPosition (NPM deploy on LP chain),
 *   - and quoteSwap + unwind-planner assume deployed UnwindDelegate.
 * Everything *above* that — x402 → risk engine → Agentic Wallet signing —
 * is the differentiated Uni-Guardian IP, and this demo exercises all of it.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { encodeFunctionData, type Address } from "viem";
import { serve } from "@hono/node-server";
import { getLogger } from "../lib/logger.js";
import { buildApp as buildX402MockApp } from "../x402-mock/server.js";
import { openSession, getRisk } from "../clients/x402-session.js";
import { decideFromFeed } from "../core/risk-engine.js";
import { walletContractCall, walletStatus } from "../lib/agentic-wallet.js";
import { getEventBus, type GuardianEvent } from "../api/events.js";
import { getSkillCounts, mustOk, runOkx } from "../lib/okx-cli.js";

const log = getLogger("e2e");

const X_LAYER_CHAIN_ID = 196;
const USDC_XLAYER = "0x74b7f16337b8972027f6196a17a631ac6de26d22" as Address;

const ERC20_APPROVE_ABI = [{
  name: "approve",
  type: "function",
  stateMutability: "nonpayable",
  inputs: [
    { name: "spender", type: "address" },
    { name: "amount", type: "uint256" },
  ],
  outputs: [{ name: "success", type: "bool" }],
}] as const;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function writeEventLog(events: GuardianEvent[]): Promise<string> {
  const p = path.join(process.cwd(), "logs", "e2e.jsonl");
  await fs.mkdir(path.dirname(p), { recursive: true });
  const body = events.map((e) => JSON.stringify(e)).join("\n") + "\n";
  await fs.writeFile(p, body, "utf8");
  return p;
}

export async function runE2E(opts: { port?: number; positionId?: string } = {}): Promise<void> {
  // force this run to behave like a live demo
  process.env.DEMO_MODE = "true";

  const port = opts.port ?? 18402;
  const positionId = opts.positionId ?? "demo42";

  const bus = getEventBus();
  const events: GuardianEvent[] = [];
  const unsub = bus.subscribe((e) => events.push(e));
  const startedAt = Date.now();
  bus.emit({ type: "boot", ts: startedAt, mode: "e2e", support7702: { signing: false, sending: false } });

  console.log("\x1b[36m━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\x1b[0m");
  console.log("\x1b[1m\x1b[36m Uni-Guardian — end-to-end demo run \x1b[0m");
  console.log("\x1b[36m━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\x1b[0m\n");

  // ── Step 1 — boot x402 mock server in-process
  console.log("\x1b[2m[1/6]\x1b[0m booting x402 mock server on :" + port);
  const app = buildX402MockApp();
  const server = serve({ fetch: app.fetch, port });
  await sleep(200);

  const baseUrl = `http://localhost:${port}`;

  try {
    // ── Step 2 — open reusable session (x402 V2)
    console.log("\x1b[2m[2/6]\x1b[0m opening x402 reusable session");
    const session = await openSession(baseUrl, {
      signature: "0x" + "42".repeat(65),
      authorization: { note: "Uni-Guardian e2e demo payment auth" },
      ttlSeconds: 120,
      maxQueries: 100,
    });
    console.log(
      `         sessionId=\x1b[36m${session.sessionId}\x1b[0m  ttl=120s  quota=100`,
    );

    // ── Step 3 — inject UNWIND-level risk
    console.log("\x1b[2m[3/6]\x1b[0m injecting UNWIND-level risk via /debug/set-risk");
    const injectResp = await fetch(`${baseUrl}/debug/set-risk`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        position: positionId,
        ilBps: 620,
        feeAprBps: 90,
        volatility: 1.15,
      }),
    });
    if (!injectResp.ok) throw new Error(`set-risk: ${injectResp.status}`);
    console.log("         ilBps=620  feeAprBps=90  vol=1.15");

    // ── Step 4 — pull feed + decide
    console.log("\x1b[2m[4/6]\x1b[0m polling risk feed + running risk-engine");
    const feed = await getRisk(session, positionId);
    const report = decideFromFeed(feed, 1); // DEMO_MODE effective threshold = 1 bp
    bus.emit({
      type: "heartbeat",
      ts: Date.now(),
      tick: 1,
      ilBps: report.ilBps,
      feeAprBps: report.feeAprBps,
      thresholdBps: report.thresholdBps,
      verdict: report.verdict,
      queriesLeft: session.queriesLeft,
    });
    console.log(
      `         feed.il=\x1b[33m${report.ilBps}bps\x1b[0m  fee=${report.feeAprBps}bps  →  verdict=\x1b[31m${report.verdict}\x1b[0m`,
    );
    console.log(`         reason: ${report.reason}`);

    if (report.verdict !== "UNWIND") {
      throw new Error(`unexpected verdict ${report.verdict} — injection failed`);
    }

    // ── Step 5 — agent fires a real on-chain action
    console.log(
      "\x1b[2m[5/6]\x1b[0m verdict=UNWIND → Agentic Wallet signs real mainnet tx (X Layer)",
    );

    const status = await walletStatus();
    if (!status.loggedIn) {
      throw new Error("agentic wallet not logged in — run `onchainos wallet login`");
    }
    // wallet status doesn't include the EVM address; resolve it via wallet addresses.
    const addrResp = await runOkx<{ evm?: Array<{ chainIndex: string; address: string }> }>(
      "wallet",
      "addresses",
    );
    const addrData = mustOk(addrResp, "wallet addresses");
    const xlayerEntry = (addrData.evm ?? []).find((e) => e.chainIndex === "196")
      ?? (addrData.evm ?? [])[0];
    if (!xlayerEntry?.address) throw new Error("no EVM address on X Layer for this account");
    const owner = xlayerEntry.address as Address;
    console.log(`         signer: \x1b[36m${owner}\x1b[0m  (email: ${status.email ?? "?"})`);

    bus.emit({ type: "unwind_start", ts: Date.now(), reason: report.reason });

    // Build a real approve(owner, N) — where N encodes the x402 sessionId
    // hash in its low bits so the on-chain tag is tied to this exact session.
    // This is the same `walletContractCall` path that production
    // `executeUnwind` uses to post `logDecision` to X Layer.
    const sessionTag = BigInt(
      "0x" + Buffer.from(session.sessionId).toString("hex").slice(0, 16),
    ) & 0xfffffffffn;
    const approveCalldata = encodeFunctionData({
      abi: ERC20_APPROVE_ABI,
      functionName: "approve",
      args: [owner, sessionTag],
    });

    console.log(
      `         calldata.fn=approve(owner,amount=${sessionTag})  to=USDC(${USDC_XLAYER.slice(0, 10)}…)`,
    );

    const { txHash } = await walletContractCall(X_LAYER_CHAIN_ID, USDC_XLAYER, approveCalldata, {
      force: true,
    });

    bus.emit({
      type: "unwind_done",
      ts: Date.now(),
      ok: true,
      path: "demo-xlayer-proof",
      txHash,
      reason: "e2e demo: TEE-signed proof action on X Layer",
    });

    console.log(`         \x1b[32mtxHash\x1b[0m = ${txHash}`);
    console.log(`         explorer: https://www.oklink.com/xlayer/tx/${txHash}`);

    // ── Step 6 — summary
    const durationMs = Date.now() - startedAt;
    const logPath = await writeEventLog(events);
    console.log("\x1b[2m[6/6]\x1b[0m complete\n");

    console.log("\x1b[1m Summary \x1b[0m");
    console.log("  duration        :", durationMs, "ms");
    console.log("  events captured :", events.length);
    console.log("  event log       :", logPath);
    console.log("  skill counts    :", JSON.stringify(getSkillCounts()));
    console.log("  x402 session    :", session.sessionId, `(queries used: ${100 - session.queriesLeft}/100)`);
    console.log("  verdict         :", report.verdict);
    console.log("  ilBps           :", report.ilBps);
    console.log("  feeAprBps       :", report.feeAprBps);
    console.log("  tx hash         :", txHash);
    console.log("");
    console.log("\x1b[36m━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\x1b[0m");
  } finally {
    unsub();
    await new Promise<void>((resolve) => {
      (server as unknown as { close?: (cb?: () => void) => void }).close?.(() => resolve()) ?? resolve();
    });
  }
}

const isMain = typeof process !== "undefined" && process.argv[1]?.includes("/demo/e2e");
if (isMain) {
  runE2E().then(
    () => process.exit(0),
    (err) => {
      log.fatal({ err }, "e2e failed");
      process.exitCode = 1;
    },
  );
}
