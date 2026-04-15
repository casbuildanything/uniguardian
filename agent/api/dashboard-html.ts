/**
 * Single-page dashboard served directly from the Hono API.
 * No build step, no Next.js — keeps the demo launchable from `pnpm agent:start`.
 */
export const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Uni-Guardian — live</title>
<style>
  :root {
    --bg: #0b0d10; --panel: #14181d; --line: #262b32; --ink: #e6e9ef;
    --dim: #8a94a5; --green: #4ade80; --amber: #f5a524; --red: #f87171;
    --accent: #7dd3fc;
  }
  * { box-sizing: border-box }
  html, body { margin: 0; padding: 0; background: var(--bg); color: var(--ink);
    font: 14px/1.5 ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 24px; }
  h1 { font-size: 20px; margin: 0 0 4px; letter-spacing: .5px; }
  h1 small { color: var(--dim); font-weight: 400; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 16px; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 16px; }
  .card h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .8px; color: var(--dim); margin: 0 0 10px; }
  .kv { display: flex; justify-content: space-between; padding: 4px 0; }
  .kv span:first-child { color: var(--dim); }
  .verdict-HOLD { color: var(--green); }
  .verdict-WAIT { color: var(--amber); }
  .verdict-UNWIND { color: var(--red); font-weight: 700; }
  button { background: var(--accent); color: #04111c; border: none; border-radius: 6px;
    padding: 8px 14px; font-weight: 600; font-family: inherit; cursor: pointer; }
  button:disabled { opacity: .5; cursor: wait; }
  .feed { background: #0a0c10; border: 1px solid var(--line); border-radius: 10px;
    padding: 10px 12px; height: 360px; overflow-y: auto; margin-top: 16px; font-size: 12px; }
  .feed > div { padding: 2px 0; border-bottom: 1px dashed #1a1e24; }
  .feed .t { color: var(--dim); }
  .feed .e-heartbeat { color: var(--ink); }
  .feed .e-boot { color: var(--accent); }
  .feed .e-unwind_start, .feed .e-unwind_done { color: var(--amber); font-weight: 600; }
  .feed .e-action_required { color: var(--red); font-weight: 600; }
  .pill { display: inline-block; padding: 1px 8px; border-radius: 999px;
    font-size: 11px; border: 1px solid var(--line); color: var(--dim); margin-left: 6px; }
  .pill.on { background: #0e2a1a; color: var(--green); border-color: #1b3b29; }
  .pill.off { background: #2a0e10; color: var(--red); border-color: #3b1b1d; }
  a { color: var(--accent); }
</style>
</head>
<body>
<div class="wrap">
  <h1>Uni-Guardian <small>— live monitor</small></h1>

  <div class="grid">
    <div class="card">
      <h2>Current Verdict</h2>
      <div class="kv"><span>Verdict</span><span id="verdict" class="verdict-HOLD">—</span></div>
      <div class="kv"><span>Projected IL</span><span id="ilBps">—</span></div>
      <div class="kv"><span>Projected Fee APR</span><span id="feeAprBps">—</span></div>
      <div class="kv"><span>Threshold</span><span id="thresholdBps">—</span></div>
      <div class="kv"><span>x402 queries left</span><span id="queriesLeft">—</span></div>
      <div class="kv"><span>Ticks observed</span><span id="tick">—</span></div>
    </div>
    <div class="card">
      <h2>State</h2>
      <div class="kv"><span>Owner</span><span id="owner">—</span></div>
      <div class="kv"><span>Position tokenId</span><span id="tokenId">—</span></div>
      <div class="kv"><span>LP chain</span><span id="chain">—</span></div>
      <div class="kv"><span>Unwinds</span><span id="unwindCount">0</span></div>
      <div class="kv"><span>Last unwind tx</span><span id="lastTx">—</span></div>
      <div class="kv"><span>EIP-7702</span><span id="support7702">—</span></div>
      <div style="margin-top:10px"><button id="unwindBtn">Unwind now</button></div>
    </div>
  </div>

  <div class="feed" id="feed"></div>
  <p style="color:var(--dim);font-size:12px">SSE: <code>/events</code> · REST: <code>/state</code>, <code>/recent</code>, <code>/skill-counts</code>, POST <code>/unwind-now</code></p>
</div>

<script>
const $ = (id) => document.getElementById(id);

async function refreshState() {
  try {
    const s = await fetch("/state").then(r => r.json());
    $("owner").textContent = s.ownerAddress ?? "—";
    $("tokenId").textContent = s.positionTokenId ?? "—";
    $("chain").textContent = s.positionChainId ?? "—";
    $("unwindCount").textContent = s.unwindCount ?? 0;
    $("lastTx").textContent = s.lastUnwindTxHash ? s.lastUnwindTxHash.slice(0, 10) + "…" : "—";
  } catch {}
}
refreshState(); setInterval(refreshState, 4000);

const feedEl = $("feed");
function appendFeed(e) {
  const div = document.createElement("div");
  div.className = "e-" + e.type;
  const t = new Date(e.ts ?? Date.now()).toISOString().slice(11, 19);
  let body;
  if (e.type === "heartbeat") {
    body = \`verdict=\${e.verdict}  il=\${e.ilBps}bps  fee=\${e.feeAprBps}bps  thr=\${e.thresholdBps}bps  q=\${e.queriesLeft}\`;
  } else if (e.type === "boot") {
    body = \`boot mode=\${e.mode}  7702.signing=\${e.support7702.signing}  7702.sending=\${e.support7702.sending}\`;
  } else {
    body = e.reason ?? JSON.stringify(e);
  }
  div.innerHTML = \`<span class="t">[\${t}]</span> \${e.type}  \${body}\`;
  feedEl.appendChild(div);
  feedEl.scrollTop = feedEl.scrollHeight;
}

const es = new EventSource("/events");
for (const type of ["heartbeat", "boot", "unwind_start", "unwind_done", "action_required", "shutdown"]) {
  es.addEventListener(type, (ev) => {
    try {
      const e = JSON.parse(ev.data);
      appendFeed({ ...e, type });
      if (e.type === "heartbeat" || type === "heartbeat") {
        $("verdict").textContent = e.verdict;
        $("verdict").className = "verdict-" + e.verdict;
        $("ilBps").textContent = e.ilBps + " bps";
        $("feeAprBps").textContent = e.feeAprBps + " bps";
        $("thresholdBps").textContent = e.thresholdBps + " bps";
        $("queriesLeft").textContent = e.queriesLeft;
        $("tick").textContent = e.tick;
      }
      if (type === "boot") {
        $("support7702").textContent = e.support7702.signing ? "signing ✓" : "fallback (multicall)";
      }
    } catch {}
  });
}

$("unwindBtn").addEventListener("click", async () => {
  const btn = $("unwindBtn");
  btn.disabled = true;
  try {
    const r = await fetch("/unwind-now", { method: "POST" }).then(r => r.json());
    appendFeed({ type: "unwind_done", ts: Date.now(), reason: r.reason });
  } catch (err) {
    appendFeed({ type: "unwind_done", ts: Date.now(), reason: "request failed" });
  } finally { btn.disabled = false; }
});
</script>
</body>
</html>`;
