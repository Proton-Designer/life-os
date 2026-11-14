/**
 * Per-route CPU measurement. Vercel bills ACTIVE CPU (time on the CPU, not time waiting on a database or a network call), and the app had
 * no way to see which routes spend it. This wraps a handler and logs ONE line per call:
 *
 *   [cpu] {"route":"cron/scheduled-actions","user_ms":12.4,"system_ms":3.1,"wall_ms":210.7}
 *
 * user_ms + system_ms is the CPU the process spent during the call; wall_ms is the elapsed time. A route that is slow but cheap shows a big
 * wall_ms and a small CPU, which is exactly the distinction the bill is made on. Filter runtime logs for "[cpu]" and sum by route.
 *
 * Approximate by design: Fluid compute runs concurrent requests in one process, and process.cpuUsage() is per process, so a call that
 * overlaps another is charged for both. Good enough to RANK routes (the point); not an invoice. Logging can never break a route: a failing
 * logger is swallowed, and an error from the handler is logged and rethrown unchanged.
 */
function emit(route: string, cpuStart: NodeJS.CpuUsage, wallStart: number): void {
  try {
    const cpu = process.cpuUsage(cpuStart);
    const rec = {
      route,
      user_ms: Math.round(cpu.user / 100) / 10,
      system_ms: Math.round(cpu.system / 100) / 10,
      wall_ms: Math.round((performance.now() - wallStart) * 10) / 10,
    };
    console.log(`[cpu] ${JSON.stringify(rec)}`);
  } catch {
    // Observability must never take a route down.
  }
}

export function withCpuTiming<A extends unknown[], R>(route: string, handler: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return async (...args: A) => {
    const cpuStart = process.cpuUsage();
    const wallStart = performance.now();
    try {
      return await handler(...args);
    } finally {
      emit(route, cpuStart, wallStart);
    }
  };
}

/** Times a background job (e.g. the callback given to after()), which runs after the response and still bills CPU. */
export function withCpuTimingAsync<R>(route: string, job: () => Promise<R>): Promise<R> {
  return withCpuTiming(route, job)();
}
