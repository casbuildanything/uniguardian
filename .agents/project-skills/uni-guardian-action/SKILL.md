---
name: uni-guardian-action
description: "Use this skill to execute a SINGLE atomic impermanent-loss unwind on a Uniswap V3 LP position via EIP-7702 JIT account upgrade. Triggers: 'unwind my LP now', 'exit my uniswap position', 'emergency unwind', 'convert my LP to stablecoin', 'protect me now', 'force an unwind', 'execute the guardian action', 'withdraw and deposit to aave'. Produces one Type-4 transaction that atomically: (a) decreaseLiquidity + collect on Uniswap V3, (b) OKX DEX swap non-stable → USDC, (c) Aave V3 supply(USDC), (d) audit log on X Layer. If EIP-7702 is unsupported, falls back to a Multicall call on the same LiquidityUnwindDelegate contract. Always requires a pre-existing position — use uni-guardian-fund first. Always writes one UniGuardianLog entry per phase."
license: MIT
metadata:
  author: uni-guardian
  version: "0.1.0"
---

# Uni-Guardian Action — atomic 7702 unwind

The core differentiator. Upgrades the user's EOA *for one transaction* to a
smart-contract account pointing at `LiquidityUnwindDelegate`, runs the
batch, and returns to a plain EOA when the tx confirms.

## Architecture

```
         position state (from analyze)
                    ▼
      unwindPlanner.build()
                    ▼
  Call[] = [
    NPM.decreaseLiquidity(params),
    NPM.collect(params),
    OKXRouter.swap(nonStable → USDC),
    AaveV3Pool.supply(USDC, amount, onBehalfOf, 0)
  ]
                    ▼
  eip7702.buildAuthTuple({chainId, delegate, nonce})
                    ▼
  Agentic Wallet TEE signs:
      (a) the authorization tuple (yParity, r, s)
      (b) the outer Type-4 tx envelope
                    ▼
  submit via onchainos gateway send-tx (type=4)
                    ▼
  on success:
      logDecision(WITHDRAWN) → X Layer
      logDecision(SWAPPED)   → X Layer
      logDecision(DEPOSITED) → X Layer
```

**7702 fallback.** If `gateway send-tx` rejects Type-4 or the wallet returns
"unsupported tx type", switch to Multicall mode: call
`LiquidityUnwindDelegate.executeBatch` directly from the EOA (funds must be
pre-approved to the delegate). The `FALLBACK` phase is logged so judges can
see which path was taken.

## Prerequisites

1. `LP_POSITION_TOKEN_ID` + `UNWIND_DELEGATE_ADDRESS` + `UNI_GUARDIAN_LOG_ADDRESS` in `.env`.
2. ERC-20 approvals: the delegate must have allowance on the LP's two tokens
   (seeded once by `uni-guardian-fund`, or auto-set on first unwind if empty).
3. `onchainos wallet status` → logged in and the session has access to the LP chain.
4. One pre-flight `security tx-scan` pass on the assembled raw Type-4 tx.

## Command Index

| # | Command | Purpose |
|---|---|---|
| 1 | `onchainos gateway call ... NPM.positions(tokenId)` | Read current liquidity |
| 2 | `onchainos swap quote` | Quote non-stable → USDC route |
| 3 | `onchainos security tx-scan` | Pre-flight intent firewall (off-chain half) |
| 4 | `onchainos wallet sign-typed-data --type eip7702-auth` | Sign authorization tuple (TEE) |
| 5 | `onchainos wallet sign-tx --type 4` | Sign the outer Type-4 envelope (TEE) |
| 6 | `onchainos gateway send-tx` | Broadcast the Type-4 tx |
| 7 | `onchainos wallet contract-call --chain 196 ... logDecision` | Write phase entries to X Layer |

## Main Flow

### Step 1 — Assemble the batch

See `agent/core/unwind-planner.ts`. The four calldata blobs are:

```ts
// a) decreaseLiquidity
NPM.decreaseLiquidity({
  tokenId, liquidity: position.liquidity, amount0Min, amount1Min, deadline
});

// b) collect (sweep tokens to delegate)
NPM.collect({ tokenId, recipient: delegate, amount0Max: MAX, amount1Max: MAX });

// c) swap the non-USDC leg via OKX Aggregator Router
okxRouter.swap(quotedCalldata);

// d) supply to Aave V3
AaveV3Pool.supply(USDC, usdcBalance, eoa, 0);
```

### Step 2 — Build the 7702 authorization tuple

Per EIP-7702 (Pectra), signed structure:
```
keccak256(0x05 || rlp([chainId, delegate, nonce]))
```

```bash
onchainos wallet sign-typed-data \
  --type eip7702-auth \
  --chain $LP_CHAIN_ID \
  --delegate $UNWIND_DELEGATE_ADDRESS \
  --nonce $(onchainos gateway nonce --chain $LP_CHAIN_ID --address $AGENT_EVM_ADDRESS)
```

### Step 3 — Build + sign the Type-4 tx envelope

```bash
onchainos wallet sign-tx \
  --chain $LP_CHAIN_ID \
  --type 4 \
  --authorizations <authTuple> \
  --to $AGENT_EVM_ADDRESS \
  --data $(cast calldata "executeBatch((address,uint256,bytes)[])" $CALLS)
```

### Step 4 — Security scan
```bash
onchainos security tx-scan --raw-tx <signed> --chain $LP_CHAIN_ID
# must return { ok: true, risk: "low" }.  any other result → abort + log ABORTED
```

### Step 5 — Submit
```bash
onchainos gateway send-tx --chain $LP_CHAIN_ID --raw-tx <signed>
# → { txHash }
```

### Step 6 — Log every phase to X Layer
```bash
for phase in WITHDRAWN SWAPPED DEPOSITED; do
  onchainos wallet contract-call \
    --chain 196 \
    --to $UNI_GUARDIAN_LOG_ADDRESS \
    --data $(cast calldata "logDecision(address,uint8,uint256,uint256,uint256,uint256,bytes32,string)" \
      $OWNER $phase $LP_POSITION_TOKEN_ID $IL_BPS $FEE_APR_BPS $AMOUNT_USD $TXREF "<reason>") \
    --force
done
```

## Critical Rules

| Rule | Detail |
|------|--------|
| **Always pre-scan** — every Type-4 tx goes through `security tx-scan` before broadcast. A scan failure is treated as a hard abort. |
| **Allowlist enforced on-chain** — the delegate reverts on any target outside {NPM, Aave Pool, OKX Router, Log}. The skill doesn't *need* to double-check, but should refuse obviously wrong inputs early |
| **One tx = one cycle** — never split the unwind across multiple transactions. If the Type-4 fails, fall back to the Multicall path, not a partial unwind |
| **No private keys** — all signatures via Agentic Wallet TEE |
| **Slippage clamp** — quote slippage ≤ 50 bps in DEMO_MODE, ≤ 100 bps otherwise. Higher → abort, log ABORTED |

## Error Reference

| Situation | Cause | Fix |
|-----------|-------|-----|
| `send-tx` rejects Type-4 | Chain/wallet not EIP-7702-ready | Run `LiquidityUnwindDelegate.executeBatch` directly; log `FALLBACK` |
| `TargetNotAllowed` revert | Router or pool address upgraded | Redeploy delegate with updated allowlist |
| Aave supply reverts | USDC balance 0 after swap (route failed) | Log `ABORTED`, retry next tick |
| Quote slippage > cap | Low liquidity on the swap leg | Log `ABORTED`, notify monitor to raise cooldown |
| `security tx-scan` risk ≠ low | Policy rejected (suspicious recipient?) | Log `ABORTED`, do not broadcast |
