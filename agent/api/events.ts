/**
 * Tiny pub/sub event bus shared between monitor → API server → dashboard.
 * Only one bus per process (module-scope singleton).
 */

export type GuardianEvent =
  | { type: "heartbeat"; ts: number; tick: number; ilBps: number; feeAprBps: number; thresholdBps: number; verdict: string; queriesLeft: number }
  | { type: "action_required"; ts: number; reason: string }
  | { type: "unwind_start"; ts: number; reason: string }
  | { type: "unwind_done"; ts: number; ok: boolean; path: string; txHash?: string; reason: string }
  | { type: "boot"; ts: number; mode: string; support7702: { signing: boolean; sending: boolean } }
  | { type: "shutdown"; ts: number };

type Listener = (evt: GuardianEvent) => void;

class EventBus {
  private listeners = new Set<Listener>();
  private buffer: GuardianEvent[] = [];
  private bufferMax = 200;

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  emit(evt: GuardianEvent): void {
    this.buffer.push(evt);
    while (this.buffer.length > this.bufferMax) this.buffer.shift();
    for (const l of this.listeners) {
      try { l(evt); } catch { /* swallow listener errors */ }
    }
  }

  snapshot(): GuardianEvent[] {
    return [...this.buffer];
  }
}

let bus: EventBus | null = null;
export function getEventBus(): EventBus {
  if (!bus) bus = new EventBus();
  return bus;
}
