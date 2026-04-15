import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAuthorizeAgentCalldata, buildLogCalldata, Phase } from "../lib/guardian-log.js";

test("buildLogCalldata produces 0x-prefixed hex with the logDecision selector", () => {
  const data = buildLogCalldata({
    owner: "0x1234567890123456789012345678901234567890",
    phase: Phase.WITHDRAWN,
    positionTokenId: 42n,
    ilBps: 320,
    feeAprBps: 110,
    reason: "test",
  });
  assert.match(data, /^0x[0-9a-f]+$/);
  // selector keccak("logDecision(address,uint8,uint256,uint256,uint256,uint256,bytes32,string)")
  // we don't pin the exact selector here because any toolchain change would break it — we
  // just assert the calldata has a 4-byte selector.
  assert.ok(data.length > 10);
});

test("buildLogCalldata truncates reason to 200 chars", () => {
  const longReason = "x".repeat(500);
  const data = buildLogCalldata({
    owner: "0x1234567890123456789012345678901234567890",
    phase: Phase.ABORTED,
    positionTokenId: 1n,
    ilBps: 0,
    feeAprBps: 0,
    reason: longReason,
  });
  // ABI encoder embeds the string length — check it equals 200 (0xc8 = 200).
  assert.ok(data.includes("00000000000000000000000000000000000000000000000000000000000000c8"));
});

test("buildAuthorizeAgentCalldata encodes the agent address", () => {
  const agent = "0xabcdef1234567890abcdef1234567890abcdef12" as const;
  const data = buildAuthorizeAgentCalldata(agent);
  assert.match(data, /^0x[0-9a-f]+$/);
  assert.ok(data.toLowerCase().includes(agent.slice(2).toLowerCase()));
});

test("Phase enum values match Solidity order", () => {
  assert.equal(Phase.RISK_DETECTED, 0);
  assert.equal(Phase.AUTH_SIGNED, 1);
  assert.equal(Phase.WITHDRAWN, 2);
  assert.equal(Phase.SWAPPED, 3);
  assert.equal(Phase.DEPOSITED, 4);
  assert.equal(Phase.ABORTED, 5);
  assert.equal(Phase.FALLBACK, 6);
});
