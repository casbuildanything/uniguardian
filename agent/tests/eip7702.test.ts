import { test } from "node:test";
import assert from "node:assert/strict";
import { authorizationDigest } from "../lib/eip7702.js";

test("authorizationDigest is stable for identical inputs", () => {
  const a = authorizationDigest({ chainId: 42161, delegate: "0x" + "ab".repeat(20) as `0x${string}`, nonce: 5n });
  const b = authorizationDigest({ chainId: 42161, delegate: "0x" + "ab".repeat(20) as `0x${string}`, nonce: 5n });
  assert.equal(a, b);
});

test("authorizationDigest differs when nonce changes", () => {
  const a = authorizationDigest({ chainId: 42161, delegate: "0x" + "ab".repeat(20) as `0x${string}`, nonce: 5n });
  const b = authorizationDigest({ chainId: 42161, delegate: "0x" + "ab".repeat(20) as `0x${string}`, nonce: 6n });
  assert.notEqual(a, b);
});

test("authorizationDigest differs across chains", () => {
  const a = authorizationDigest({ chainId: 42161, delegate: "0x" + "ab".repeat(20) as `0x${string}`, nonce: 5n });
  const b = authorizationDigest({ chainId: 1, delegate: "0x" + "ab".repeat(20) as `0x${string}`, nonce: 5n });
  assert.notEqual(a, b);
});

test("authorizationDigest is a 0x-prefixed 32-byte hash", () => {
  const a = authorizationDigest({ chainId: 42161, delegate: "0x" + "ab".repeat(20) as `0x${string}`, nonce: 5n });
  assert.match(a, /^0x[0-9a-f]{64}$/);
});
