---
name: uni-guardian-analyze
description: "Use this skill to diagnose the impermanent-loss vs fee-revenue health of a Uniswap V3 position WITHOUT executing any action. Triggers: 'analyze my LP', 'is my position losing money', 'check impermanent loss', 'score my uniswap position', 'how bad is my IL', 'is my LP healthy', 'diagnose LP risk', 'should I unwind my LP'. Returns a verdict (HOLD / WAIT / UNWIND), the numbers behind it (projected IL bps, fee APR bps, volatility), and a human-readable explanation. Read-only — never signs, never submits on-chain. Use uni-guardian-action to actually unwind."
license: MIT
metadata:
  author: uni-guardian
  version: "0.1.0"
---

# Uni-Guardian Analyze — impermanent-loss diagnostic (read-only)

Returns a structured risk report for a Uniswap V3 position. The monitor loop
uses it under the hood, but a judge or user can also call it from Claude to
interrogate the agent's current view.

## Architecture

```
positionTokenId + chainId
            ▼
  read position (NPM.positions(tokenId))
            ▼
  poll x402 session → { volatility, feeApr, volume24h }
            ▼
  risk-engine:
       projected_IL(σ, horizonHours) via σ·√t LP-IL formula
       projected_fees(volume24h, feeTier, liquidityShare, horizonHours)
            ▼
  verdict = HOLD | WAIT | UNWIND
  reason  = human-readable explanation
```

## Prerequisites

1. `LP_POSITION_TOKEN_ID` known (set in `.env` or passed as arg).
2. x402 session available (open via `session/open` or reuse active one).
3. `UNISWAP_V3_NPM_ADDRESS` set and reachable via `LP_CHAIN_ID` RPC.

## Command Index

| # | Command | Purpose |
|---|---|---|
| 1 | `onchainos gateway call --chain <lp> --to <npm> --data positions(tokenId)` | Read V3 position |
| 2 | `GET http://localhost:8402/risk?session=<id>&position=<tokenId>` | Pull IL inputs |
| 3 | (internal) `riskEngine.decide()` | Classify |

## Main Flow

### Step 1 — Fetch on-chain position
```bash
onchainos gateway call \
  --chain $LP_CHAIN_ID \
  --to $UNISWAP_V3_NPM_ADDRESS \
  --data $(cast calldata "positions(uint256)" $LP_POSITION_TOKEN_ID)
```

### Step 2 — Pull the risk feed
```bash
curl "http://localhost:8402/risk?session=$X402_SESSION&position=$LP_POSITION_TOKEN_ID"
# → { ilBps, feeAprBps, volatility, horizonHours, sourceTxHash }
```

### Step 3 — Compute verdict

Closed-form approximation (implemented in `agent/lib/il-model.ts`):

```
  impermanentLoss(priceRatio r) ≈ 2·sqrt(r) / (1 + r) - 1      # for full-range
  for concentrated V3:
    effectiveLeverage = (priceRatio - 1) / (sqrt(priceUpper/priceLower) - 1)
    projected_IL_bps ≈ IL_fullrange(r) * leverage * 1e4

  projected_fee_apr_bps = (volume24h * feeTier * liquidityShare * 365) / notionalUSD * 1e4

  verdict:
    if projected_IL_bps > projected_fee_apr_bps + IL_THRESHOLD_BPS  → UNWIND
    elif projected_IL_bps > projected_fee_apr_bps                    → WAIT
    else                                                              → HOLD
```

### Step 4 — Output

```json
{
  "verdict": "UNWIND",
  "ilBps": 320,
  "feeAprBps": 110,
  "thresholdBps": 100,
  "horizonHours": 24,
  "volatility": 0.042,
  "reason": "IL=320bps > feeAPR=110bps + threshold=100bps. σ=4.2% vs feeTier=5bps.",
  "positionTokenId": "12345",
  "evaluatedAt": 1712998800
}
```

## Critical Rules

| Rule | Detail |
|------|--------|
| **Read-only** — must never call `wallet sign-*` / `wallet contract-call`; if this skill ever signs, it is a bug |
| **Source freshness** — always include the x402 session's `sourceTxHash` in the output so the judge can verify the payment trail |
| **Deterministic in DEMO_MODE** — when `DEMO_MODE=true`, use `/debug/set-risk` injections and reflect them in `reason` |

## Error Reference

| Situation | Cause | Fix |
|-----------|-------|-----|
| positions(tokenId) reverts | tokenId doesn't exist on this chain | Verify `LP_CHAIN_ID` matches the NFT's chain |
| 402 from /risk | Session missing / expired | Open a new session first |
| NaN ilBps | Position range is degenerate (tickLower == tickUpper) | Skip — not a real LP |
