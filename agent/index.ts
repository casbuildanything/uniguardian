#!/usr/bin/env tsx
/**
 * Entry point. Parses --mode and dispatches.
 *
 *   tsx agent/index.ts                      → monitor (default) + API + /events SSE
 *   tsx agent/index.ts --mode unwind-once   → one forced unwind cycle
 *   tsx agent/index.ts --mode fund          → open an LP position (see uni-guardian-fund)
 *   tsx agent/index.ts --mode test-swap     → one OKX DEX swap for README tx hash
 */
import { parseArgs } from "node:util";
import type { Address } from "viem";
import { getConfig } from "./config.js";
import { getLogger } from "./lib/logger.js";
import { runMonitor } from "./automation/monitor.js";
import { startApiServer } from "./api/server.js";
import { executeUnwind } from "./core/action.js";
import { executeStandaloneSwap } from "./clients/okx-dex.js";
import { runE2E } from "./demo/e2e.js";
import { walletStatus } from "./lib/agentic-wallet.js";
import { writeLogEntry, Phase } from "./lib/guardian-log.js";
import { loadState, saveState } from "./lib/state.js";

const log = getLogger("entry");

async function modeMonitor(): Promise<void> {
  const api = startApiServer();
  try {
    await runMonitor();
  } finally {
    api.close();
  }
}

async function modeUnwindOnce(): Promise<void> {
  const cfg = getConfig();
  if (!cfg.LP_POSITION_TOKEN_ID) {
    log.error("LP_POSITION_TOKEN_ID required for unwind-once");
    process.exitCode = 2;
    return;
  }
  const res = await executeUnwind({
    positionTokenId: BigInt(cfg.LP_POSITION_TOKEN_ID),
    ilBps: 0,
    feeAprBps: 0,
    reason: "manual --mode unwind-once",
    use7702: true,
  });
  log.info({ res }, "unwind-once complete");
}

async function modeTestSwap(): Promise<void> {
  const cfg = getConfig();
  const amount = BigInt(process.env.TEST_SWAP_AMOUNT_MICRO ?? "1000000"); // 1 USDC default
  const res = await executeStandaloneSwap({
    chainId: 196,
    fromToken: cfg.USDC_ADDRESS as Address,
    toToken: (process.env.TEST_SWAP_TO_TOKEN ?? cfg.USDC_ADDRESS) as Address,
    amountIn: amount,
    slippageBps: 50,
    force: true,
  });
  log.info({ txHash: res.txHash }, "test swap broadcast — paste into README Live Artifacts table");
}

async function modeFund(): Promise<void> {
  const cfg = getConfig();
  const status = await walletStatus();
  if (!status.loggedIn || !status.address) {
    log.error("wallet not logged in — run: onchainos wallet login <email>");
    process.exitCode = 2;
    return;
  }
  const state = await loadState();
  state.ownerAddress = status.address;

  // The actual bridge + mint flow depends on the user's source chain and is
  // documented step-by-step in uni-guardian-fund/SKILL.md. We expose a minimal
  // scaffold here: if LP_POSITION_TOKEN_ID is already known (user minted via
  // the skill), just persist + emit FUND_INIT. Otherwise, instruct.
  if (!cfg.LP_POSITION_TOKEN_ID) {
    log.warn(
      "no LP_POSITION_TOKEN_ID yet. Follow `.agents/project-skills/uni-guardian-fund/SKILL.md` to bridge, swap, and NPM.mint. Then set LP_POSITION_TOKEN_ID in .env and re-run.",
    );
    await saveState(state);
    return;
  }

  state.positionTokenId = cfg.LP_POSITION_TOKEN_ID;
  state.positionChainId = cfg.LP_CHAIN_ID;
  await saveState(state);
  log.info({ tokenId: cfg.LP_POSITION_TOKEN_ID }, "fund state persisted");

  // FUND_INIT entry — reuse RISK_DETECTED phase with a FUND_INIT reason prefix,
  // since Solidity enum is fixed. This matches the documented convention in SKILL.md.
  try {
    const { txHash } = await writeLogEntry(cfg.UNI_GUARDIAN_LOG_ADDRESS as Address, {
      owner: status.address,
      phase: Phase.RISK_DETECTED,
      positionTokenId: BigInt(cfg.LP_POSITION_TOKEN_ID),
      ilBps: 0,
      feeAprBps: 0,
      reason: `FUND_INIT: position ${cfg.LP_POSITION_TOKEN_ID} on chain ${cfg.LP_CHAIN_ID}`,
    });
    log.info({ txHash }, "FUND_INIT audit entry written");
  } catch (err) {
    log.error({ err }, "FUND_INIT write failed — proceed manually");
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      mode: { type: "string", default: "monitor" },
    },
    allowPositionals: false,
  });

  const mode = values.mode ?? "monitor";
  log.info({ mode }, "Uni-Guardian boot");

  switch (mode) {
    case "monitor":      await modeMonitor(); break;
    case "fund":         await modeFund(); break;
    case "unwind-once":  await modeUnwindOnce(); break;
    case "test-swap":    await modeTestSwap(); break;
    case "e2e":          await runE2E(); break;
    default:
      log.error({ mode }, "unknown --mode");
      process.exitCode = 1;
  }
}

main().catch((err) => {
  log.fatal({ err }, "fatal error");
  process.exitCode = 1;
});
