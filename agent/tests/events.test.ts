import { test } from "node:test";
import assert from "node:assert/strict";
import { getEventBus, type GuardianEvent } from "../api/events.js";

test("event bus is a singleton per process", () => {
  assert.equal(getEventBus(), getEventBus());
});

test("subscribers receive emitted events", () => {
  const bus = getEventBus();
  const received: GuardianEvent[] = [];
  const unsub = bus.subscribe((e) => received.push(e));
  bus.emit({ type: "shutdown", ts: 1 });
  unsub();
  bus.emit({ type: "shutdown", ts: 2 });
  assert.equal(received.length, 1);
  assert.equal(received[0].ts, 1);
});

test("snapshot returns buffered events", () => {
  const bus = getEventBus();
  bus.emit({ type: "shutdown", ts: 42 });
  const snap = bus.snapshot();
  assert.ok(snap.length >= 1);
  assert.equal(snap[snap.length - 1].type, "shutdown");
});
