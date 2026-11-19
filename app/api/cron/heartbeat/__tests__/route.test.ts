import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
let failing: string | null = null;
function dispatcher(name: string, result: unknown = { sent: 0 }) {
  return vi.fn(async () => {
    calls.push(name);
    if (failing === name) throw new Error(`${name} blew up`);
    return result;
  });
}

vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => ({}) }));
vi.mock("@/lib/notifications/due-card-notification", () => ({ dispatchDueCardNotifications: dispatcher("dueCard") }));
vi.mock("@/lib/ai/morning-brief", () => ({ dispatchNightlyMorningBriefs: dispatcher("morningBrief") }));
vi.mock("@/lib/notifications/sleep-reminder", () => ({ dispatchSleepReminders: dispatcher("sleepReminder") }));
vi.mock("@/lib/weekly-review/weekly-narrative", () => ({ dispatchCollegeOsWeeklyNarratives: dispatcher("weeklyNarratives") }));
vi.mock("@/lib/self-mastery/weekly-retention-recap", () => ({ dispatchUlmWeeklyRecaps: dispatcher("weeklyRecaps") }));
vi.mock("@/lib/school/practice-test", () => ({ dispatchPracticeTestAssembly: dispatcher("practiceTest") }));

import { POST } from "../route";

const req = (token?: string) =>
  new Request("http://x/api/cron/heartbeat", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} });

describe("POST /api/cron/heartbeat (the five time-window dispatchers in ONE request)", () => {
  beforeEach(() => {
    calls.length = 0;
    failing = null;
    process.env.CRON_SECRET = "s3cret";
  });

  it("fails closed when the secret is unset, and rejects a wrong or missing token, running nothing", async () => {
    delete process.env.CRON_SECRET;
    expect((await POST(req("s3cret"))).status).toBe(503);
    process.env.CRON_SECRET = "s3cret";
    expect((await POST(req("nope"))).status).toBe(401);
    expect((await POST(req())).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("runs every dispatcher the five separate routes ran", async () => {
    const res = await POST(req("s3cret"));
    expect(res.status).toBe(200);
    expect([...calls].sort()).toEqual(["dueCard", "morningBrief", "practiceTest", "sleepReminder", "weeklyNarratives", "weeklyRecaps"]);
    const body = await res.json();
    expect(Object.keys(body.results).sort()).toEqual(["dueCard", "morningBrief", "practiceTest", "sleepReminder", "weeklyNarratives", "weeklyRecaps"]);
  });

  it("one dispatcher throwing does not stop the others, and is reported as a failure", async () => {
    failing = "morningBrief";
    const res = await POST(req("s3cret"));
    expect([...calls].sort()).toEqual(["dueCard", "morningBrief", "practiceTest", "sleepReminder", "weeklyNarratives", "weeklyRecaps"]);
    const body = await res.json();
    expect(body.results.morningBrief).toEqual({ ok: false, error: "morningBrief blew up" });
    expect(body.results.dueCard.ok).toBe(true);
    expect(res.status).toBe(500); // a failure must not look like success to pg_net / the logs
  });
});
