/**
 * UniGuardianLog writer — posts audit entries to X Layer (chainId 196).
 *
 * The Phase enum mirrors the Solidity `UniGuardianLog.Phase` order exactly:
 *   0 RISK_DETECTED  1 AUTH_SIGNED  2 WITHDRAWN  3 SWAPPED
 *   4 DEPOSITED      5 ABORTED      6 FALLBACK
 */
import { encodeFunctionData, type Address, type Hex } from "viem";
import { walletContractCall } from "./agentic-wallet.js";

export const X_LAYER_CHAIN_ID = 196;

export enum Phase {
  RISK_DETECTED = 0,
  AUTH_SIGNED = 1,
  WITHDRAWN = 2,
  SWAPPED = 3,
  DEPOSITED = 4,
  ABORTED = 5,
  FALLBACK = 6,
}

const LOG_ABI = [
  {
    name: "logDecision",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "owner", type: "address" },
      { name: "phase", type: "uint8" },
      { name: "positionTokenId", type: "uint256" },
      { name: "ilBps", type: "uint256" },
      { name: "feeAprBps", type: "uint256" },
      { name: "amountUsd", type: "uint256" },
      { name: "txRef", type: "bytes32" },
      { name: "reason", type: "string" },
    ],
    outputs: [{ name: "id", type: "uint256" }],
  },
  {
    name: "authorizeAgent",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "agent", type: "address" }],
    outputs: [],
  },
] as const;

export interface LogEntryInput {
  owner: Address;
  phase: Phase;
  positionTokenId: bigint;
  ilBps: number;
  feeAprBps: number;
  amountUsd?: bigint;
  txRef?: Hex;
  reason: string;
}

const ZERO_BYTES32 = "0x".padEnd(66, "0") as Hex;

export function buildLogCalldata(entry: LogEntryInput): Hex {
  const reason = entry.reason.length > 200 ? entry.reason.slice(0, 200) : entry.reason;
  return encodeFunctionData({
    abi: LOG_ABI,
    functionName: "logDecision",
    args: [
      entry.owner,
      entry.phase,
      entry.positionTokenId,
      BigInt(entry.ilBps),
      BigInt(entry.feeAprBps),
      entry.amountUsd ?? 0n,
      entry.txRef ?? ZERO_BYTES32,
      reason,
    ],
  });
}

export async function writeLogEntry(
  logAddress: Address,
  entry: LogEntryInput,
  opts: { force?: boolean } = {},
): Promise<{ txHash: Hex }> {
  const data = buildLogCalldata(entry);
  const { txHash } = await walletContractCall(X_LAYER_CHAIN_ID, logAddress, data, {
    force: opts.force ?? true,
  });
  return { txHash };
}

/** One-time call the USER makes from their EOA to let the agent write on their behalf. */
export function buildAuthorizeAgentCalldata(agent: Address): Hex {
  return encodeFunctionData({
    abi: LOG_ABI,
    functionName: "authorizeAgent",
    args: [agent],
  });
}
