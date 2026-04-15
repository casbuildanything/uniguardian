/**
 * Impermanent-loss vs fee-revenue math for Uniswap V3 concentrated positions.
 *
 * The model is deliberately deterministic and closed-form:
 *   - IL uses the standard `2·sqrt(r)/(1+r) - 1` for full-range LP, scaled by
 *     an effective-leverage factor for a concentrated range.
 *   - Fee revenue uses volume × feeTier × liquidityShare × annualization.
 *
 * Hackathon-level correctness: the goal is a defensible threshold trigger, not
 * a production risk system. The infrastructure (EIP-7702 + TEE + x402) is the
 * differentiator.
 */

export interface PositionSnapshot {
  tickLower: number;
  tickUpper: number;
  currentTick: number;
  liquidity: bigint;       // raw V3 liquidity L
  feeTierBps: number;      // e.g. 5 for 0.05%
  notionalUsd: number;     // approx TVL of the position in USD
  liquidityShare: number;  // position L / pool L at the current tick, in [0,1]
}

export interface RiskInputs {
  /** Annualized volatility of the non-stable leg, e.g. 0.6 = 60% annualized. */
  volatility: number;
  /** 24h notional volume on the pool in USD. */
  volume24hUsd: number;
  /** Horizon in hours for which we evaluate IL and fees. */
  horizonHours: number;
}

export interface RiskReport {
  ilBps: number;
  feeAprBps: number;
  thresholdBps: number;
  verdict: "HOLD" | "WAIT" | "UNWIND";
  reason: string;
  horizonHours: number;
}

/** Tick ↔ sqrt(price). V3 convention: sqrt(price) = 1.0001^(tick/2). */
function tickToSqrtPrice(t: number): number {
  return Math.pow(1.0001, t / 2);
}

/**
 * Standard full-range impermanent loss as a fraction of holding.
 * `r` is the new/old price ratio.
 */
export function fullRangeIl(priceRatio: number): number {
  if (priceRatio <= 0 || !Number.isFinite(priceRatio)) return 0;
  const sr = Math.sqrt(priceRatio);
  return (2 * sr) / (1 + priceRatio) - 1; // negative or zero
}

/**
 * Concentrated-V3 effective leverage factor vs full-range.
 * When the current price is inside [pL, pU], leverage ≈ sqrt(pC)/(sqrt(pU)-sqrt(pL)).
 * Out-of-range positions effectively leverage →∞ in the sense that they realize the
 * full move on one leg; we cap the returned leverage at 50 to avoid nonsense numbers.
 */
export function concentrationLeverage(pos: PositionSnapshot): number {
  const sL = tickToSqrtPrice(pos.tickLower);
  const sU = tickToSqrtPrice(pos.tickUpper);
  const sC = tickToSqrtPrice(pos.currentTick);
  const width = sU - sL;
  if (width <= 0) return 1;
  const lev = sC / width;
  if (!Number.isFinite(lev)) return 50;
  return Math.max(1, Math.min(50, lev));
}

/**
 * Projected |IL| in basis points over the horizon.
 * Price move σ·√(t/1y) is assumed; we evaluate IL at ±1σ.
 */
export function projectedIlBps(pos: PositionSnapshot, risk: RiskInputs): number {
  const tYears = risk.horizonHours / (24 * 365);
  const oneSigma = risk.volatility * Math.sqrt(tYears);
  if (oneSigma <= 0) return 0;
  // symmetric: use the worse of (r = 1+σ) and (r = 1-σ)
  const rUp = 1 + oneSigma;
  const rDn = Math.max(0.01, 1 - oneSigma);
  const ilAbs = Math.max(Math.abs(fullRangeIl(rUp)), Math.abs(fullRangeIl(rDn)));
  const lev = concentrationLeverage(pos);
  const ilBps = ilAbs * lev * 10_000;
  return Math.round(ilBps);
}

/**
 * Projected fee APR in basis points over the horizon.
 * Fees accrue at rate: volume × feeTier × liquidityShare (annualized).
 * We scale to the horizon, then express *as an APR* so it can be compared to IL
 * projected over the same horizon.
 */
export function projectedFeeAprBps(pos: PositionSnapshot, risk: RiskInputs): number {
  if (pos.notionalUsd <= 0) return 0;
  const dailyFeesUsd = risk.volume24hUsd * (pos.feeTierBps / 10_000) * pos.liquidityShare;
  const annualFeesUsd = dailyFeesUsd * 365;
  const aprBps = (annualFeesUsd / pos.notionalUsd) * 10_000;
  return Math.round(aprBps);
}

/**
 * Apply the verdict rule.
 *  - ilBps > feeAprBps + thresholdBps → UNWIND
 *  - ilBps > feeAprBps                → WAIT (dwell-timer should still run)
 *  - otherwise                        → HOLD
 */
export function decideVerdict(
  ilBps: number,
  feeAprBps: number,
  thresholdBps: number,
  horizonHours: number,
): RiskReport {
  let verdict: RiskReport["verdict"];
  let reason: string;
  if (ilBps > feeAprBps + thresholdBps) {
    verdict = "UNWIND";
    reason = `IL=${ilBps}bps > feeAPR=${feeAprBps}bps + threshold=${thresholdBps}bps over ${horizonHours}h`;
  } else if (ilBps > feeAprBps) {
    verdict = "WAIT";
    reason = `IL=${ilBps}bps > feeAPR=${feeAprBps}bps but within threshold=${thresholdBps}bps`;
  } else {
    verdict = "HOLD";
    reason = `IL=${ilBps}bps ≤ feeAPR=${feeAprBps}bps — holding`;
  }
  return { ilBps, feeAprBps, thresholdBps, verdict, reason, horizonHours };
}

/** Convenience: snapshot + risk inputs → full report. */
export function reportFor(
  pos: PositionSnapshot,
  risk: RiskInputs,
  thresholdBps: number,
): RiskReport {
  const ilBps = projectedIlBps(pos, risk);
  const feeAprBps = projectedFeeAprBps(pos, risk);
  return decideVerdict(ilBps, feeAprBps, thresholdBps, risk.horizonHours);
}
