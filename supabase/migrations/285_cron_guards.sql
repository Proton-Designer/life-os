-- Cron guards: only call the app when there is work. Written 2026-11-14, NOT yet applied.
--
-- WHY: Vercel's free plan includes about 4 hours of Active CPU a month and this app used it up (the team was suspended 2026-11-13).
-- pg_cron posts to the app on a schedule whether or not there is anything to do. These two jobs are now a no-op in SQL (no request at
-- all) when there is nothing for the route to process, and behave exactly as before the moment there is.
--
-- WHAT IS GUARDED, and the exact predicate (each mirrors what the route's own code selects, so a guard can never hide work):
--   mcp-scheduled-actions-every-5min -> /api/cron/scheduled-actions runs THREE processors, so the guard is the OR of all three:
--     lib/mcp/scheduler-runner.ts      active mcp_scheduled_actions with next_run_at <= now()
--     lib/business/hour-completion.ts  open counting work_sessions not yet notified, started >= 60 minutes ago (HOUR_COMPLETION_MINUTES)
--     lib/mcp/webhook-dispatch.ts      pending mcp_webhook_deliveries with next_attempt_at <= now()
--   dispatch-notifications-every-15min, the canvas-sync statement only -> /api/cron/canvas-sync has two paths:
--     the token sync: a canvas_connections row with token_status = 'ok' that has a mapped course (getEligibleUsers)
--     the calendar-feed pass: a feed URL whose last_ics_reconcile_at is null or older than 6 hours (ICS_AUTO_RECONCILE_INTERVAL_MS)
--
-- NOT GUARDED (deliberately): the other six heartbeat routes (daily-due-card, nightly-morning-brief, sleep-reminder, weekly-synthesis,
-- practice-test-assembly, lecture-transcription) decide by each person's LOCAL time window or by an RPC claim; copying that into SQL would
-- risk the UTC-vs-local rollover bug class. The ingestion driver has its own heartbeat contract (upload gate) and gets its own migration.
--
-- HOW: cron.alter_job with the live command text patched by replace(). It refuses (raises) if the expected text is not found, so it can
-- never silently do nothing, and it is idempotent (a second run finds the guard already there and does nothing).
-- No begin;/commit; -- the runner owns the transaction.

do $$
declare
  v_job bigint;
  v_cmd text;
  v_new text;
  v_old constant text := $old$    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/canvas-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mcp_cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;$old$;
  v_replacement constant text := $new$    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/canvas-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mcp_cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id
  where exists (select 1 from public.canvas_connections c where c.token_status = 'ok'
                  and exists (select 1 from public.canvas_course_mappings m where m.user_id = c.user_id and m.class_id is not null))
     or exists (select 1 from public.canvas_connections c where c.encrypted_ics_feed_url is not null
                  and (c.last_ics_reconcile_at is null or c.last_ics_reconcile_at < now() - interval '6 hours'));$new$;
begin
  select jobid, command into v_job, v_cmd from cron.job where jobname = 'dispatch-notifications-every-15min';
  if v_job is null then raise exception 'cron job dispatch-notifications-every-15min not found'; end if;
  if position(v_replacement in v_cmd) > 0 then
    raise notice 'canvas-sync guard already present; nothing to do';
  else
    if position(v_old in v_cmd) = 0 then raise exception 'canvas-sync statement not found in the live heartbeat command (it changed); refusing to guess'; end if;
    v_new := replace(v_cmd, v_old, v_replacement);
    if v_new = v_cmd then raise exception 'guard replacement changed nothing'; end if;
    perform cron.alter_job(job_id := v_job, command := v_new);
  end if;
end
$$;

do $$
declare
  v_job bigint;
  v_cmd text;
  v_new constant text := $new$  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/scheduled-actions',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mcp_cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id
  where exists (select 1 from public.mcp_scheduled_actions where status = 'active' and next_run_at <= now())
     or exists (select 1 from public.work_sessions where counts_toward_hours and ended_at is null and hour_notified_at is null and started_at <= now() - interval '60 minutes')
     or exists (select 1 from public.mcp_webhook_deliveries where status = 'pending' and next_attempt_at <= now());$new$;
begin
  select jobid, command into v_job, v_cmd from cron.job where jobname = 'mcp-scheduled-actions-every-5min';
  if v_job is null then raise exception 'cron job mcp-scheduled-actions-every-5min not found'; end if;
  if position('/api/cron/scheduled-actions' in v_cmd) = 0 then raise exception 'scheduled-actions job no longer posts to /api/cron/scheduled-actions; refusing to guess'; end if;
  if v_cmd is distinct from v_new then
    perform cron.alter_job(job_id := v_job, command := v_new);
  end if;
end
$$;
