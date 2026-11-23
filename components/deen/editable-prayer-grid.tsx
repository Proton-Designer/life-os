"use client";

import { useState } from "react";
import { markPrayer } from "@/app/(app)/deen/actions";
import { useScheduleRefresh } from "@/components/deen/use-optimistic-item";
import {
  ConsistencyGrid,
  type ConsistencyRow,
  type ConsistencyStatusStyle,
} from "@/components/charts/consistency-grid";

type Logged = "on_time" | "qada" | "missed";
type PrayerName = "fajr" | "dhuhr" | "asr" | "maghrib" | "isha";

/** Tap order: anything not on-time -> on-time -> qada -> missed -> on-time. */
export function nextPrayerStatus(current: string): Logged {
  if (current === "on_time") return "qada";
  if (current === "qada") return "missed";
  return "on_time";
}

/** The prayer consistency grid with tappable squares (optimistic, reverts on failure). */
export function EditablePrayerGrid({
  rows,
  statusStyle,
  todayStr,
}: {
  rows: ConsistencyRow[];
  statusStyle: Record<string, ConsistencyStatusStyle>;
  todayStr?: string;
}) {
  const [overrides, setOverrides] = useState<Record<string, Logged>>({});
  const scheduleRefresh = useScheduleRefresh();

  const shown = rows.map((r) => ({
    ...r,
    cells: r.cells.map((c) => {
      const o = r.id ? overrides[`${r.id}:${c.date}`] : undefined;
      return o ? { date: c.date, status: o } : c;
    }),
  }));

  function onCellClick(row: ConsistencyRow, cell: { date: string; status: string }) {
    if (!row.id || (todayStr && cell.date > todayStr)) return;
    const key = `${row.id}:${cell.date}`;
    const prev = overrides[key];
    const next = nextPrayerStatus(cell.status);
    setOverrides((o) => ({ ...o, [key]: next }));
    markPrayer(cell.date, row.id as PrayerName, next)
      .then(() => scheduleRefresh())
      .catch(() =>
        setOverrides((o) => {
          const copy = { ...o };
          if (prev) copy[key] = prev;
          else delete copy[key];
          return copy;
        }),
      );
  }

  return <ConsistencyGrid rows={shown} statusStyle={statusStyle} showDateLabels onCellClick={onCellClick} />;
}
