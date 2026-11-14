// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withCpuTiming, withCpuTimingAsync } from "../cpu-timing";

let logs: string[];
beforeEach(() => {
  logs = [];
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
});
afterEach(() => vi.restoreAllMocks());

const parse = () => {
  const line = logs.find((l) => l.startsWith("[cpu] "));
  expect(line, `no [cpu] line in ${JSON.stringify(logs)}`).toBeDefined();
  return JSON.parse(line!.slice("[cpu] ".length)) as { route: string; user_ms: number; system_ms: number; wall_ms: number };
};

describe("withCpuTiming", () => {
  it("returns the handler's result untouched and logs ONE line with the route, CPU and wall milliseconds", async () => {
    const handler = vi.fn(async (a: number, b: number) => a + b);
    const wrapped = withCpuTiming("cron/example", handler);
    expect(await wrapped(2, 3)).toBe(5);
    expect(handler).toHaveBeenCalledWith(2, 3);
    expect(logs.filter((l) => l.startsWith("[cpu] "))).toHaveLength(1);
    const rec = parse();
    expect(rec.route).toBe("cron/example");
    for (const k of ["user_ms", "system_ms", "wall_ms"] as const) {
      expect(typeof rec[k]).toBe("number");
      expect(rec[k]).toBeGreaterThanOrEqual(0);
    }
  });

  it("actually measures CPU: a busy loop reports more CPU than an idle wait (the check examines something)", async () => {
    await withCpuTiming("busy", async () => {
      const end = Date.now() + 60;
      while (Date.now() < end); // spin ~60 ms of CPU
    })();
    const busy = parse();
    logs.length = 0;
    await withCpuTiming("idle", async () => new Promise((r) => setTimeout(r, 60)))();
    const idle = parse();
    expect(busy.user_ms + busy.system_ms).toBeGreaterThan(30);
    expect(idle.user_ms + idle.system_ms).toBeLessThan(busy.user_ms + busy.system_ms);
    expect(idle.wall_ms).toBeGreaterThanOrEqual(50); // waiting is wall time, not CPU: the exact distinction Vercel bills on
  });

  it("logs and rethrows when the handler throws (a failing route still shows its cost)", async () => {
    await expect(withCpuTiming("boom", async () => { throw new Error("nope"); })()).rejects.toThrow("nope");
    expect(parse().route).toBe("boom");
  });

  it("withCpuTimingAsync times a background job (after()) the same way", async () => {
    await withCpuTimingAsync("canvas-sync:after", async () => undefined);
    expect(parse().route).toBe("canvas-sync:after");
  });

  it("a logging failure can never break the route", async () => {
    vi.spyOn(console, "log").mockImplementation(() => { throw new Error("log sink down"); });
    expect(await withCpuTiming("safe", async () => "ok")()).toBe("ok");
  });
});
