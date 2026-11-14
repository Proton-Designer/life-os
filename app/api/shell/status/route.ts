import { shellRead } from "@/lib/api/shell-read";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/supabase/auth";
import { localDateString } from "@/lib/date-utils";
import { isDeenModeOnForRequest } from "@/lib/deen/deen-mode-guard";
import { getTodayDistractionCount } from "@/lib/distractions/queries";
import { getNotifications } from "@/lib/notifications/get-notifications";
import { getPendingAllocationQueue } from "@/lib/checkins/get-allocation-queue";

import { withCpuTiming } from "@/lib/observability/cpu-timing";
export const dynamic = "force-dynamic";

/**
 * CPU: the app shell used to poll /api/shell/notifications, /distraction-count and /allocation-queue separately, once a minute each. Each
 * request pays its own proxy pass, auth check and function invocation. This answers all three in ONE request (lib/client/shell-status.ts is
 * the single client poll), with the same readers, the same auth and the same RLS as the three routes it replaces (they stay for other callers).
 *
 * A failing slice comes back `null`, never an error for the whole response: the client keeps that slice's last-known value, exactly as it did
 * when each poll failed on its own.
 */
async function handle() {
  return shellRead(async (userId) => {
    const now = new Date();
    const [notifications, distractionCount, allocationQueue] = await Promise.allSettled([
      getNotifications(userId, now),
      (async () => {
        const supabase = await createClient();
        const timezone = (await getProfile())?.timezone ?? "UTC";
        return getTodayDistractionCount(supabase, userId, localDateString(now, timezone), await isDeenModeOnForRequest());
      })(),
      getPendingAllocationQueue(userId, now),
    ]);
    const slice = <T>(r: PromiseSettledResult<T>, name: string): T | null => {
      if (r.status === "fulfilled") return r.value;
      console.error(`[shell-status] ${name}`, r.reason);
      return null;
    };
    return {
      notifications: slice(notifications, "notifications"),
      distractionCount: slice(distractionCount, "distractionCount"),
      allocationQueue: slice(allocationQueue, "allocationQueue"),
    };
  });
}

export const GET = withCpuTiming("shell/status", handle);
