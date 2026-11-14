// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { ICS_AUTO_RECONCILE_INTERVAL_MS } from "@/lib/canvas/ics-auto-reconcile";

// Migration 285 guards two pg_cron jobs with SQL that mirrors what the routes select. The two TIME WINDOWS in that SQL are copies of
// constants in code; if the code changes one, the guard would either hide due work or never save a call. This pins them together.
const migration = readFileSync(join(process.cwd(), "supabase/migrations/285_cron_guards.sql"), "utf8");
const hourCompletionSource = readFileSync(join(process.cwd(), "lib/business/hour-completion.ts"), "utf8");

describe("migration 285 (cron guards) stays in step with the code it mirrors", () => {
  it("the calendar-feed cooldown in the guard equals ICS_AUTO_RECONCILE_INTERVAL_MS", () => {
    const hours = ICS_AUTO_RECONCILE_INTERVAL_MS / 3_600_000;
    expect(migration).toContain(`now() - interval '${hours} hours'`);
  });

  it("the hour-completion window in the guard equals HOUR_COMPLETION_MINUTES", () => {
    const m = hourCompletionSource.match(/const HOUR_COMPLETION_MINUTES = (\d+);/);
    expect(m, "HOUR_COMPLETION_MINUTES not found").not.toBeNull();
    expect(migration).toContain(`started_at <= now() - interval '${m![1]} minutes'`);
  });

  it("positive control: a different window is detected", () => {
    expect(migration).not.toContain("interval '61 minutes'");
  });

  it("refuses to patch text it does not recognise, and is idempotent (the two guards that make it safe to run twice)", () => {
    expect(migration).toContain("refusing to guess");
    expect(migration).toContain("guard already present");
    expect(migration).not.toMatch(/^\s*(begin|commit);/im);
  });
});
