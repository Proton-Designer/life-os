import { shellFetch } from "@/lib/client/shell-fetch";
import type { NotificationItem } from "@/lib/notifications/get-notifications";
import type { AllocationQueueResult } from "@/lib/checkins/get-allocation-queue";

/**
 * ONE poll for everything the app shell keeps fresh in the background (the notifications bell, the top bar's distraction pill, the check-in
 * queue). It replaces three separate 60-second polls (three requests, three proxy passes, three auth checks, three invocations a minute per
 * open tab) with a single request to /api/shell/status, and it makes NO request while the tab is hidden: nothing is visible to update, and
 * coming back to the tab fetches once straight away, so what you see is never a minute stale.
 *
 * Module-level on purpose: every subscriber shares the one timer. The poll starts with the first subscriber and stops (cached value dropped)
 * when the last one leaves. A slice that comes back null (that reader failed server-side) is skipped, so a subscriber keeps its last-known
 * value, as it did when each poll failed on its own.
 */
export const SHELL_STATUS_POLL_MS = 60 * 1000;

export type ShellStatus = {
  notifications: NotificationItem[] | null;
  distractionCount: number | null;
  allocationQueue: AllocationQueueResult | null;
};

type Listener = (status: ShellStatus) => void;

const listeners = new Set<Listener>();
let last: ShellStatus | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let inflight: Promise<void> | null = null;

const isVisible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

function fetchNow(): Promise<void> {
  if (inflight) return inflight; // overlapping triggers (tick + visibility + manual refresh) share one request
  inflight = (async () => {
    try {
      const next = await shellFetch<ShellStatus>("/api/shell/status");
      if (listeners.size === 0) return; // everyone left while it was in flight
      last = next;
      listeners.forEach((l) => l(next));
    } catch {
      // Best-effort: keep the last-known values; the next tick retries.
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

function startTimer() {
  if (timer === null) timer = setInterval(() => void fetchNow(), SHELL_STATUS_POLL_MS);
}
function stopTimer() {
  if (timer !== null) clearInterval(timer);
  timer = null;
}

function onVisibilityChange() {
  if (listeners.size === 0) return;
  if (isVisible()) {
    void fetchNow();
    startTimer();
  } else {
    stopTimer();
  }
}

/** Subscribe to the shared poll. The latest value (if any) is delivered immediately. Returns the unsubscribe function. */
export function subscribeShellStatus(listener: Listener): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    document.addEventListener("visibilitychange", onVisibilityChange);
    if (isVisible()) {
      void fetchNow();
      startTimer();
    }
  } else if (last) {
    listener(last);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      last = null;
    }
  };
}

/** Fetch now (e.g. right after a check-in is answered). A no-op when nothing is subscribed. */
export function refreshShellStatus(): Promise<void> {
  return listeners.size === 0 ? Promise.resolve() : fetchNow();
}
