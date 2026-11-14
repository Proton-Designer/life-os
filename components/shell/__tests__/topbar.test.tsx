import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, beforeEach } from "vitest";

// Topbar itself no longer reads the route (title moved to PageHeader) and,
// since batch 3 item 2 removed its hamburger drawer, no longer renders
// SidebarNav either — kept only because CalendarDialogTrigger's subtree
// still expects next/navigation to be mockable.
const { getWeekCalendarFetchMock } = vi.hoisted(() => ({ getWeekCalendarFetchMock: vi.fn() }));
// NAV-02: the shell polls are fetches (lib/client/shell-fetch.ts), not Server Actions; route them to the same fakes.
vi.mock("@/lib/client/shell-fetch", () => ({
  shellFetch: async function shellFetch(path: string): Promise<unknown> {
    // The three polls now share ONE request (/api/shell/status); compose it from the same per-slice fakes.
    if (path.startsWith("/api/shell/status")) {
      return {
        notifications: await shellFetch("/api/shell/notifications"),
        distractionCount: await shellFetch("/api/shell/distraction-count"),
        allocationQueue: await shellFetch("/api/shell/allocation-queue"),
      };
    }
    if (path.startsWith("/api/shell/allocation-queue")) return getAllocationQueueForNowMock();
    if (path.startsWith("/api/shell/notifications")) return getNotificationsForNowMock();
    if (path.startsWith("/api/shell/distraction-count")) return getTodayDistractionCountForNowMock();
    if (path.startsWith("/api/shell/week-calendar")) return getWeekCalendarFetchMock();
    throw new Error(`unmocked shell fetch: ${path}`);
  },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/deen",
}));

const { signOutMock, getNotificationsForNowMock } = vi.hoisted(() => ({
  signOutMock: vi.fn(),
  getNotificationsForNowMock: vi.fn(),
}));
vi.mock("@/app/(app)/actions", () => ({
  signOut: signOutMock,
}));

const { getAllocationQueueForNowMock } = vi.hoisted(() => ({ getAllocationQueueForNowMock: vi.fn() }));
vi.mock("@/app/(app)/checkin/allocation-actions", () => ({
  saveAllocationCheckin: vi.fn(),
}));

// #50: Topbar polls getTodayDistractionCountForNow directly (same idiom as
// getNotificationsForNow above) for its live badge on the Distractions
// button. DistractionCaptureDialog (also rendered by Topbar) imports the
// other three exports of this module — all stubbed here for the same
// no-real-Supabase reason as every other mock in this file, since mocking
// the module replaces every export, not just the one under test.
const { getTodayDistractionCountForNowMock } = vi.hoisted(() => ({ getTodayDistractionCountForNowMock: vi.fn() }));
vi.mock("@/app/(app)/distractions/actions", () => ({
  listTriggersForDomain: vi.fn(async () => []),
  listTopTriggersForQuickLog: vi.fn(async () => []),
  logDistraction: vi.fn(async () => {}),
  createTriggerAndLog: vi.fn(async () => {}),
}));

// DistractionCaptureDialog (rendered by Topbar) now reads useLockInOverlay()
// to infer its domain from an active session (2026-09-10), so Topbar needs
// a real LockInOverlayProvider ancestor — same pattern as
// checkin-toast.test.tsx and distraction-capture-dialog.test.tsx. That
// provider itself imports these actions directly; mocked for the same
// no-real-Supabase reason as everything else in this file.
vi.mock("@/app/(app)/business/actions", () => ({
  startWorkSession: vi.fn(),
  endWorkSession: vi.fn(),
  toggleSessionObjective: vi.fn(),
  getActiveSessionDetail: vi.fn(async () => null),
}));

// Real next/link never forwards `prefetch` to the DOM (destructured out,
// consumed internally), so intercept it before Link eats it. Mirrors real
// rendering for every other prop this file's other assertions rely on.
vi.mock("next/link", async () => {
  const React = await import("react");
  return {
    default: React.forwardRef(function MockLink(
      { href, prefetch, children, ...rest }: React.ComponentPropsWithoutRef<"a"> & { prefetch?: unknown },
      ref: React.Ref<HTMLAnchorElement>
    ) {
      return (
        <a ref={ref} href={href} data-prefetch={String(prefetch)} {...rest}>
          {children}
        </a>
      );
    }),
    useLinkStatus: () => ({ pending: false }),
  };
});

import { Topbar } from "../topbar";
import { AllocationQueueProvider } from "@/lib/checkins/allocation-queue-context";
import { LockInOverlayProvider } from "@/components/business/lock-in-overlay-context";

const ACCOUNT = { displayName: "Ayman", email: "ayman@example.com" };

function renderTopbar(props: Partial<React.ComponentProps<typeof Topbar>> = {}) {
  return render(
    <LockInOverlayProvider initialSession={null}>
      <AllocationQueueProvider>
        <Topbar
          account={ACCOUNT}
          dateLabel="Fri, Aug 15"
          nowIso="2026-08-15T18:00:00.000-05:00"
          timezone="America/Chicago"
          onSaveDeen={async () => {}}
          onSaveBusiness={async () => {}}
          {...props}
        />
      </AllocationQueueProvider>
    </LockInOverlayProvider>
  );
}

describe("Topbar", () => {
  beforeEach(() => {
    getAllocationQueueForNowMock.mockResolvedValue({ items: [], unknownCount: 0, timezone: "UTC" });
    getNotificationsForNowMock.mockResolvedValue([]);
    getTodayDistractionCountForNowMock.mockReset().mockResolvedValue(0);
    getWeekCalendarFetchMock.mockReset().mockResolvedValue({ items: [], undatedDeadlines: [], deen: null, business: null, deenMode: true });
  });

  it("does not render a page title — PageHeader owns it, to avoid rendering it twice", () => {
    renderTopbar();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("shows the Life OS wordmark (visible only below lg, where the sidebar's own logo is hidden)", () => {
    renderTopbar();
    expect(screen.getByRole("link", { name: /life os/i })).toHaveAttribute("href", "/");
  });

  it("shows today's date", () => {
    renderTopbar();
    expect(screen.getByText("Fri, Aug 15")).toBeInTheDocument();
  });

  it("has no search field — deliberately rejected per spec", () => {
    renderTopbar();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  // Batch 3, item 2: the hamburger drawer is gone — mobile navigation now
  // lives entirely in MobileIsland at the bottom, so there is no menu
  // trigger, no drawer dialog, and no account trigger here at all (sign-out
  // moved to Settings' Security panel, see settings-form.test.tsx).
  it("renders no menu button and no drawer — mobile nav lives in MobileIsland now", () => {
    renderTopbar();
    expect(screen.queryByRole("button", { name: /open menu/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /life os/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /account menu/i })).not.toBeInTheDocument();
  });

  it("shows a calendar button (opening a popup, not a navigation) in place of the account icon at the top right", () => {
    renderTopbar();
    expect(screen.getByRole("button", { name: /open calendar/i })).toBeInTheDocument();
  });

  it("prefetches calendar data shortly after mount (idle callback) and paints it instantly on open, still revalidating behind it", async () => {
    // 2026-08-26 (Opus Lead, C1 perf fix): CalendarDialogTrigger no longer
    // waits for a click to fetch — an idle-time prefetch after mount warms
    // its module-scope cache so an open with no preceding hover (touch,
    // keyboard) isn't a cold fetch either. Every open still revalidates
    // behind whatever's cached (stale-while-revalidate, load-bearing for
    // correctness — schedule/goal data can change from other screens
    // between opens), so a click after the prefetch triggers one more call,
    // not zero.
    const getWeekCalendar = getWeekCalendarFetchMock.mockImplementation(async () => ({ items: [], undatedDeadlines: [], deen: null, business: null, deenMode: true }));
    const user = userEvent.setup();
    renderTopbar();

    await waitFor(() => expect(getWeekCalendar).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("button", { name: /open calendar/i }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    // Painted from the prefetch — no spinner despite the revalidation below.
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
    await waitFor(() => expect(getWeekCalendar).toHaveBeenCalledTimes(2));
  });

  it("shows the distraction quick-log button in the topbar", () => {
    // P3-02: visible label is now "+1"; accessible name is "Log a
    // distraction" (aria-label overrides text content for getByRole).
    renderTopbar();
    expect(screen.getByRole("button", { name: "Log a distraction" })).toBeInTheDocument();
  });

  // #50: the top bar's Distractions control used to render with no
  // indication anything had been logged today — getTodayDistractionCount()
  // already existed and was already shown on Home's Focus panel, just never
  // surfaced here. This is the regression test: it fails if the badge is
  // removed, or if it stops polling getTodayDistractionCountForNow.
  it("shows a live distraction count badge once today's count is fetched — regression test for #50", async () => {
    getTodayDistractionCountForNowMock.mockResolvedValue(3);
    renderTopbar();
    expect(await screen.findByText("3")).toBeInTheDocument();
    expect(getTodayDistractionCountForNowMock).toHaveBeenCalled();
  });

  it("shows no distraction count badge when nothing has been logged today", async () => {
    getTodayDistractionCountForNowMock.mockResolvedValue(0);
    renderTopbar();
    await waitFor(() => expect(getTodayDistractionCountForNowMock).toHaveBeenCalled());
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  // Fake timers here (not just nowIso) because Topbar's mount effect
  // immediately re-ticks `now` to the real wall clock (staleTimes-cache
  // correction, see the component's own comment) — without pinning the
  // system clock too, that tick would overwrite the seeded time with
  // whatever real time the test actually runs at.
  it("hides the evening-close moon link before 9pm local", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-15T20:59:00.000-05:00"));
    try {
      renderTopbar({ nowIso: "2026-08-15T20:59:00.000-05:00", timezone: "America/Chicago" });
      expect(screen.queryByRole("link", { name: "Evening close" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Review" })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  // IA-P1b: the Review popup was removed; from 9pm a plain moon LINK to /close replaces it.
  it("shows a moon link to /close once local time is past 9pm, and no Review popup button", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-15T21:00:00.000-05:00"));
    try {
      renderTopbar({ nowIso: "2026-08-15T21:00:00.000-05:00", timezone: "America/Chicago" });
      expect(screen.getByRole("link", { name: "Evening close" })).toHaveAttribute("href", "/close");
      expect(screen.queryByRole("button", { name: "Review" })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  // IA-P4b: the moon link follows the wind-down plan (same instant as Home's Close-the-day card).
  it("with a wind-down plan starting 22:15 the moon link is absent at 21:30 and present at 22:15 (positive control: default 21:00 shows it at 21:30)", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-08-15T21:30:00.000-05:00"));
      const { unmount } = renderTopbar({ nowIso: "2026-08-15T21:30:00.000-05:00", timezone: "America/Chicago", windDownStart: "22:15" });
      expect(screen.queryByRole("link", { name: "Evening close" })).not.toBeInTheDocument();
      unmount();
      const second = renderTopbar({ nowIso: "2026-08-15T21:30:00.000-05:00", timezone: "America/Chicago" });
      expect(screen.getByRole("link", { name: "Evening close" })).toBeInTheDocument();
      second.unmount();
    } finally {
      vi.useRealTimers();
    }
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-08-15T22:15:00.000-05:00"));
      renderTopbar({ nowIso: "2026-08-15T22:15:00.000-05:00", timezone: "America/Chicago", windDownStart: "22:15" });
      expect(screen.getByRole("link", { name: "Evening close" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("prefetches its own cross-screen links (navigation-prefetch-fix, Part A)", () => {
    renderTopbar();
    expect(screen.getByRole("link", { name: /life os/i })).toHaveAttribute("data-prefetch", "true");
  });

  it("shows a notification count badge when items are pending, and routes to the right screen section", async () => {
    getNotificationsForNowMock.mockResolvedValue([
      { id: "prayer-fajr", domain: "deen", title: "Fajr", body: "Prayer window is open", href: "/deen#prayers", dueAt: null },
    ]);
    const user = userEvent.setup();
    renderTopbar();
    expect(await screen.findByRole("button", { name: "1 notification" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "1 notification" }));
    expect(await screen.findByRole("link", { name: /Fajr/ })).toHaveAttribute("href", "/deen#prayers");
  });

  it("shows no notification badge when nothing is pending", async () => {
    renderTopbar();
    expect(await screen.findByRole("button", { name: "No notifications" })).toBeInTheDocument();
  });

  // CheckinQueueBadge (a separate topbar indicator) is gone as of
  // 2026-08-20 (Opus Lead) — it was the ONLY entry point to the check-in
  // sheet and rendered null at count 0, so with the 30-minute answer
  // window it was on screen ~25% of the day. The queue is folded into the
  // bell instead, sorted first, so the bell is now the single persistent
  // "something's pending" surface.
  it("folds pending allocation check-ins into the bell, sorted first, and opens the sheet in place (no route change)", async () => {
    getAllocationQueueForNowMock.mockResolvedValue({
      items: [
        {
          windowStartIso: "2026-08-19T13:00:00.000Z",
          windowEndIso: "2026-08-19T15:00:00.000Z",
          prefill: { deen: 0, business: 0, school: 0, fitness: 0, co_op: 0 },
        },
      ],
      unknownCount: 0,
      timezone: "America/Chicago",
    });
    getNotificationsForNowMock.mockResolvedValue([
      { id: "prayer-fajr", domain: "deen", title: "Fajr", body: "Prayer window is open", href: "/deen#prayers", dueAt: null },
    ]);
    const user = userEvent.setup();
    renderTopbar();

    // Count is checkin (1) + domain notification (1) = 2, not counted separately.
    const bellButton = await screen.findByRole("button", { name: "2 notifications" });
    expect(screen.queryByRole("button", { name: /waiting/ })).not.toBeInTheDocument();

    await user.click(bellButton);
    const checkinItem = await screen.findByRole("button", { name: /Check-in/ });
    const fajrItem = screen.getByRole("link", { name: /Fajr/ });
    // Sorted first: the check-in button precedes the Fajr link in the DOM.
    expect(checkinItem.compareDocumentPosition(fajrItem) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Tapping it opens the sheet in place — no navigation, no /checkin route.
    await user.click(checkinItem);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(); // AllocationCheckinGate isn't mounted in this tree
    expect(window.location.pathname).not.toBe("/checkin");
  });

  it("shows no notification badge when nothing is pending, checkins included", async () => {
    renderTopbar();
    expect(await screen.findByRole("button", { name: "No notifications" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /waiting/ })).not.toBeInTheDocument();
  });
});
