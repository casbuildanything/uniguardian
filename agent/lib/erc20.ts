/**
 * Minimal ERC-20 helpers — balanceOf read + approve calldata builder.
 */
import { decodeFunctionResult, encodeFunctionData, type Address, type Hex } from "viem";
import { mustOk, runOkx } from "./okx-cli.js";

const ERC20_ABI = [
  {
    name: "balanceOf",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ name: "balance", type: "uint256" }],
  },
  {
    name: "approve",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "success", type: "bool" }],
  },
] as const;

export async function balanceOf(
  chainId: number,
  token: Address,
  owner: Address,
): Promise<bigint> {
  const data = encodeFunctionData({
    abi: ERC20_ABI,
    functionName: "balanceOf",
    args: [owner],
  });
  const resp = await runOkx<{ returnData?: Hex; data?: Hex; result?: Hex }>(
    "gateway",
    "call",
    ["--chain", String(chainId), "--to", token, "--data", data],
    { reason: "balanceOf" },
  );
  const out = mustOk(resp, "balanceOf");
  const raw = (out.returnData ?? out.data ?? out.result) as Hex | undefined;
  if (!raw) throw new Error("balanceOf: CLI returned no hex");
  const [bal] = decodeFunctionResult({
    abi: ERC20_ABI,
    functionName: "balanceOf",
    data: raw,
  }) as unknown as [bigint];
  return bal;
}

export function buildApproveCalldata(spender: Address, amount: bigint): Hex {
  return encodeFunctionData({
    abi: ERC20_ABI,
    functionName: "approve",
    args: [spender, amount],
  });
}

export const MAX_UINT256 = (1n << 256n) - 1n;
