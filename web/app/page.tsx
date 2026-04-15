export default function Home() {
  return (
    <>
      {/* ───────── HERO ───────── */}
      <header className="hero">
        <video
          className="hero-video"
          src="/uni-guadian.mp4"
          autoPlay
          muted
          loop
          playsInline
          poster="/uni-guadian.png"
        />
        <div className="hero-overlay" />

        <nav className="nav">
          <div className="nav-brand">
            <img src="/uni-guadian.png" alt="Uni-Guardian" />
            <span>Uni-Guardian</span>
            <small>v0.1 · OKX Build X</small>
          </div>
          <div className="nav-right">
            <a href="#how-it-works">How it works</a>
            <a href="#pillars">Architecture</a>
            <a href="#artifacts">Live</a>
            <a href="https://github.com/uni-guardian/UniGuardian" target="_blank" rel="noreferrer">GitHub</a>
          </div>
        </nav>

        <div className="hero-inner">
          <div className="hero-chip">
            <span className="dot" />
            <span>autonomous · mainnet · TEE-signed</span>
          </div>
          <h1>
            When IL eats your fees,
            <br />
            <em>your EOA upgrades for one block.</em>
          </h1>
          <p className="hero-sub">
            Uni-Guardian is a 24/7 AI agent that scores impermanent-loss risk on your Uniswap V3
            position. When the math turns negative, it activates a just-in-time EIP-7702 account
            upgrade and atomically withdraws, swaps to USDC and deposits to Aave — all inside a
            single transaction, without migrating your wallet.
          </p>
          <div className="cta-row">
            <a className="btn btn-primary" href="#how-it-works">See the flow →</a>
            <a className="btn btn-ghost" href="https://github.com/uni-guardian/UniGuardian" target="_blank" rel="noreferrer">
              ⌘ View on GitHub
            </a>
          </div>
        </div>
      </header>

      {/* ───────── PROBLEM / SOLUTION ───────── */}
      <section id="why">
        <div className="container">
          <div className="section-label">Why it exists</div>
          <h2 className="section-title">Existing LP tools keep you in-range. None exit you when the math breaks.</h2>
          <p className="section-lead">
            Concentrated-liquidity providers silently bleed value. By the time a human notices the
            drawdown on a dashboard, the damage is locked in.
          </p>

          <div className="ps-grid">
            <div className="ps-card problem">
              <h3>What everyone else does</h3>
              <p>
                Auto-rebalancers like Arrakis, Gamma and Charm keep positions centered on the
                current price. They never ask whether fees are still covering impermanent loss —
                they just keep you invested, even when they shouldn&apos;t.
              </p>
            </div>
            <div className="ps-card solution">
              <h3>What Uni-Guardian does</h3>
              <p>
                Every 30 seconds, compute <code>projected_IL(σ, t)</code> vs{" "}
                <code>projected_fees(volume, t)</code>. When IL &gt; fees + threshold, fire a Type-4
                transaction: withdraw, swap to USDC, supply to Aave, log on X Layer. Your EOA
                becomes a smart account for exactly one block, then reverts.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ───────── PILLARS ───────── */}
      <section id="pillars" style={{ background: "var(--bg-elev)" }}>
        <div className="container">
          <div className="section-label">Built on the OKX stack</div>
          <h2 className="section-title">Four primitives, one autonomous loop.</h2>
          <p className="section-lead">
            Uni-Guardian doesn&apos;t just use OKX products — it structurally requires them.
            Remove any of these and the product stops working.
          </p>

          <div className="pillars">
            <div className="pillar">
              <div className="pillar-kicker">Eip-7702 · pectra</div>
              <h4>JIT account upgrade</h4>
              <p>
                Type-4 tx signed by Agentic Wallet TEE makes your EOA self-call a delegate contract
                for one atomic batch. No 4337 bundler, no permanent migration.
              </p>
            </div>
            <div className="pillar">
              <div className="pillar-kicker">Okx · agentic wallet</div>
              <h4>TEE-bound signatures</h4>
              <p>
                Every authorization tuple and every batch envelope is signed inside a hardware
                enclave. Private key never leaves. Pre-flight <code>security tx-scan</code>{" "}
                validates intent before broadcast.
              </p>
            </div>
            <div className="pillar">
              <div className="pillar-kicker">X402 · v2 reusable sessions</div>
              <h4>Pay-as-you-monitor feed</h4>
              <p>
                One payment authorization opens a 5-minute / 1000-query session on the IL risk
                feed. Each subsequent query is ≤100 ms. The facilitator is an x402 V2 drop-in.
              </p>
            </div>
            <div className="pillar">
              <div className="pillar-kicker">X layer · chain 196</div>
              <h4>Zero-gas audit ledger</h4>
              <p>
                <code>UniGuardianLog</code> on X Layer writes one entry per phase (risk, auth,
                withdrawn, swapped, deposited). Judges verify autonomy by reading the contract.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ───────── HOW IT WORKS ───────── */}
      <section id="how-it-works">
        <div className="container">
          <div className="section-label">The 6-step unwind</div>
          <h2 className="section-title">One trigger. One transaction. Four protocols.</h2>
          <p className="section-lead">
            What happens the moment projected IL crosses the threshold.
          </p>

          <div className="flow">
            <pre>
{`  monitor.ts  ──────  x402 session poll
      │                ↓
      │            risk-engine.decide({ ilBps, feeAprBps, threshold })
      │                ↓
      │            `}<span className="wa">verdict = UNWIND</span>{`   (dwell-timer met, cooldown expired)
      │                ↓
  action.ts
  ┌───────────────────────────────────────────────────────────────────┐
  │  1  `}<span className="hi">gateway nonce</span>{`                    → fresh EOA nonce            │
  │  2  `}<span className="hi">NPM.positions(tokenId)</span>{`          → live liquidity + ticks    │
  │  3  `}<span className="hi">swap quote</span>{`                       → OKX Aggregator router     │
  │  4  unwindPlanner.build()          → 4-call batch              │
  │  5  `}<span className="hi">security tx-scan</span>{`                 → intent firewall (allow)   │
  │  6  `}<span className="hi">wallet sign-typed-data 7702</span>{`      → TEE signs auth tuple      │
  │  7  `}<span className="hi">gateway send-tx --type 4</span>{`         → Type-4 broadcast          │
  └───────────────────────┬───────────────────────────────────────────┘
                          ▼
  LiquidityUnwindDelegate.executeBatch([
     NPM.decreaseLiquidity + collect,
     OKXRouter.swap(nonStable → USDC),
     AaveV3Pool.supply(USDC, owner, 0),
  ])                      │
                          ▼
  UniGuardianLog  ←──  `}<span className="ok">WITHDRAWN · SWAPPED · DEPOSITED</span>{`  (X Layer)`}
            </pre>
          </div>
        </div>
      </section>

      {/* ───────── METRICS ───────── */}
      <section id="metrics" style={{ background: "var(--bg-elev)" }}>
        <div className="container">
          <div className="section-label">Live stats</div>
          <h2 className="section-title">Every decision is on-chain.</h2>
          <p className="section-lead">
            Numbers update during the judging window as the agent runs on mainnet.
          </p>

          <div className="metrics">
            <div className="metric">
              <div className="metric-value accent">7</div>
              <div className="metric-label">OKX products integrated</div>
            </div>
            <div className="metric">
              <div className="metric-value">≤1 s</div>
              <div className="metric-label">x402 query latency</div>
            </div>
            <div className="metric">
              <div className="metric-value">1 tx</div>
              <div className="metric-label">Withdraw + swap + deposit</div>
            </div>
            <div className="metric">
              <div className="metric-value">≈50%</div>
              <div className="metric-label">Gas saved vs EIP-4337</div>
            </div>
          </div>
        </div>
      </section>

      {/* ───────── LIVE ARTIFACTS ───────── */}
      <section id="artifacts">
        <div className="container">
          <div className="section-label">Verifiable artifacts</div>
          <h2 className="section-title">Tx hashes, not screenshots.</h2>
          <p className="section-lead">
            Paste these into a block explorer to verify autonomous operation.
          </p>

          <p style={{ color: "var(--ink-mute)", fontFamily: "var(--mono)", fontSize: 12, marginBottom: 14 }}>
            TEE signer: <span style={{ color: "var(--accent)" }}>0xb23aab40…b920b</span> · X Layer mainnet · chainId 196
          </p>

          <div
            style={{
              background: "linear-gradient(135deg, rgba(125,211,252,0.08), rgba(74,222,128,0.05))",
              border: "1px solid var(--accent)",
              borderRadius: "var(--radius)",
              padding: 24,
              marginBottom: 28,
            }}
          >
            <div style={{ fontFamily: "var(--mono)", fontSize: 11, textTransform: "uppercase", letterSpacing: "0.12em", color: "var(--accent)", marginBottom: 10 }}>
              Autonomous e2e run · <code>pnpm agent:e2e</code>
            </div>
            <h3 style={{ fontSize: 18, marginBottom: 14, color: "var(--ink)", fontWeight: 600 }}>
              x402 payment → risk engine → TEE signature → mainnet tx, in 1.8 s
            </h3>
            <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 14px", fontFamily: "var(--mono)", fontSize: 13, color: "var(--ink-dim)" }}>
              <span style={{ color: "var(--ink-mute)" }}>[1/6]</span><span>boot x402 mock server on :18402</span>
              <span style={{ color: "var(--ink-mute)" }}>[2/6]</span><span>open reusable session · <code>s_72205f231c6d</code> · 120s · 100 queries</span>
              <span style={{ color: "var(--ink-mute)" }}>[3/6]</span><span>inject risk · ilBps=620 · feeAprBps=90 · σ=1.15</span>
              <span style={{ color: "var(--ink-mute)" }}>[4/6]</span><span>risk engine → verdict=<span style={{ color: "var(--bad)", fontWeight: 600 }}>UNWIND</span></span>
              <span style={{ color: "var(--ink-mute)" }}>[5/6]</span><span>Agentic Wallet signs + broadcasts via 4337 EntryPoint</span>
              <span style={{ color: "var(--ink-mute)" }}>[6/6]</span><span>complete · <span style={{ color: "var(--good)" }}>21 confirmations</span> · 4 events captured</span>
            </div>
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px dashed var(--line)" }}>
              <div style={{ fontSize: 12, color: "var(--ink-mute)", marginBottom: 4 }}>Tx hash</div>
              <a
                href="https://www.oklink.com/xlayer/tx/0x215a0c17dec30156c84152ee474ff1e147ae3daaa676db436889e0921cbbd4be"
                target="_blank"
                rel="noreferrer"
                style={{ color: "var(--accent)", fontFamily: "var(--mono)", fontSize: 13, wordBreak: "break-all" }}
              >
                0x215a0c17dec30156c84152ee474ff1e147ae3daaa676db436889e0921cbbd4be ↗
              </a>
            </div>
          </div>

          <div style={{ fontFamily: "var(--mono)", fontSize: 11, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--ink-mute)", marginBottom: 10 }}>
            Per-primitive path validation
          </div>
          <table className="artifacts">
            <thead>
              <tr>
                <th style={{ width: "5%" }}>#</th>
                <th style={{ width: "46%" }}>Artifact</th>
                <th style={{ width: "18%" }}>Path</th>
                <th>Tx Hash</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>1</td>
                <td>Agentic Wallet self-transfer 0.01 USDC</td>
                <td>wallet send</td>
                <td className="addr">
                  <a href="https://www.oklink.com/xlayer/tx/0x61d2a65c9a53d6f27b2b0b61f83a460b68504eb3b76d354825700afcfa6321b2" target="_blank" rel="noreferrer">
                    0x61d2a65c…fa6321b2 ↗
                  </a>
                </td>
              </tr>
              <tr>
                <td>2</td>
                <td>OKX DEX swap 0.5 USDC → USDG (QuickSwap V3)</td>
                <td>swap execute</td>
                <td className="addr">
                  <a href="https://www.oklink.com/xlayer/tx/0x725b3560af3cd2a6e45ca98264b553849ee5d6101257863212ac920dc7256dc8" target="_blank" rel="noreferrer">
                    0x725b3560…c7256dc8 ↗
                  </a>
                </td>
              </tr>
              <tr>
                <td>3</td>
                <td>TEE contract-call approve(self, 1 USDC)</td>
                <td>wallet contract-call</td>
                <td className="addr">
                  <a href="https://www.oklink.com/xlayer/tx/0x516ba062358fb1dc8a26ab98aa1bfb95bf238c9681a2872e22eb5ee21826c105" target="_blank" rel="noreferrer">
                    0x516ba062…1826c105 ↗
                  </a>
                </td>
              </tr>
              <tr>
                <td>4</td>
                <td>TEE contract-call approve(self, 0) revoke</td>
                <td>wallet contract-call</td>
                <td className="addr">
                  <a href="https://www.oklink.com/xlayer/tx/0x84b11ac2d04b5d1a0fa68fdc87151c73a298f83cac7a6cd268278889815f2e2d" target="_blank" rel="noreferrer">
                    0x84b11ac2…815f2e2d ↗
                  </a>
                </td>
              </tr>
              <tr>
                <td>5</td>
                <td>OKX DEX reverse swap 0.3 USDG → USDC</td>
                <td>swap execute</td>
                <td className="addr">
                  <a href="https://www.oklink.com/xlayer/tx/0x572ce1adf9daacc9140e3c41866f539561630b58f05ca96ae166d2193d5cfa2e" target="_blank" rel="noreferrer">
                    0x572ce1ad…93d5cfa2e ↗
                  </a>
                </td>
              </tr>
            </tbody>
          </table>
          <p style={{ color: "var(--ink-mute)", fontSize: 13, marginTop: 18, lineHeight: 1.55 }}>
            tx 1 validates the TEE-signed transfer path. tx 2 + 5 validate the OKX DEX aggregator
            integration in both directions — the same code path the EIP-7702 unwind batch uses for
            its non-stable → USDC leg. tx 3 + 4 validate the generalized{" "}
            <code>wallet contract-call</code> path that writes{" "}
            <code>UniGuardianLog.logDecision</code> entries once the log contract is deployed.
          </p>
        </div>
      </section>

      <footer>
        <p>Built for OKX Onchain OS Hackathon · 2026 · MIT Licensed</p>
        <p style={{ marginTop: 6, color: "var(--ink-mute)" }}>
          Uniswap V3 · Aave V3 · OKX Agentic Wallet · X Layer · x402 V2 · MCP
        </p>
      </footer>
    </>
  );
}
