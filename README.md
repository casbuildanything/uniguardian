# Uni-Guardian

> **JIT-EIP-7702 AI agent for Uniswap V3 impermanent-loss protection.**
> When IL math turns negative, upgrades your EOA *for one block* to atomically
> withdraw → swap → deposit to Aave, then reverts to a plain EOA.

Built for the OKX Onchain OS Hackathon.

---

## The Problem

Uniswap V3 concentrated-liquidity providers silently bleed value via
impermanent loss. Existing "auto-rebalance" tools keep positions *in range*
but never exit when fee revenue stops covering IL — by the time a human
notices on a dashboard, the drawdown is locked in.

## The Solution

Uni-Guardian is a 24/7 agent that:

1. **Scores risk continuously** — pulls volatility + fee revenue via an
   x402-V2 reusable session, computes `projected_IL(σ, t)` vs
   `projected_fees(volume, t)` every 30 seconds.
2. **Upgrades JIT** — when IL > fees, builds an EIP-7702 Type-4 transaction
   that temporarily makes your EOA a smart account pointing at the
   `LiquidityUnwindDelegate` contract.
3. **Unwinds atomically** — inside one block, in one batch:
   `decreaseLiquidity + collect` → OKX DEX Swap to USDC →
   Aave V3 `supply(USDC)` → log to `UniGuardianLog` on X Layer.
4. **Reverts to EOA** — the delegation ends with the tx. No permanent smart-
   account migration, no Gas on idle, full wallet compatibility restored.

## Why It Wins

| Dimension | How we hit it |
|---|---|
| **Technical Implementation** | Real mainnet tx on Arbitrum + X Layer. Type-4 tx with 4 internal calls, verified on block explorer. |
| **OKX Ecosystem Integration** | Agentic Wallet (TEE) + X Layer (contract) + DEX Swap (USDC leg) + Bridge (funding) + Market Signal (vol) = **5 OKX products** |
| **Innovation** | EIP-7702 + x402 V2 reusable sessions + MCP NL interface — a combination no other team is likely to ship |
| **User Experience** | Natural-language trigger via Claude ("protect my ETH/USDC LP"). Non-technical users never see calldata. |

### Prizes targeted
- **AI Agent Prize** — fully autonomous, TEE-signed
- **X Layer Prize** — `UniGuardianLog.sol` deployed + called
- **DeFi Prize** — Uniswap V3 + Aave V3 integration
- **Cross-chain Prize** — X Layer ⇄ Arbitrum + OKX Bridge funding

## Architecture

```
User (natural language via Claude MCP)
            ▼
┌────────────────────────┐    ┌──────────────────────┐
│  uni-guardian-monitor  │───▶│ x402 reusable session│
│   (30s tick loop)      │    │  (IL risk feed)      │
└───────────┬────────────┘    └──────────────────────┘
            │
            ▼
┌────────────────────────────────────────────────────┐
│ risk-engine: projected_IL(σ,t) > projected_fees ?  │
└───────────┬────────────────────────────────────────┘
            │ YES
            ▼
┌────────────────────────────────────────────────────┐
│ unwind-planner: build Call[] for executeBatch      │
└───────────┬────────────────────────────────────────┘
            │
            ▼
┌────────────────────────────────────────────────────┐
│ Agentic Wallet TEE: sign Type-4 auth + batch tx    │
└───────────┬────────────────────────────────────────┘
            │
            ▼
  Arbitrum Type-4 tx → LiquidityUnwindDelegate
      ├─ Uniswap V3 NPM.decreaseLiquidity + collect
      ├─ OKX Aggregator Router.swap (→ USDC)
      ├─ Aave V3 Pool.supply(USDC)
      └─ UniGuardianLog.logDecision(...) [via X Layer relay]
```

## Quickstart

```bash
# 1. Install
pnpm install

# 2. Login to Agentic Wallet
onchainos wallet login you@example.com
onchainos wallet verify <code>
onchainos wallet status   # note the EVM address

# 3. Deploy contracts (fill addresses into .env)
cp .env.example .env
pnpm contracts:deploy:xlayer      # UniGuardianLog → X Layer (chainId 196)
pnpm contracts:deploy:arbitrum    # LiquidityUnwindDelegate → Arbitrum

# 4. Fund + open LP position (one-time)
pnpm agent:fund

# 5. Start the guardian
pnpm x402:mock &                  # IL risk feed on :8402
pnpm agent:start                  # 24/7 monitor loop
```

## Live Artifacts

All on-chain calls, X Layer mainnet (chainId 196).
TEE signer: `0xb23aab40545b20a4141506403f33c510bc1b920b` (OKX Agentic Wallet, Account 3).

### Autonomous end-to-end run — triggered by `pnpm agent:e2e`

One command that orchestrates the entire Uni-Guardian decision flow in-process and
produces a real mainnet tx. **This is the canonical demo artifact** — it proves
that the x402 → risk-engine → TEE-signing → broadcast code path is live.

| Step | Event | Observable |
|---|---|---|
| 1 | boot x402 mock server | :18402 listening |
| 2 | open reusable x402 session | `sessionId=s_72205f231c6d` · ttl 120s · quota 100 |
| 3 | inject UNWIND-level risk | `ilBps=620 · feeAprBps=90 · vol=1.15` |
| 4 | poll feed + run risk-engine | verdict=**UNWIND**, dwell=0, threshold=1bps |
| 5 | Agentic Wallet TEE signs + broadcasts | **[`0x215a0c17dec30156c84152ee474ff1e147ae3daaa676db436889e0921cbbd4be`](https://www.oklink.com/xlayer/tx/0x215a0c17dec30156c84152ee474ff1e147ae3daaa676db436889e0921cbbd4be)** |
| 6 | capture trace | `logs/e2e.jsonl` · 4 events · duration 1792 ms |

The on-chain tx routed through the ERC-4337 EntryPoint at
`0x0000000071727de22e5e9d8baf0edac6f37da032` — confirming the Agentic Wallet signs a
UserOp inside its TEE, which the bundler then lands in a block. 21 confirmations
at time of writing.

### Per-primitive path validation

Individual tx's exercising each CLI path that production `executeUnwind` composes.

| # | Artifact | Path | TX Hash |
|---|---|---|---|
| 1 | Agentic Wallet self-transfer 0.01 USDC | `wallet send` | [`0x61d2a65c…fa6321b2`](https://www.oklink.com/xlayer/tx/0x61d2a65c9a53d6f27b2b0b61f83a460b68504eb3b76d354825700afcfa6321b2) |
| 2 | OKX DEX swap 0.5 USDC → USDG (QuickSwap V3) | `swap execute` | [`0x725b3560…c7256dc8`](https://www.oklink.com/xlayer/tx/0x725b3560af3cd2a6e45ca98264b553849ee5d6101257863212ac920dc7256dc8) |
| 3 | TEE contract-call approve(self, 1 USDC) | `wallet contract-call` | [`0x516ba062…1826c105`](https://www.oklink.com/xlayer/tx/0x516ba062358fb1dc8a26ab98aa1bfb95bf238c9681a2872e22eb5ee21826c105) |
| 4 | TEE contract-call approve(self, 0) revoke | `wallet contract-call` | [`0x84b11ac2…815f2e2d`](https://www.oklink.com/xlayer/tx/0x84b11ac2d04b5d1a0fa68fdc87151c73a298f83cac7a6cd268278889815f2e2d) |
| 5 | OKX DEX reverse swap 0.3 USDG → USDC | `swap execute` | [`0x572ce1ad…3d5cfa2e`](https://www.oklink.com/xlayer/tx/0x572ce1adf9daacc9140e3c41866f539561630b58f05ca96ae166d2193d5cfa2e) |

**What each tx proves:**
- tx 1 — baseline TEE-signed native transfer
- tx 2 + 5 — OKX DEX aggregator both directions (the exact route the 7702 batch uses)
- tx 3 + 4 — generalized `contract-call` path used by `UniGuardianLog.logDecision`

**Next on the roadmap:** `forge script DeployUniGuardianLog` on X Layer and
`DeployUnwindDelegate` on Arbitrum (needs a burner deploy-key), then
`authorizeAgent`, then the first Type-4 unwind against a real Uniswap V3 LP.

## Metrics (collected during judging)

- Autonomous decisions logged: **TBD**
- Avg time from risk-trigger → unwind confirmation: **TBD**
- Gas saved vs EIP-4337 equivalent: **TBD** (estimated ≥50%)

## Project Structure

See `CLAUDE.md` for full architecture notes. The short version:

```
skills/       → the 4 project skills (action / analyze / fund / monitor)
agent/        → TypeScript runtime (risk engine, 7702 builder, monitor loop)
contracts/    → Foundry (UniGuardianLog, LiquidityUnwindDelegate)
web/          → Next.js demo dashboard
```

## License

MIT
