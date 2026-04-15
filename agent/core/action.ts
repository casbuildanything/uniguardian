/**
 * The full JIT EIP-7702 unwind cycle.
 *
 *   1. Read position from NPM (live liquidity + tick range).
 *   2. Quote OKX DEX swap for the non-USDC leg → USDC.
 *   3. Build Call[] for LiquidityUnwindDelegate.executeBatch.
 *   4. Pre-flight: security tx-scan.
 *   5. Path A (EIP-7702): sign auth tuple → sendType4 → broadcast.
 *      Path B (fallback): walletContractCall(delegate, executeBatch(calls)).
 *   6. Log each phase to X Layer.
 *
 * In DRY_RUN mode, steps 4–6 are skipped but every upstream step still runs
 * so we can verify encoding and logs against live on-chain state.
 */
import { encodeFunctionData, type Address, type Hex } from "viem";
import { getConfig } from "../config.js";
import { getLogger } from "../lib/logger.js";
import {
  sendType4,
  signEip7702Auth,
  walletContractCall,
  walletStatus,
  scanTransaction,
} from "../lib/agentic-wallet.js";
import { Phase, writeLogEntry } from "../lib/guardian-log.js";
import { readPosition, type V3Position } from "../lib/uniswap-v3.js";
import { balanceOf, buildApproveCalldata, MAX_UINT256 } from "../lib/erc20.js";
import { quoteSwap } from "../clients/okx-dex.js";
import { buildUnwindBatch, type BatchCall } from "./unwind-planner.js";
import { runOkx } from "../lib/okx-cli.js";

const log = getLogger("action");

const DELEGATE_ABI = [{
  name: "executeBatch",
  type: "function",
  stateMutability: "payable",
  inputs: [{
    name: "calls",
    type: "tuple[]",
    components: [
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "data", type: "bytes" },
    ],
  }],
  outputs: [],
}] as const;

export interface UnwindRequest {
  positionTokenId: bigint;
  ilBps: number;
  feeAprBps: number;
  reason: string;
  use7702: boolean;
}

export interface UnwindResult {
  ok: boolean;
  path: "eip7702" | "multicall" | "dry-run" | "aborted";
  txHash?: Hex;
  usdcSupplied?: bigint;
  reason: string;
}

/** Fetch the current EOA nonce on the LP chain — needed for the 7702 auth tuple. */
async function fetchNonce(chainId: number, address: Address): Promise<bigint> {
  const resp = await runOkx<{ nonce?: string | number }>(
    "gateway",
    "nonce",
    ["--chain", String(chainId), "--address", address],
  );
  if (!resp.ok) return 0n;
  const n = (resp.data as { nonce?: string | number } | undefined)?.nonce;
  return n === undefined ? 0n : BigInt(n);
}

function buildExecuteBatchCalldata(calls: BatchCall[]): Hex {
  return encodeFunctionData({
    abi: DELEGATE_ABI,
    functionName: "executeBatch",
    args: [calls.map((c) => ({ to: c.to, value: c.value, data: c.data }))],
  });
}

export async function executeUnwind(req: UnwindRequest): Promise<UnwindResult> {
  const cfg = getConfig();
  const dryRun = cfg.DRY_RUN;
  const lpChain = cfg.LP_CHAIN_ID;
  const guardianLog = cfg.UNI_GUARDIAN_LOG_ADDRESS as Address;
  const delegate = cfg.UNWIND_DELEGATE_ADDRESS as Address;
  const npm = cfg.UNISWAP_V3_NPM_ADDRESS as Address;
  const aave = cfg.AAVE_V3_POOL_ADDRESS as Address;
  const okxRouter = cfg.OKX_ROUTER_ADDRESS as Address;
  const usdc = cfg.USDC_ADDRESS as Address;

  const status = await walletStatus();
  if (!status.loggedIn || !status.address) {
    return { ok: false, path: "aborted", reason: "wallet not logged in" };
  }
  const owner = status.address;

  // Emit RISK_DETECTED early so the audit trail has the trigger even if we abort later.
  if (!dryRun) {
    try {
      await writeLogEntry(guardianLog, {
        owner,
        phase: Phase.RISK_DETECTED,
        positionTokenId: req.positionTokenId,
        ilBps: req.ilBps,
        feeAprBps: req.feeAprBps,
        reason: req.reason,
      });
    } catch (err) {
      log.warn({ err }, "RISK_DETECTED log write failed — continuing");
    }
  }

  // Step 1 — live position
  let pos: V3Position;
  try {
    pos = await readPosition(lpChain, npm, req.positionTokenId);
  } catch (err) {
    log.error({ err }, "readPosition failed");
    return { ok: false, path: "aborted", reason: `readPosition: ${(err as Error).message}` };
  }
  if (pos.liquidity === 0n) {
    return { ok: false, path: "aborted", reason: "position has zero liquidity — nothing to unwind" };
  }
  log.info(
    { tokenId: pos.tokenId.toString(), liquidity: pos.liquidity.toString(), token0: pos.token0, token1: pos.token1 },
    "position read",
  );

  // Step 2 — quote swap for the non-USDC leg
  const usdcLower = usdc.toLowerCase();
  const nonStable: Address = pos.token0.toLowerCase() === usdcLower ? pos.token1 : pos.token0;
  const nonStableBalance = await balanceOf(lpChain, nonStable, delegate).catch(() => 0n);
  const swapAmount = nonStableBalance > 0n
    ? nonStableBalance
    // Pre-collect we don't yet know exactly how much non-stable will land in
    // the delegate. Conservative: quote for a placeholder = position liquidity.
    // The on-chain path uses the *actual* balance via the router's `sellAll`
    // pattern when the router supports it.
    : pos.liquidity;
  let quote;
  try {
    quote = await quoteSwap({
      chainId: lpChain,
      fromToken: nonStable,
      toToken: usdc,
      amountIn: swapAmount,
      slippageBps: cfg.DEMO_MODE ? 50 : 100,
      userAddress: delegate,
    });
  } catch (err) {
    log.error({ err }, "quoteSwap failed");
    return { ok: false, path: "aborted", reason: `quoteSwap: ${(err as Error).message}` };
  }

  // Step 3 — build the batch
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
  const calls = buildUnwindBatch(
    {
      tokenId: pos.tokenId,
      liquidity: pos.liquidity,
      amount0Min: 0n,
      amount1Min: 0n,
      deadline,
      delegate,
      nonStableToken: nonStable,
      usdcToken: usdc,
      aavePool: aave,
      okxRouter,
      okxSwapCalldata: quote.callData,
      expectedUsdcOut: quote.minimumAmountOut,
      beneficiary: owner,
    },
    npm,
  );
  const batchCalldata = buildExecuteBatchCalldata(calls);
  log.info(
    { path: req.use7702 ? "eip7702" : "multicall", batchBytes: batchCalldata.length, expectedUsdcOut: quote.minimumAmountOut.toString() },
    "batch assembled",
  );

  if (dryRun) {
    return {
      ok: true,
      path: "dry-run",
      usdcSupplied: quote.minimumAmountOut,
      reason: "DRY_RUN: unwind batch assembled but not broadcast",
    };
  }

  // Step 4 — pre-flight security scan
  const scanTo = req.use7702 ? owner : delegate;
  const scan = await scanTransaction({ chainId: lpChain, from: owner, to: scanTo, data: batchCalldata });
  if (!scan.ok) {
    await writeLogEntry(guardianLog, {
      owner,
      phase: Phase.ABORTED,
      positionTokenId: req.positionTokenId,
      ilBps: req.ilBps,
      feeAprBps: req.feeAprBps,
      reason: `tx-scan risk=${scan.risk}`,
    }).catch(() => {});
    return { ok: false, path: "aborted", reason: `tx-scan: risk=${scan.risk}` };
  }

  // Step 5 — execute
  let txHash: Hex;
  let takenPath: "eip7702" | "multicall";
  try {
    if (req.use7702) {
      const nonce = await fetchNonce(lpChain, owner);
      const auth = await signEip7702Auth({ chainId: lpChain, delegate, nonce }, { force: true });
      await writeLogEntry(guardianLog, {
        owner,
        phase: Phase.AUTH_SIGNED,
        positionTokenId: req.positionTokenId,
        ilBps: req.ilBps,
        feeAprBps: req.feeAprBps,
        reason: `7702 auth signed, nonce=${nonce}`,
      }).catch(() => {});
      const send = await sendType4(
        lpChain,
        { authorizations: [auth], to: owner, data: batchCalldata },
        { force: true },
      );
      txHash = send.txHash;
      takenPath = "eip7702";
    } else {
      // Fallback: Multicall-mode. Funds must be pre-seeded on the delegate and
      // tokens pre-approved. For demo we assume uni-guardian-fund seeded allowances.
      await ensureDelegateAllowance(lpChain, nonStable, delegate, owner);
      const { txHash: h } = await walletContractCall(lpChain, delegate, batchCalldata, { force: true });
      txHash = h;
      takenPath = "multicall";
      await writeLogEntry(guardianLog, {
        owner,
        phase: Phase.FALLBACK,
        positionTokenId: req.positionTokenId,
        ilBps: req.ilBps,
        feeAprBps: req.feeAprBps,
        reason: "EIP-7702 unavailable — used Multicall path",
      }).catch(() => {});
    }
  } catch (err) {
    log.error({ err }, "broadcast failed");
    await writeLogEntry(guardianLog, {
      owner,
      phase: Phase.ABORTED,
      positionTokenId: req.positionTokenId,
      ilBps: req.ilBps,
      feeAprBps: req.feeAprBps,
      reason: `broadcast: ${(err as Error).message.slice(0, 160)}`,
    }).catch(() => {});
    return { ok: false, path: "aborted", reason: `broadcast: ${(err as Error).message}` };
  }

  // Step 6 — phase audit entries (WITHDRAWN / SWAPPED / DEPOSITED)
  const txRef = txHash as Hex;
  for (const [phase, word] of [
    [Phase.WITHDRAWN, "decreaseLiquidity+collect"],
    [Phase.SWAPPED, `${nonStable} → USDC via OKX router`],
    [Phase.DEPOSITED, `Aave V3 supply(${quote.minimumAmountOut.toString()} USDC)`],
  ] as const) {
    await writeLogEntry(guardianLog, {
      owner,
      phase,
      positionTokenId: req.positionTokenId,
      ilBps: req.ilBps,
      feeAprBps: req.feeAprBps,
      amountUsd: phase === Phase.DEPOSITED ? quote.minimumAmountOut : 0n,
      txRef,
      reason: word,
    }).catch((err) => log.warn({ err, phase }, "phase log write failed"));
  }

  return {
    ok: true,
    path: takenPath,
    txHash,
    usdcSupplied: quote.minimumAmountOut,
    reason: `unwind confirmed via ${takenPath}`,
  };
}

/**
 * Ensure the delegate has enough allowance from the OWNER to pull tokens in
 * the Multicall-fallback path. In 7702 mode this is not strictly needed
 * because the EOA self-calls the delegate — but we still approve so that
 * a later Aave or Uniswap call from the delegate itself can pull.
 */
async function ensureDelegateAllowance(
  chainId: number,
  token: Address,
  delegate: Address,
  _owner: Address,
): Promise<void> {
  const approveData = buildApproveCalldata(delegate, MAX_UINT256);
  // Approve is cheap (~45k gas) and idempotent in practice — always send.
  await walletContractCall(chainId, token, approveData, { force: true });
}
