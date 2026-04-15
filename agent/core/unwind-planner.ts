/**
 * Assemble the Call[] array that LiquidityUnwindDelegate.executeBatch will run.
 *
 * Four calls in order:
 *   a) NPM.decreaseLiquidity(params)   — burn V3 liquidity
 *   b) NPM.collect(params)             — sweep owed tokens to the delegate
 *   c) OKXRouter.<swapSelector>(data)  — swap non-USDC leg into USDC
 *   d) AaveV3Pool.supply(USDC, amt, eoa, 0) — earn yield
 *
 * Sizing is left as placeholders (`amountOutMin: 0n` etc.) — the executor
 * fills them from live quotes at submit-time. The planner's job is to produce
 * a structurally correct batch.
 */
import { encodeFunctionData, type Address, type Hex } from "viem";

const NPM_ABI = [
  {
    name: "decreaseLiquidity",
    type: "function",
    stateMutability: "payable",
    inputs: [{
      type: "tuple",
      components: [
        { name: "tokenId", type: "uint256" },
        { name: "liquidity", type: "uint128" },
        { name: "amount0Min", type: "uint256" },
        { name: "amount1Min", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    }],
    outputs: [
      { name: "amount0", type: "uint256" },
      { name: "amount1", type: "uint256" },
    ],
  },
  {
    name: "collect",
    type: "function",
    stateMutability: "payable",
    inputs: [{
      type: "tuple",
      components: [
        { name: "tokenId", type: "uint256" },
        { name: "recipient", type: "address" },
        { name: "amount0Max", type: "uint128" },
        { name: "amount1Max", type: "uint128" },
      ],
    }],
    outputs: [
      { name: "amount0", type: "uint256" },
      { name: "amount1", type: "uint256" },
    ],
  },
] as const;

const AAVE_POOL_ABI = [
  {
    name: "supply",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "asset", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "onBehalfOf", type: "address" },
      { name: "referralCode", type: "uint16" },
    ],
    outputs: [],
  },
] as const;

const MAX_U128 = (1n << 128n) - 1n;

export interface PlannerInputs {
  tokenId: bigint;
  liquidity: bigint;
  amount0Min: bigint;
  amount1Min: bigint;
  deadline: bigint;

  delegate: Address;        // recipient of the collect() sweep
  nonStableToken: Address;  // e.g. WETH
  usdcToken: Address;
  aavePool: Address;
  okxRouter: Address;
  /** Raw, already-quoted calldata from onchainos swap quote (token → USDC). */
  okxSwapCalldata: Hex;
  /** Expected USDC amount out from the swap (for Aave supply sizing). */
  expectedUsdcOut: bigint;
  /** Final beneficiary of the aUSDC position. Typically the user's EOA. */
  beneficiary: Address;
}

export interface BatchCall {
  to: Address;
  value: bigint;
  data: Hex;
}

export function buildUnwindBatch(inp: PlannerInputs, npm: Address): BatchCall[] {
  const decreaseData = encodeFunctionData({
    abi: NPM_ABI,
    functionName: "decreaseLiquidity",
    args: [{
      tokenId: inp.tokenId,
      liquidity: inp.liquidity,
      amount0Min: inp.amount0Min,
      amount1Min: inp.amount1Min,
      deadline: inp.deadline,
    }],
  });

  const collectData = encodeFunctionData({
    abi: NPM_ABI,
    functionName: "collect",
    args: [{
      tokenId: inp.tokenId,
      recipient: inp.delegate,
      amount0Max: MAX_U128,
      amount1Max: MAX_U128,
    }],
  });

  const supplyData = encodeFunctionData({
    abi: AAVE_POOL_ABI,
    functionName: "supply",
    args: [inp.usdcToken, inp.expectedUsdcOut, inp.beneficiary, 0],
  });

  return [
    { to: npm, value: 0n, data: decreaseData },
    { to: npm, value: 0n, data: collectData },
    { to: inp.okxRouter, value: 0n, data: inp.okxSwapCalldata },
    { to: inp.aavePool, value: 0n, data: supplyData },
  ];
}
