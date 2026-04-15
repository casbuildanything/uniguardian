# CLAUDE.md

Guidance for Claude Code sessions working on **Uni-Guardian** — a just-in-time
EIP-7702 AI agent that detects impermanent-loss risk on Uniswap V3 positions and
atomically unwinds to stablecoin yield. Built for the OKX Onchain OS Hackathon.

## Project Overview

**Uni-Guardian** is an autonomous AI agent that:

1. Continuously scores impermanent-loss risk for a user's Uniswap V3 LP position
   (on Arbitrum / Ethereum mainnet).
2. When projected IL over the next N hours exceeds projected fee revenue, performs
   a **JIT EIP-7702 account upgrade** on the user's EOA.
3. In a single Type-4 transaction, atomically executes
   `withdraw liquidity → swap to USDC → deposit to Aave → audit log`.
4. The EOA reverts to a plain EOA after the tx — no permanent smart-account
   migration, no recurring Gas on idle.
5. Users speak to the agent in natural language via MCP ("protect my LP when IL
   exceeds 2% of my expected fees").

It differs from the sibling `omni_lp` project which keeps positions *in-range* —
Uni-Guardian exits them when the math turns negative.

## OKX Product Stack

| Product | Role in Uni-Guardian |
|---|---|
| **Agentic Wallet (TEE)** | Signs 7702 authorization tuple + batch tx |
| **X Layer (chainId 196)** | Hosts `UniGuardianLog` audit ledger (zero gas) |
| **OKX DEX Swap** | Non-stable → USDC leg inside the 7702 batch |
| **OKX Bridge** | Pre-fund the LP position cross-chain |
| **Market Signal / Price Info** | Volatility inputs for the IL model |
| **x402 V2** | Reusable-session micropayments for the IL risk feed |

The 4 **project skills** (the product surface) live in `.agents/project-skills/`:

- `uni-guardian-fund` — cross-chain USDC → LP position initialization
- `uni-guardian-analyze` — IL vs fee-revenue diagnostic (read-only)
- `uni-guardian-action` — execute the 7702 unwind batch
- `uni-guardian-monitor` — 24/7 watcher with threshold + cooldown

## Commands

```bash
pnpm install
pnpm agent:fund                 # one-time: open the V3 position via OKX Bridge + mint
pnpm agent:start                # start the 24/7 monitor loop
pnpm agent:unwind-now           # force one unwind cycle (for demo)
pnpm x402:mock                  # start the x402 mock session server on :8402

pnpm contracts:test             # forge test -vvv
pnpm contracts:deploy:xlayer    # deploy UniGuardianLog to X Layer
pnpm contracts:deploy:arbitrum  # deploy LiquidityUnwindDelegate to Arbitrum

pnpm dev                        # Next.js demo dashboard at :3000
pnpm typecheck                  # tsc --noEmit
```

## Architecture

```
Arbitrum (LP lives here)                  X Layer (audit + zero-gas)
────────────────────────                  ─────────────────────────
 Uniswap V3 NonfungiblePositionManager      UniGuardianLog
         ▲                                      ▲
         │ decreaseLiquidity + collect          │ logDecision (phase)
         │                                      │
 LiquidityUnwindDelegate (7702 target) ────────-┘
         │ executeBatch([ NPM, OKX Router, Aave Pool, Log ])
         │
 Aave V3 Pool ← supply(USDC)
 OKX Aggregator Router ← swap non-stable → USDC

                  │
                  │ Type-4 tx signed via Agentic Wallet TEE
                  │
          agent/  (TypeScript runtime)
          ────────────────────────────
          automation/monitor.ts  ─── 30s tick
                    │
                    ├─ clients/x402-session.ts ← IL risk feed (reusable session)
                    ├─ core/risk-engine.ts     ← IL vs fees math
                    └─ core/unwind-planner.ts  ← builds the batch calldata
                                                     │
                                          lib/eip7702.ts → Agentic Wallet sign
                                                     │
                                          lib/okx-cli.ts → submit
```

## Data Flow

```
User NL command ("start guardian on my ETH/USDC LP")
    → uni-guardian-monitor skill → boot loop
            │
            ├─ every 30s:
            │     x402.getRisk(positionId) → { il, volatility, feeApr }
            │     riskEngine.decide({ il, feeApr, horizon })
            │         → "HOLD" (il < feeApr) → heartbeat only
            │         → "UNWIND" (il ≥ feeApr) → fire action
            │
            └─ action:
                  unwindPlanner.build() → Call[] for executeBatch
                  eip7702.buildAuth()   → Type-4 authorization tuple
                  agenticWallet.sign()  → TEE signs both
                  submit Type-4 tx on Arbitrum
                  UniGuardianLog.logDecision(...) on X Layer
```

## Key Files (read these first when onboarding)

- `agent/index.ts` — entry point (mode = fund / unwind-once / monitor)
- `agent/lib/okx-cli.ts` — the ONE place every `onchainos` invocation goes through
- `agent/lib/eip7702.ts` — Type-4 authorization tuple builder + TEE signer glue
- `agent/core/risk-engine.ts` — IL vs fees threshold logic
- `agent/core/unwind-planner.ts` — assembles the 4-call batch for 7702 delegate
- `contracts/src/UniGuardianLog.sol` — X Layer audit ledger
- `contracts/src/LiquidityUnwindDelegate.sol` — 7702 target + Multicall fallback
- `agent/x402-mock/server.ts` — reusable-session IL risk feed server

## Conventions

- **File naming**: kebab-case (`risk-engine.ts`, `unwind-planner.ts`)
- **TypeScript strict**, no `any`. Parse external data with `zod`.
- **No private keys in the runtime process.** All signing goes through
  `onchainos wallet sign-typed-data` / `contract-call` (TEE). The only exception
  is `DEPLOYER_PRIVATE_KEY` used for `forge script`, run once at deploy time.
- **Allowlist-first**. `LiquidityUnwindDelegate.executeBatch` hardcodes the set
  of permitted target contracts (Uniswap NPM, Aave Pool, OKX Router, Log). This
  is the on-chain half of the "intent firewall" — the off-chain half is the TEE.
- **--force** — only after explicit silent-mode consent documented in README.
- **EIP-7702 fallback** — if the chain / wallet doesn't support Type-4, call
  `executeBatch` directly as a Multicall. Detect at boot; log which path is used.
- **X Layer numeric chain**: `--chain 196` for `wallet contract-call` / `gateway`;
  `--chain xlayer` for the DeFi/market family. **Arbitrum**: `--chain 42161`.

## Env

Copy `.env.example` to `.env`. Critical vars to fill in after bootstrap:

- `UNI_GUARDIAN_LOG_ADDRESS` — from `forge script` on X Layer
- `UNWIND_DELEGATE_ADDRESS` — from `forge script` on Arbitrum
- `LP_POSITION_TOKEN_ID` — the V3 NFT tokenId you want monitored
- `IL_THRESHOLD_BPS` — basis points above fee APR at which to trigger (default 100)
- `SILENT_MODE` — flip to `true` only after the user authorizes unattended signing
- `DEMO_MODE` — true for hackathon demo (lowers threshold so the monitor fires quickly)

## Demo Mode

When `DEMO_MODE=true`:
- `IL_THRESHOLD_BPS` effective value → 1 bp (any drift fires)
- `/debug/set-risk` exposed on x402-mock for deterministic IL injection
- Audit log `reason` strings tagged `[DEMO]`
- Skills emit verbose stderr so judges can follow along

This is the only reliable way to demo a live unwind inside a 5-minute pitch.

## Known Limits (v0.1)

- IL model is a closed-form σ·√t approximation — no regime-switching or
  historical backfit. Acceptable for demo correctness; the differentiator is
  the infrastructure (7702 + TEE + x402), not the model.
- x402 server is self-hosted (mock facilitator). The protocol-level session
  semantics are real; the upstream data values are generated. Replacing with a
  real x402 provider is a drop-in change documented in `x402-mock/server.ts`.
- Single LP position per run. Multi-position orchestration is post-hackathon.
