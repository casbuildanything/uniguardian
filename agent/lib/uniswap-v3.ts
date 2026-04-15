/**
 * Read helpers for the Uniswap V3 NonfungiblePositionManager on the LP chain.
 *
 * All reads go through `onchainos gateway call` — the agent never opens its
 * own RPC connection, which keeps the attack surface small and funnels every
 * request through the skill counter.
 */
import { decodeFunctionResult, encodeFunctionData, type Address, type Hex } from "viem";
import { mustOk, runOkx } from "./okx-cli.js";

const NPM_POSITIONS_ABI = [{
  name: "positions",
  type: "function",
  stateMutability: "view",
  inputs: [{ name: "tokenId", type: "uint256" }],
  outputs: [
    { name: "nonce", type: "uint96" },
    { name: "operator", type: "address" },
    { name: "token0", type: "address" },
    { name: "token1", type: "address" },
    { name: "fee", type: "uint24" },
    { name: "tickLower", type: "int24" },
    { name: "tickUpper", type: "int24" },
    { name: "liquidity", type: "uint128" },
    { name: "feeGrowthInside0LastX128", type: "uint256" },
    { name: "feeGrowthInside1LastX128", type: "uint256" },
    { name: "tokensOwed0", type: "uint128" },
    { name: "tokensOwed1", type: "uint128" },
  ],
}] as const;

export interface V3Position {
  tokenId: bigint;
  token0: Address;
  token1: Address;
  feeTierBps: number;
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
  tokensOwed0: bigint;
  tokensOwed1: bigint;
}

export async function readPosition(
  chainId: number,
  npm: Address,
  tokenId: bigint,
): Promise<V3Position> {
  const data = encodeFunctionData({
    abi: NPM_POSITIONS_ABI,
    functionName: "positions",
    args: [tokenId],
  });
  const resp = await runOkx<{ returnData?: Hex; data?: Hex; result?: Hex }>(
    "gateway",
    "call",
    ["--chain", String(chainId), "--to", npm, "--data", data],
    { reason: `npm.positions(${tokenId})` },
  );
  const out = mustOk(resp, "readPosition");
  const raw = (out.returnData ?? out.data ?? out.result) as Hex | undefined;
  if (!raw) throw new Error("readPosition: CLI returned no hex");
  const decoded = decodeFunctionResult({
    abi: NPM_POSITIONS_ABI,
    functionName: "positions",
    data: raw,
  }) as readonly [
    bigint, Address, Address, Address, number, number, number,
    bigint, bigint, bigint, bigint, bigint,
  ];
  const [, , token0, token1, fee, tickLower, tickUpper, liquidity, , , tokensOwed0, tokensOwed1] = decoded;
  // `fee` is the Uniswap V3 fee tier in *hundredths of a bip* (e.g. 500 = 0.05%).
  // Convert to integer bps used by the IL model (5 for 0.05%).
  const feeTierBps = Math.round(fee / 100);
  return {
    tokenId,
    token0,
    token1,
    feeTierBps,
    tickLower,
    tickUpper,
    liquidity,
    tokensOwed0,
    tokensOwed1,
  };
}

/** Tickmath utility — mirror of il-model's. Exported for callers who need it. */
export function tickToSqrtPrice(tick: number): number {
  return Math.pow(1.0001, tick / 2);
}
