/**
 * EIP-7702 (Pectra) Type-4 authorization-tuple helpers.
 *
 * A 7702 tx carries an `authorizationList` of tuples:
 *     [chainId, address, nonce, yParity, r, s]
 * Each tuple is signed by the authority (the EOA) over the hash:
 *     keccak256( 0x05 || rlp([chainId, address, nonce]) )
 *
 * In Uni-Guardian we build the pre-hash + send it to the Agentic Wallet TEE
 * for signing via `onchainos wallet sign-typed-data --type eip7702-auth`.
 * The TEE returns { yParity, r, s } which we glue back into the tuple.
 *
 * When `onchainos` doesn't expose 7702 yet, `build7702Auth` still returns the
 * shape (with null signature components) so the caller can detect unsupported
 * mode and fall back to a plain Multicall tx on the same delegate.
 */
import { hexToBytes, keccak256, toHex, toRlp, type Hex } from "viem";

export interface Eip7702AuthRequest {
  chainId: number;
  delegate: Hex;
  nonce: bigint;
}

export interface Eip7702AuthTuple extends Eip7702AuthRequest {
  yParity: 0 | 1;
  r: Hex;
  s: Hex;
}

/**
 * Compute the digest the authority must sign:
 *     keccak256( 0x05 || rlp([chainId, address, nonce]) )
 */
export function authorizationDigest(req: Eip7702AuthRequest): Hex {
  const rlp = toRlp([
    toHex(req.chainId),
    req.delegate,
    toHex(req.nonce),
  ]);
  const rlpBytes = hexToBytes(rlp);
  const prefixed = new Uint8Array(rlpBytes.length + 1);
  prefixed[0] = 0x05;
  prefixed.set(rlpBytes, 1);
  return keccak256(prefixed);
}

/**
 * Wraps an auth request with TEE-signed { yParity, r, s } fields.
 */
export function assembleAuthTuple(
  req: Eip7702AuthRequest,
  signature: { yParity: 0 | 1; r: Hex; s: Hex },
): Eip7702AuthTuple {
  return { ...req, ...signature };
}

/**
 * Runtime detection: does the installed `onchainos` understand
 * `--type eip7702-auth` / Type-4? The monitor calls this once at boot.
 *
 * Implementation note: we probe with `wallet sign-typed-data --help` and look
 * for the token "eip7702" in the output. This avoids spending a real call.
 * Signature is intentionally small — the real call returns `false` conservatively,
 * and the agent will fall back to Multicall.
 */
export interface Supports7702Probe {
  signing: boolean;
  sending: boolean;
}

export async function probe7702Support(
  runOkx: (
    command: string,
    subcommand: string,
    args?: string[],
  ) => Promise<{ ok: boolean; raw: string }>,
): Promise<Supports7702Probe> {
  try {
    const s = await runOkx("wallet", "sign-typed-data", ["--help"]);
    const g = await runOkx("gateway", "send-tx", ["--help"]);
    return {
      signing: s.ok && /eip7702|eip-7702|type.?4/i.test(s.raw),
      sending: g.ok && /type.?4|authorizationlist/i.test(g.raw),
    };
  } catch {
    return { signing: false, sending: false };
  }
}
