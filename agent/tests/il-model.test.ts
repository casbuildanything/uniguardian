import { test } from "node:test";
import assert from "node:assert/strict";
import {
  concentrationLeverage,
  decideVerdict,
  fullRangeIl,
  projectedFeeAprBps,
  projectedIlBps,
  reportFor,
  type PositionSnapshot,
  type RiskInputs,
} from "../lib/il-model.js";

const pos: PositionSnapshot = {
  tickLower: -60_000,
  tickUpper:  60_000,
  currentTick: 0,
  liquidity: 10_000_000n,
  feeTierBps: 5,
  notionalUsd: 10_000,
  liquidityShare: 0.01,
};

test("fullRangeIl is zero at r=1", () => {
  assert.equal(fullRangeIl(1), 0);
});

test("fullRangeIl is negative when price moves", () => {
  assert.ok(fullRangeIl(2) < 0);
  assert.ok(fullRangeIl(0.5) < 0);
});

test("concentrationLeverage ≥ 1 for any sane range", () => {
  assert.ok(concentrationLeverage(pos) >= 1);
});

test("projectedIlBps grows with volatility", () => {
  const risk: RiskInputs = { volatility: 0.2, volume24hUsd: 1_000_000, horizonHours: 24 };
  const riskHigh: RiskInputs = { ...risk, volatility: 0.8 };
  assert.ok(projectedIlBps(pos, riskHigh) > projectedIlBps(pos, risk));
});

test("projectedFeeAprBps grows with volume", () => {
  const base: RiskInputs = { volatility: 0.5, volume24hUsd: 1_000_000, horizonHours: 24 };
  const big: RiskInputs = { ...base, volume24hUsd: 10_000_000 };
  assert.ok(projectedFeeAprBps(pos, big) > projectedFeeAprBps(pos, base));
});

test("decideVerdict routes correctly", () => {
  assert.equal(decideVerdict(50, 100, 50, 24).verdict, "HOLD");
  assert.equal(decideVerdict(120, 100, 50, 24).verdict, "WAIT");
  assert.equal(decideVerdict(200, 100, 50, 24).verdict, "UNWIND");
});

test("reportFor returns WAIT/UNWIND for narrow-range + high-vol scenario", () => {
  const narrowPos: PositionSnapshot = {
    ...pos,
    tickLower: -600,       // ±6% range — concentrated
    tickUpper:  600,
    liquidityShare: 0.0001, // small share → tiny fees
  };
  const highVol: RiskInputs = { volatility: 1.2, volume24hUsd: 100_000, horizonHours: 24 };
  const r = reportFor(narrowPos, highVol, 100);
  assert.ok(["WAIT", "UNWIND"].includes(r.verdict), `expected WAIT/UNWIND, got ${r.verdict}`);
  assert.ok(r.ilBps > 0);
  assert.ok(r.reason.includes(`IL=${r.ilBps}bps`));
});
