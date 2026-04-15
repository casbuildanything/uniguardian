---
name: uni-guardian-fund
description: "Use this skill to open (or top-up) a Uniswap V3 LP position that Uni-Guardian will monitor. Triggers: 'fund my guardian', 'open an LP position for protection', 'mint my uniswap position', 'set up the guardian position', 'start an LP I can protect', 'bridge usdc to arbitrum and open LP'. Cross-chain routes: OKX Bridge from the user's source chain (Ethereum / X Layer / Solana) → LP chain (default Arbitrum) → OKX DEX Swap into the pair's two tokens → Uniswap V3 NPM mint. Writes the resulting tokenId to .agent-state.json and emits FUND_INIT to UniGuardianLog. Do NOT use for an unwind — that is uni-guardian-action. Do NOT use for routine rebalance — Uni-Guardian never rebalances; it exits."
license: MIT
metadata:
  author: uni-guardian
  version: "0.1.0"
---

# Uni-Guardian Fund — cross-chain LP bootstrap

Opens the initial Uniswap V3 concentrated-liquidity position that the monitor
will guard. Only needs to run once per position.

## Architecture

```
user funds on source chain (Ethereum / X Layer / Solana)
            ▼
  OKX Bridge → USDC on LP chain (Arbitrum default)
            ▼
  OKX DEX Swap 50% USDC → pair's non-stable leg (e.g. ETH)
            ▼
  approve(NPM, amount0) + approve(NPM, amount1)
            ▼
  NPM.mint({ tickLower, tickUpper, amount0, amount1, ... }) → tokenId
            ▼
  save { tokenId, ranges, amounts } → .agent-state.json
            ▼
  logDecision(FUND_INIT) on X Layer (phase reused as RISK_DETECTED with kind-hint)
```

## Prerequisites

1. Agentic Wallet logged in with balance on the source chain.
2. `.env` has `LP_CHAIN_ID`, `UNISWAP_V3_NPM_ADDRESS`, pool address, fee tier.
3. Target pool has ≥ $1M TVL (otherwise slippage on fund-in is unreasonable).
4. (Optional) `BRIDGE_ROUTE` env preset — otherwise this skill computes it.

## Command Index

| # | Command | Purpose |
|---|---|---|
| 1 | `onchainos bridge quote` | Quote cross-chain USDC route |
| 2 | `onchainos bridge execute` | Execute the bridge (TEE-signed) |
| 3 | `onchainos swap execute` | Swap 50% USDC → non-stable |
| 4 | `onchainos gateway call NPM.multicall(...)` | Mint the V3 position |
| 5 | `onchainos wallet contract-call --chain 196 ... logDecision` | FUND_INIT audit entry |

## Main Flow

### Step 1 — Bridge to LP chain (skip if already on-chain)
```bash
onchainos bridge quote \
  --from-chain $SRC_CHAIN \
  --to-chain   $LP_CHAIN_ID \
  --from-token USDC --amount $USDC_AMOUNT

onchainos bridge execute --quote <id> --force
```

### Step 2 — Swap half to the non-stable leg
```bash
onchainos swap execute \
  --chain $LP_CHAIN_ID \
  --from-token $USDC_ADDRESS \
  --to-token   $PAIR_TOKEN \
  --amount     $(echo "$USDC_AMOUNT / 2" | bc) \
  --force
```

### Step 3 — Mint the V3 position
```bash
onchainos gateway call \
  --chain $LP_CHAIN_ID \
  --to    $UNISWAP_V3_NPM_ADDRESS \
  --data  $(cast calldata "mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256))" \
           "($token0,$token1,$feeTier,$tickLower,$tickUpper,$amount0Desired,$amount1Desired,$amount0Min,$amount1Min,$AGENT_EVM_ADDRESS,$deadline)")
```

### Step 4 — Seed allowances for the unwind delegate
```bash
# So future 7702 batches don't need to embed approve() calls.
for token in $token0 $token1; do
  onchainos wallet contract-call \
    --chain $LP_CHAIN_ID \
    --to $token \
    --data $(cast calldata "approve(address,uint256)" $UNWIND_DELEGATE_ADDRESS "uint256(max)")
done
```

### Step 5 — Record state + log
```bash
# write to .agent-state.json
# → { positionTokenId, tickLower, tickUpper, token0, token1, feeTier, createdAt }

# emit FUND_INIT (we reuse RISK_DETECTED phase with a "FUND_INIT" reason prefix)
onchainos wallet contract-call \
  --chain 196 \
  --to $UNI_GUARDIAN_LOG_ADDRESS \
  --data $(cast calldata "logDecision(...)" $AGENT_EVM_ADDRESS 0 $tokenId 0 0 $amountUsd $txHash "FUND_INIT: opened ETH/USDC 0.05% pool, ticks [${tL},${tU}]") \
  --force
```

## Critical Rules

| Rule | Detail |
|------|--------|
| **One position per .agent-state.json** — multi-position is out of scope for v0.1 |
| **Allowance at funding time** — avoids embedding approve() into every unwind batch |
| **Demo amounts** — default $USDC_AMOUNT = 20 USDC for demo safety |
| **Bridge-first if needed** — don't assume the user has USDC on LP chain; always quote bridge route first |

## Error Reference

| Situation | Cause | Fix |
|-----------|-------|-----|
| Bridge quote fails | Route unavailable between chains | Try alternative (X Layer intermediate hop) |
| Mint reverts "liquidity too low" | Amounts below pool min | Increase `USDC_AMOUNT` or choose tighter ticks |
| Approve reverts | Token doesn't support infinite approval | Set a finite max for this lifetime |
| `logDecision` reverts NotAuthorized | Agent wallet not yet authorized by the owner | User calls `authorizeAgent(agent)` on the log once from their EOA |
