/**
 * Agent persistent state — kept tiny, stored at `.agent-state.json`.
 */
import { promises as fs } from "node:fs";
import path from "node:path";

const STATE_PATH = path.join(process.cwd(), ".agent-state.json");

export interface AgentState {
  version: 1;
  ownerAddress: string | null;
  positionTokenId: string | null;
  positionChainId: number | null;
  positionToken0: string | null;
  positionToken1: string | null;
  positionFeeTierBps: number | null;
  unwindCount: number;
  lastUnwindTxHash: string | null;
  lastUnwindAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export function emptyState(): AgentState {
  const now = Date.now();
  return {
    version: 1,
    ownerAddress: null,
    positionTokenId: null,
    positionChainId: null,
    positionToken0: null,
    positionToken1: null,
    positionFeeTierBps: null,
    unwindCount: 0,
    lastUnwindTxHash: null,
    lastUnwindAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export async function loadState(): Promise<AgentState> {
  try {
    const raw = await fs.readFile(STATE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return { ...emptyState(), ...parsed };
  } catch {
    return emptyState();
  }
}

export async function saveState(state: AgentState): Promise<void> {
  state.updatedAt = Date.now();
  await fs.writeFile(STATE_PATH, JSON.stringify(state, null, 2) + "\n", "utf8");
}
