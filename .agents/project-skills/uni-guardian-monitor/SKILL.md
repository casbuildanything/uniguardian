---
name: uni-guardian-monitor
description: "Use this skill to START the 24/7 autonomous impermanent-loss watcher for an existing Uniswap V3 LP position. Triggers: 'start uni-guardian', 'protect my LP', 'watch for impermanent loss', 'begin IL monitoring', 'autopilot my uniswap position', 'run the guardian', 'start the autonomous unwind agent', 'guard my ETH/USDC LP'. Polls the x402 reusable-session IL risk feed every POLL_INTERVAL_MS, compares projected IL against projected fee revenue, and invokes uni-guardian-action when IL exceeds the threshold for MIN_TRIGGER_SECONDS. Long-lived process — intended to run until the user cancels. Do NOT use for a one-shot manual unwind — use uni-guardian-action. Do NOT use to open a new position — use uni-guardian-fund first."
license: MIT
metadata:
  author: uni-guardian
  version: "0.1.0"
---

# Uni-Guardian Monitor — 24/7 IL-risk watcher

This is the skill that makes Uni-Guardian autonomous. It runs forever, polling
an x402-V2 reusable-session data feed for impermanent-loss + volatility +
fee-revenue estimates, applying a threshold + dwell-timer to avoid whipsaws,
and firing `uni-guardian-action` when the math turns against holding.

## Architecture

```
boot
  ↓
wallet status → loggedIn ?
  ↓
load .agent-state.json → has position ?
  ↓
open x402 session → sessionId
  ↓
  ┌──────────────── every POLL_INTERVAL_MS (default 30s) ────────────────┐
  │ GET /risk?session=<id>&position=<tokenId>                            │
  │    → { ilBps, feeAprBps, volatility, horizonHours }                  │
  │        ↓                                                             │
  │ riskEngine.decide(il, feeApr, threshold)                             │
  │    → "HOLD" | "WAIT" | "UNWIND"                                      │
  │        ↓                                                             │
  │ if "UNWIND" and dwelled > MIN_TRIGGER_SECONDS and cooldown expired:  │
  │    invoke uni-guardian-action                                        │
  │        ↓                                                             │
  │ emit SSE heartbeat → dashboard                                       │
  └──────────────────────────────────────────────────────────────────────┘
  ↓
on SIGINT → close x402 session + flush state → exit
```

## Prerequisites

1. Wallet logged in (`onchainos wallet status` → `loggedIn: true`).
2. `.agent-state.json` seeded with a position (run `uni-guardian-fund` first).
3. `.env` has `UNI_GUARDIAN_LOG_ADDRESS`, `UNWIND_DELEGATE_ADDRESS`, `IL_THRESHOLD_BPS`.
4. x402 server running (`pnpm x402:mock` or a live facilitator).
5. `SILENT_MODE=true` for unattended action execution.

## Command Index

| # | Command | Purpose |
|---|---|---|
| 1 | `onchainos wallet status` | Boot precondition |
| 2 | `POST http://localhost:8402/session/open` | Open reusable x402 session |
| 3 | `GET /risk?session=<id>&position=<tokenId>` | Pull IL risk data |
| 4 | (skill) `uni-guardian-action` | Execute the 7702 unwind batch |
| 5 | `onchainos wallet contract-call --chain 196 ... logDecision` | Heartbeat entry |

## Main Flow

### Step 1 — Boot checks
```bash
onchainos wallet status            # must be loggedIn
```

### Step 2 — Open x402 session
```bash
# Exchange a payment authorization for a sessionId valid ~5min / 1000 queries.
curl -X POST http://localhost:8402/session/open \
  -H "Content-Type: application/json" \
  -d '{"signature":"0x...","authorization":{...},"ttlSeconds":300,"maxQueries":1000}'
# → { sessionId: "s_abc..." }
```

### Step 3 — The loop (every POLL_INTERVAL_MS)

Pseudo-code (see `agent/automation/monitor.ts`):
```
loop forever:
  risk = GET /risk?session=<id>&position=<tokenId>
  decision = riskEngine.decide(risk)
  emit heartbeat → { ilBps, feeAprBps, decision }

  match decision:
    "HOLD":    lastTriggerStart = 0
    "WAIT":    if lastTriggerStart == 0: lastTriggerStart = now
    "UNWIND":
        if now - lastTriggerStart < MIN_TRIGGER_SECONDS: continue
        if now - lastUnwindTs < UNWIND_COOLDOWN_SECONDS: continue
        plan = unwindPlanner.build(position, risk)
        result = runSkill("uni-guardian-action", plan)
        lastUnwindTs = now
        lastTriggerStart = 0
        saveState()
```

### Step 4 — Graceful shutdown
On SIGINT, close the x402 session (optional, helps the server free slots),
flush `.agent-state.json`, exit 0.

## Critical Rules

| Rule | Detail |
|------|--------|
| **Dwell timer** — require `MIN_TRIGGER_SECONDS` (default 120s) of sustained IL > fee APR before firing — filters data-feed wicks |
| **Cooldown** — `UNWIND_COOLDOWN_SECONDS` (default 600s) between unwinds — bounds worst-case spend if the data source is noisy |
| **Session refresh** — open a new x402 session when ≤10% queries remain or <30s TTL left |
| **SILENT_MODE gate** — if `false`, the monitor emits `action_required` event instead of firing uni-guardian-action |
| **DEMO_MODE** — effective `IL_THRESHOLD_BPS` → 1 so the monitor fires predictably inside a 5-min demo |

## Error Reference

| Situation | Cause | Fix |
|-----------|-------|-----|
| 402 from /risk endpoint | Session expired / exhausted | Open new session, retry once |
| 3 consecutive risk-feed failures | Server or network flake | Pause 60s then reopen session |
| wallet session expired | TEE JWT expired | `onchainos wallet login <email>`, restart monitor |
| `uni-guardian-action` returns `confirming` | SILENT_MODE off | Set `SILENT_MODE=true` or approve interactively |
| no position in state | Cold boot before funding | Heartbeat-only mode until `uni-guardian-fund` runs |
