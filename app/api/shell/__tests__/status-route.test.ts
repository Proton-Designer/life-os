// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getAuthedUserMock, getProfileMock, getNotificationsMock, getQueueMock, getTodayCountMock, deenMock } = vi.hoisted(() => ({
  getAuthedUserMock: vi.fn(),
  getProfileMock: vi.fn(),
  getNotificationsMock: vi.fn(),
  getQueueMock: vi.fn(),
  getTodayCountMock: vi.fn(),
  deenMock: vi.fn(),
}));

vi.mock("@/lib/supabase/auth", () => ({ getAuthedUser: getAuthedUserMock, getProfile: getProfileMock }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ tag: "supabase" }) }));
vi.mock("@/lib/notifications/get-notifications", () => ({ getNotifications: getNotificationsMock }));
vi.mock("@/lib/checkins/get-allocation-queue", () => ({ getPendingAllocationQueue: getQueueMock }));
vi.mock("@/lib/distractions/queries", () => ({ getTodayDistractionCount: getTodayCountMock, getSessionDistractionCount: vi.fn() }));
vi.mock("@/lib/deen/deen-mode-guard", () => ({ isDeenModeOnForRequest: deenMock }));

import { GET } from "../status/route";

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  getAuthedUserMock.mockResolvedValue({ id: "user-1", email: "a@b.c" });
  getProfileMock.mockResolvedValue({ timezone: "America/Chicago" });
  deenMock.mockResolvedValue(false);
  getNotificationsMock.mockResolvedValue([{ id: "n1" }]);
  getQueueMock.mockResolvedValue({ items: [], timezone: "UTC" });
  getTodayCountMock.mockResolvedValue(3);
});

describe("GET /api/shell/status (the bell, the distraction pill and the check-in queue in ONE request)", () => {
  it("returns all three slices for the signed-in user, never cached", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ notifications: [{ id: "n1" }], distractionCount: 3, allocationQueue: { items: [], timezone: "UTC" } });
    expect(getNotificationsMock).toHaveBeenCalledWith("user-1", expect.any(Date));
    expect(getQueueMock).toHaveBeenCalledWith("user-1", expect.any(Date));
  });

  it("one slice failing does not take the others down: it comes back null so the client keeps its last-known value", async () => {
    getQueueMock.mockRejectedValue(new Error("boom"));
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ notifications: [{ id: "n1" }], distractionCount: 3, allocationQueue: null });
  });

  it("401 for an unauthenticated caller, and no reader runs", async () => {
    getAuthedUserMock.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(getNotificationsMock).not.toHaveBeenCalled();
    expect(getQueueMock).not.toHaveBeenCalled();
    expect(getTodayCountMock).not.toHaveBeenCalled();
  });
});
