// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ConsistencyGrid } from "../consistency-grid";
import { nextPrayerStatus } from "@/components/deen/editable-prayer-grid";

const style = { done: { colorVar: "--accent-business", treatment: "solid" as const, label: "Done" } };

describe("ConsistencyGrid onCellClick", () => {
  it("calls back with the row and cell; not_tracked cells stay inert", () => {
    const onCellClick = vi.fn();
    render(
      <ConsistencyGrid
        statusStyle={style}
        onCellClick={onCellClick}
        rows={[{ label: "H", id: "h1", cells: [{ date: "2026-11-01", status: "not_tracked" }, { date: "2026-11-02", status: "done" }] }]}
      />,
    );
    fireEvent.click(screen.getByLabelText("H, 2026-11-01: not_tracked"));
    expect(onCellClick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("H, 2026-11-02: Done"));
    expect(onCellClick).toHaveBeenCalledWith(expect.objectContaining({ id: "h1" }), { date: "2026-11-02", status: "done" });
  });
});

describe("nextPrayerStatus", () => {
  it("cycles on_time -> qada -> missed -> on_time; unlogged -> on_time", () => {
    expect(nextPrayerStatus("on_time")).toBe("qada");
    expect(nextPrayerStatus("qada")).toBe("missed");
    expect(nextPrayerStatus("missed")).toBe("on_time");
    expect(nextPrayerStatus("pending")).toBe("on_time");
  });
});
