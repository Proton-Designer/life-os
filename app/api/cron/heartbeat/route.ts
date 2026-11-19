import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { dispatchDueCardNotifications } from "@/lib/notifications/due-card-notification";
import { dispatchNightlyMorningBriefs } from "@/lib/ai/morning-brief";
import { dispatchSleepReminders } from "@/lib/notifications/sleep-reminder";
import { dispatchCollegeOsWeeklyNarratives } from "@/lib/weekly-review/weekly-narrative";
import { dispatchUlmWeeklyRecaps } from "@/lib/self-mastery/weekly-retention-recap";
import { dispatchPracticeTestAssembly } from "@/lib/school/practice-test";
import { withCpuTiming } from "@/lib/observability/cpu-timing";

/**
 * The 15-minute heartbeat's time-window dispatchers, in ONE request.
 *
 * WHY: pg_cron used to POST to five separate routes every 15 minutes (daily-due-card, nightly-morning-brief, sleep-reminder,
 * weekly-synthesis, practice-test-assembly). Each is its own serverless function, so each paid its own invocation and, after
 * 15 idle minutes, its own cold start. Vercel bills Active CPU (a free plan gets about 4 hours a month), and that start-up CPU
 * happens before any handler code runs. One request is one invocation and one start-up.
 *
 * WHAT IS UNCHANGED: each dispatcher is the same function the old route called, with the same arguments, and still decides by
 * each person's own local window and its own once-a-day log. The old routes stay (nothing else calls them any more, but they are
 * harmless and their tests still pin the dispatchers). They run one after another, not in parallel: the point is less CPU, not
 * lower latency, and a burst of parallel queries from one function would only raise the peak.
 *
 * A dispatcher that throws is recorded and does NOT stop the others; the response is then a 500, so a failure never reads as
 * success in the logs or in pg_net's response table. Auth is the same CRON_SECRET bearer as every other cron route.
 */
export const dynamic = "force-dynamic";

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };

async function attempt(job: () => Promise<unknown>): Promise<Outcome> {
  try {
    return { ok: true, value: await job() };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function handle(request: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ ok: false, reason: "not_configured" }, { status: 503 });
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!timingSafeEqual(token, expected)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const serviceClient = createServiceRoleClient();
  const now = new Date();
  const results = {
    dueCard: await attempt(() => dispatchDueCardNotifications(serviceClient, now)),
    morningBrief: await attempt(() => dispatchNightlyMorningBriefs(serviceClient, now)),
    sleepReminder: await attempt(() => dispatchSleepReminders(serviceClient, now)),
    weeklyNarratives: await attempt(() => dispatchCollegeOsWeeklyNarratives(serviceClient, now)),
    weeklyRecaps: await attempt(() => dispatchUlmWeeklyRecaps(serviceClient, now)),
    practiceTest: await attempt(() => dispatchPracticeTestAssembly(serviceClient, now)),
  };
  const failed = Object.entries(results).filter(([, r]) => !r.ok);
  for (const [name, r] of failed) console.error(`[heartbeat] ${name} failed:`, (r as { error: string }).error);
  return NextResponse.json({ success: failed.length === 0, at: now.toISOString(), results }, { status: failed.length === 0 ? 200 : 500 });
}

export const POST = withCpuTiming("cron/heartbeat", handle);
