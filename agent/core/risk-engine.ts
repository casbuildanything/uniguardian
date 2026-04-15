/**
 * Decide whether to unwind based on x402-fed risk data.
 *
 * Two modes:
 *   - Position-driven: caller already has a PositionSnapshot (read from NPM),
 *     we recompute IL locally with our own il-model.
 *   - Feed-driven: the x402 feed already returns pre-computed ilBps/feeAprBps.
 *     Trust it and just apply the threshold.
 *
 * We expose both so the hackathon demo can flip between "all on-chain math"
 * and "trust the data provider" in seconds.
 */
import { decideVerdict, reportFor, type PositionSnapshot, type RiskInputs, type RiskReport } from "../lib/il-model.js";
import type { RiskFeedValue } from "../clients/x402-session.js";

export function decideFromFeed(
  feed: RiskFeedValue,
  thresholdBps: number,
): RiskReport {
  return decideVerdict(feed.ilBps, feed.feeAprBps, thresholdBps, feed.horizonHours);
}

export function decideFromPositionAndFeed(
  pos: PositionSnapshot,
  feed: RiskFeedValue,
  thresholdBps: number,
): RiskReport {
  const risk: RiskInputs = {
    volatility: feed.volatility,
    volume24hUsd: feed.volume24hUsd,
    horizonHours: feed.horizonHours,
  };
  return reportFor(pos, risk, thresholdBps);
}
