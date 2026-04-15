/**
 * OKX DEX Aggregator wrapper — quote + execute helpers.
 *
 * The quote step returns both a human-readable result and the raw router
 * calldata that Uni-Guardian embeds into the 7702 batch. We never execute
 * the swap here directly — execution happens as part of the atomic batch
 * inside LiquidityUnwindDelegate.
 *
 * A separate `executeStandaloneSwap` helper exists for the Phase 1 "test swap"
 * line item in the README (demonstrates OKX DEX integration even before the
 * full unwind flow works).
 */
import type { Address, Hex } from "viem";
import { mustOk, runOkx } from "../lib/okx-cli.js";

export interface SwapQuote {
  fromToken: Address;
  toToken: Address;
  amountIn: bigint;
  expectedAmountOut: bigint;
  minimumAmountOut: bigint;
  router: Address;
  callData: Hex;
  slippageBps: number;
  raw: unknown;
}

export async function quoteSwap(args: {
  chainId: number;
  fromToken: Address;
  toToken: Address;
  amountIn: bigint;
  slippageBps?: number;
  userAddress: Address;
}): Promise<SwapQuote> {
  const cli = [
    "--chain", String(args.chainId),
    "--from-token", args.fromToken,
    "--to-token", args.toToken,
    "--amount", args.amountIn.toString(),
    "--slippage", String(args.slippageBps ?? 50),
    "--user", args.userAddress,
  ];
  const resp = await runOkx<{
    router?: Address;
    to?: Address;
    callData?: Hex;
    data?: Hex;
    minimumReceived?: string;
    expectedOut?: string;
    toAmount?: string;
  }>("swap", "quote", cli, { reason: `swap ${args.fromToken}→${args.toToken}` });
  const d = mustOk(resp, "quoteSwap");
  const router = (d.router ?? d.to) as Address | undefined;
  const callData = (d.callData ?? d.data) as Hex | undefined;
  if (!router || !callData) throw new Error("quoteSwap: router or callData missing");
  return {
    fromToken: args.fromToken,
    toToken: args.toToken,
    amountIn: args.amountIn,
    expectedAmountOut: BigInt(d.expectedOut ?? d.toAmount ?? "0"),
    minimumAmountOut: BigInt(d.minimumReceived ?? d.expectedOut ?? d.toAmount ?? "0"),
    router,
    callData,
    slippageBps: args.slippageBps ?? 50,
    raw: d,
  };
}

/** Phase 1 "one test swap in the README" helper — not used in the unwind path. */
export async function executeStandaloneSwap(args: {
  chainId: number;
  fromToken: Address;
  toToken: Address;
  amountIn: bigint;
  slippageBps?: number;
  force?: boolean;
}): Promise<{ txHash: Hex; raw: unknown }> {
  const cli = [
    "--chain", String(args.chainId),
    "--from-token", args.fromToken,
    "--to-token", args.toToken,
    "--amount", args.amountIn.toString(),
    "--slippage", String(args.slippageBps ?? 50),
    ...(args.force ? ["--force"] : []),
  ];
  const resp = await runOkx<{ txHash?: Hex; hash?: Hex }>("swap", "execute", cli, {
    reason: "phase1 test swap",
  });
  const d = mustOk(resp, "executeStandaloneSwap");
  const txHash = (d.txHash ?? d.hash) as Hex | undefined;
  if (!txHash) throw new Error("executeStandaloneSwap: no txHash");
  return { txHash, raw: d };
}
