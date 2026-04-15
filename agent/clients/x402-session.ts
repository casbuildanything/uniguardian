/**
 * Thin client for the x402 V2 reusable-session IL risk feed.
 *
 * Session lifecycle:
 *   1. Submit an EIP-3009-style payment authorization → get a sessionId.
 *   2. Hit GET /risk?session=<id>&position=<tokenId> for up to N queries
 *      until the TTL or maxQueries runs out.
 *   3. Refresh when queries ≤ 10% remain or TTL < 30s.
 *
 * The mock server we ship accepts any signature+authorization object (it's a
 * demo facilitator). In production the same client shape works against a real
 * x402 provider — only the base URL changes.
 */
import { z } from "zod";

export interface X402SessionHandle {
  sessionId: string;
  baseUrl: string;
  expiresAt: number;
  queriesLeft: number;
}

const openRespSchema = z.object({
  ok: z.literal(true),
  sessionId: z.string(),
  ttlSeconds: z.number(),
  maxQueries: z.number(),
});

const riskRespSchema = z.object({
  ilBps: z.number(),
  feeAprBps: z.number(),
  volatility: z.number(),
  horizonHours: z.number(),
  volume24hUsd: z.number(),
  sourceTxHash: z.string().optional(),
  session: z
    .object({
      id: z.string(),
      queriesUsed: z.number(),
      queriesLeft: z.number(),
      expiresAt: z.number(),
    })
    .optional(),
});

export type RiskFeedValue = z.infer<typeof riskRespSchema>;

export async function openSession(
  baseUrl: string,
  args: {
    signature: string;
    authorization: unknown;
    ttlSeconds?: number;
    maxQueries?: number;
  },
): Promise<X402SessionHandle> {
  const resp = await fetch(`${baseUrl}/session/open`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!resp.ok) throw new Error(`x402 session/open failed: ${resp.status}`);
  const parsed = openRespSchema.parse(await resp.json());
  return {
    sessionId: parsed.sessionId,
    baseUrl,
    expiresAt: Date.now() + parsed.ttlSeconds * 1000,
    queriesLeft: parsed.maxQueries,
  };
}

export async function getRisk(
  handle: X402SessionHandle,
  positionTokenId: string,
): Promise<RiskFeedValue> {
  const url = new URL(`${handle.baseUrl}/risk`);
  url.searchParams.set("session", handle.sessionId);
  url.searchParams.set("position", positionTokenId);
  const resp = await fetch(url.toString());
  if (resp.status === 402) {
    throw new Error("x402 session expired or exhausted (402)");
  }
  if (!resp.ok) throw new Error(`x402 /risk failed: ${resp.status}`);
  const parsed = riskRespSchema.parse(await resp.json());
  if (parsed.session) {
    handle.queriesLeft = parsed.session.queriesLeft;
    handle.expiresAt = parsed.session.expiresAt;
  }
  return parsed;
}

export function needsRefresh(handle: X402SessionHandle): boolean {
  const ttlLeftMs = handle.expiresAt - Date.now();
  if (ttlLeftMs < 30_000) return true;
  if (handle.queriesLeft < 10) return true;
  return false;
}
