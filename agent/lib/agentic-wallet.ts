/**
 * Thin wrappers over `onchainos wallet` signing + `onchainos gateway` submission,
 * all targeted at the OKX Agentic Wallet TEE.
 *
 * The invariants:
 *   - No private key is ever handled in this process.
 *   - Every call to the CLI goes through runOkx so it shows up in the skill counter
 *     and the decision log.
 *   - When the user has NOT yet enabled SILENT_MODE, signing calls return the
 *     `confirming` status so the caller can surface an action_required event.
 */
import type { Address, Hex } from "viem";
import { mustOk, runOkx, type OkxCliResponse } from "./okx-cli.js";
import type { Eip7702AuthRequest, Eip7702AuthTuple } from "./eip7702.js";

export interface WalletStatus {
  loggedIn: boolean;
  address?: Address;
  email?: string;
}

export async function walletStatus(): Promise<WalletStatus> {
  const resp = await runOkx<{ loggedIn?: boolean; address?: string; email?: string }>(
    "wallet",
    "status",
  );
  if (!resp.ok) return { loggedIn: false };
  const d = resp.data ?? {};
  return {
    loggedIn: Boolean(d.loggedIn),
    address: d.address as Address | undefined,
    email: d.email,
  };
}

/**
 * Ask the TEE to sign the EIP-7702 authorization tuple.
 *
 * Implementation note: `onchainos wallet sign-typed-data --type eip7702-auth`
 * is the canonical path when the installed CLI supports 7702. We pass the
 * chainId + delegate + nonce as flags rather than encoding the digest ourselves,
 * because the TEE computes + signs the digest internally (keeps secrets inside).
 */
export async function signEip7702Auth(
  req: Eip7702AuthRequest,
  opts: { force?: boolean } = {},
): Promise<Eip7702AuthTuple> {
  const args = [
    "--type", "eip7702-auth",
    "--chain", String(req.chainId),
    "--delegate", req.delegate,
    "--nonce", req.nonce.toString(),
    ...(opts.force ? ["--force"] : []),
  ];
  const resp = await runOkx<{
    yParity?: number;
    r?: Hex;
    s?: Hex;
    v?: number;
  }>("wallet", "sign-typed-data", args, { reason: "7702-auth" });
  const data = mustOk(resp, "signEip7702Auth");
  const yParity = (data.yParity ?? (data.v === 28 ? 1 : 0)) as 0 | 1;
  if (!data.r || !data.s) throw new Error("signEip7702Auth: missing r/s in TEE response");
  return { ...req, yParity, r: data.r, s: data.s };
}

/**
 * Ask the TEE to sign + broadcast a Type-4 tx (EIP-7702) on `chainId`.
 *
 * We let the CLI do the whole thing (sign + submit) rather than splitting to
 * keep the Type-4 envelope fields inside the TEE — we never see the raw tx.
 */
export async function sendType4(
  chainId: number,
  args: {
    authorizations: Eip7702AuthTuple[];
    to: Address;
    data: Hex;
    value?: bigint;
  },
  opts: { force?: boolean } = {},
): Promise<{ txHash: Hex }> {
  const authsJson = JSON.stringify(
    args.authorizations.map((a) => ({
      chainId: a.chainId,
      address: a.delegate,
      nonce: a.nonce.toString(),
      yParity: a.yParity,
      r: a.r,
      s: a.s,
    })),
  );
  const cli = [
    "--chain", String(chainId),
    "--type", "4",
    "--authorizations", authsJson,
    "--to", args.to,
    "--data", args.data,
    "--value", (args.value ?? 0n).toString(),
    ...(opts.force ? ["--force"] : []),
  ];
  const resp = await runOkx<{ txHash?: Hex }>("gateway", "send-tx", cli, { reason: "7702-type4" });
  const data = mustOk(resp, "sendType4");
  if (!data.txHash) throw new Error("sendType4: CLI returned no txHash");
  return { txHash: data.txHash };
}

/**
 * Plain contract-call via Agentic Wallet (non-7702). Used for:
 *   - funding-time approvals
 *   - UniGuardianLog.logDecision writes on X Layer
 *   - fallback Multicall path when 7702 unsupported
 */
export async function walletContractCall(
  chainId: number,
  to: Address,
  data: Hex,
  opts: { value?: bigint; force?: boolean } = {},
): Promise<{ txHash: Hex; response: OkxCliResponse<{ txHash?: Hex }> }> {
  const cli = [
    "--chain", String(chainId),
    "--to", to,
    "--input-data", data,
    "--amt", (opts.value ?? 0n).toString(),
    ...(opts.force ? ["--force"] : []),
  ];
  const resp = await runOkx<{ txHash?: Hex }>("wallet", "contract-call", cli, {
    reason: `call-${to.slice(0, 10)}`,
  });
  const d = mustOk(resp, `walletContractCall(${to})`);
  if (!d.txHash) throw new Error("walletContractCall: CLI returned no txHash");
  return { txHash: d.txHash, response: resp };
}

/** Run `security tx-scan` before broadcasting a sensitive tx. */
export async function scanTransaction(args: {
  chainId: number;
  from: Address;
  to: Address;
  data: Hex;
  value?: bigint;
}): Promise<{ ok: boolean; risk: string; raw: unknown }> {
  const cli = [
    "--chain", String(args.chainId),
    "--from", args.from,
    "--to", args.to,
    "--data", args.data,
    "--value", (args.value ?? 0n).toString(),
  ];
  const resp = await runOkx<{ risk?: string }>("security", "tx-scan", cli, { reason: "pre-broadcast" });
  if (!resp.ok) return { ok: false, risk: "unknown", raw: resp };
  const risk = (resp.data as { risk?: string } | undefined)?.risk ?? "unknown";
  return { ok: risk === "low" || risk === "safe" || risk === "ok", risk, raw: resp.data };
}
