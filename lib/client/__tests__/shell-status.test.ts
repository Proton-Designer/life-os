// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { shellFetchMock } = vi.hoisted(() => ({ shellFetchMock: vi.fn() }));
vi.mock("../shell-fetch", () => ({ shellFetch: shellFetchMock }));

import { refreshShellStatus, subscribeShellStatus, SHELL_STATUS_POLL_MS } from "../shell-status";

const status = (n: number) => ({ notifications: [], distractionCount: n, allocationQueue: null });
let visibility: "visible" | "hidden" = "visible";
const setVisibility = (v: "visible" | "hidden") => {
  visibility = v;
  document.dispatchEvent(new Event("visibilitychange"));
};
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  shellFetchMock.mockReset();
  let n = 0;
  shellFetchMock.mockImplementation(async () => status(++n));
});
afterEach(() => vi.useRealTimers());

describe("shared shell status poll", () => {
  it("N subscribers cost ONE request per tick (the three polls used to be three), all against /api/shell/status", async () => {
    const a = vi.fn(), b = vi.fn(), c = vi.fn();
    const offs = [subscribeShellStatus(a), subscribeShellStatus(b), subscribeShellStatus(c)];
    await flush();
    expect(shellFetchMock).toHaveBeenCalledTimes(1);
    expect(shellFetchMock).toHaveBeenCalledWith("/api/shell/status");
    expect([a, b, c].every((f) => f.mock.calls.length === 1)).toBe(true);
    await vi.advanceTimersByTimeAsync(SHELL_STATUS_POLL_MS);
    expect(shellFetchMock).toHaveBeenCalledTimes(2);
    expect([a, b, c].every((f) => f.mock.calls.length === 2)).toBe(true);
    offs.forEach((off) => off());
  });

  it("a hidden tab makes NO requests, however long it stays hidden", async () => {
    const off = subscribeShellStatus(vi.fn());
    await flush();
    shellFetchMock.mockClear();
    setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(SHELL_STATUS_POLL_MS * 30);
    expect(shellFetchMock).not.toHaveBeenCalled();
    off();
  });

  it("returning to the tab fetches once at once (fresh data on return) and resumes the interval", async () => {
    const off = subscribeShellStatus(vi.fn());
    await flush();
    setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(SHELL_STATUS_POLL_MS * 3);
    shellFetchMock.mockClear();
    setVisibility("visible");
    await flush();
    expect(shellFetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SHELL_STATUS_POLL_MS);
    expect(shellFetchMock).toHaveBeenCalledTimes(2);
    off();
  });

  it("a subscriber that joins later is handed the latest value without another request", async () => {
    const first = subscribeShellStatus(vi.fn());
    await flush();
    shellFetchMock.mockClear();
    const late = vi.fn();
    const off = subscribeShellStatus(late);
    expect(late).toHaveBeenCalledWith(status(1));
    expect(shellFetchMock).not.toHaveBeenCalled();
    first();
    off();
  });

  it("when the last subscriber leaves, polling stops and the cached value is dropped", async () => {
    const off = subscribeShellStatus(vi.fn());
    await flush();
    off();
    shellFetchMock.mockClear();
    await vi.advanceTimersByTimeAsync(SHELL_STATUS_POLL_MS * 5);
    expect(shellFetchMock).not.toHaveBeenCalled();
    const fresh = vi.fn();
    const off2 = subscribeShellStatus(fresh);
    await flush();
    expect(fresh).toHaveBeenCalledTimes(1); // a new fetch, not a replay of the old value
    expect(shellFetchMock).toHaveBeenCalledTimes(1);
    off2();
  });

  it("a failed poll keeps the last-known value and the next tick retries", async () => {
    const cb = vi.fn();
    const off = subscribeShellStatus(cb);
    await flush();
    shellFetchMock.mockRejectedValueOnce(new Error("offline"));
    await vi.advanceTimersByTimeAsync(SHELL_STATUS_POLL_MS);
    expect(cb).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SHELL_STATUS_POLL_MS);
    expect(cb).toHaveBeenCalledTimes(2);
    off();
  });

  it("refreshShellStatus() fetches now (after a check-in is answered), and only while someone is subscribed", async () => {
    await refreshShellStatus();
    expect(shellFetchMock).not.toHaveBeenCalled();
    const off = subscribeShellStatus(vi.fn());
    await flush();
    shellFetchMock.mockClear();
    await refreshShellStatus();
    expect(shellFetchMock).toHaveBeenCalledTimes(1);
    off();
  });
});
