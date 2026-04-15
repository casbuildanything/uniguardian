import { test } from "node:test";
import assert from "node:assert/strict";
import { buildUnwindBatch } from "../core/unwind-planner.js";

const npm = "0xC36442b4a4522E871399CD717aBDD847Ab11FE88" as `0x${string}`;
const delegate = "0x1111111111111111111111111111111111111111" as `0x${string}`;
const usdc = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" as `0x${string}`;
const weth = "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1" as `0x${string}`;
const aave = "0x794a61358D6845594F94dc1DB02A252b5b4814aD" as `0x${string}`;
const okx = "0x2222222222222222222222222222222222222222" as `0x${string}`;
const eoa = "0x3333333333333333333333333333333333333333" as `0x${string}`;

test("buildUnwindBatch returns 4 calls in the expected order", () => {
  const calls = buildUnwindBatch(
    {
      tokenId: 12345n,
      liquidity: 10_000n,
      amount0Min: 0n,
      amount1Min: 0n,
      deadline: 9999999999n,
      delegate,
      nonStableToken: weth,
      usdcToken: usdc,
      aavePool: aave,
      okxRouter: okx,
      okxSwapCalldata: "0xdeadbeef",
      expectedUsdcOut: 50_000_000n,
      beneficiary: eoa,
    },
    npm,
  );

  assert.equal(calls.length, 4);
  assert.equal(calls[0].to, npm, "1st call goes to NPM (decrease)");
  assert.equal(calls[1].to, npm, "2nd call goes to NPM (collect)");
  assert.equal(calls[2].to, okx, "3rd call goes to OKX Router");
  assert.equal(calls[3].to, aave, "4th call goes to Aave Pool");
  for (const c of calls) {
    assert.equal(c.value, 0n);
    assert.ok(c.data.startsWith("0x"));
  }
});

test("buildUnwindBatch passes through swap calldata verbatim", () => {
  const swap = "0x12340000" as const;
  const calls = buildUnwindBatch(
    {
      tokenId: 1n, liquidity: 1n, amount0Min: 0n, amount1Min: 0n, deadline: 1n,
      delegate, nonStableToken: weth, usdcToken: usdc, aavePool: aave, okxRouter: okx,
      okxSwapCalldata: swap, expectedUsdcOut: 1n, beneficiary: eoa,
    },
    npm,
  );
  assert.equal(calls[2].data, swap);
});
