-- Fewer cron requests to the app. Written 2026-11-19.
--
-- WHY: Vercel's free plan includes ~4 Active-CPU hours a month and this app is still on pace to use it all (38 min in the first
-- six days on the new account, with only ONE of 45 accounts active). Two schedules call the app far more often than there is work:
--
--  1. self-mastery-ingestion-driver-every-1min posted to /api/self-mastery/ingestion/step 1,440 times a day, and an empty tick still
--     runs a heartbeat write, three housekeeping sweeps and a claim. It now posts only when a job can be claimed, plus every 10th
--     minute (a liveness ping that also runs the sweeps). A new job is claimable within a minute of being enqueued, so the guard
--     fires within a minute of an upload; an agent result un-parks a job (migration 281), which makes it claimable again, so the guard
--     fires then too. The upload gate's staleness window goes 5 -> 25 minutes in code (lib/self-mastery/ingestion-availability.ts).
--
--  2. dispatch-notifications-every-15min posted to FIVE separate routes (daily-due-card, nightly-morning-brief, sleep-reminder,
--     weekly-synthesis, practice-test-assembly): five invocations and, after 15 idle minutes, five cold starts. They are now one request
--     to /api/cron/heartbeat, which runs the same six dispatchers one after another. Their per-person local-time windows are untouched.
--
-- Predicate for (1) = the claim in claim_ingestion_job() (109/281) without the lease test (a leased job is still "open"; the step
-- no-ops on it, which only costs while a job is genuinely running):
--     cursor_attempt < max_attempts and stage not in ('done','failed') and waiting_on_agent_since is null
-- Sweeps (stuck books, storage deletions, agent-job leases) run on the 10-minute ping; their timeouts are 10 min / 1 h, so they were
-- never sub-minute work.
--
-- HOW: cron.alter_job with the live command text patched. Refuses (raises) if the text it expects is not there, idempotent.
-- No begin;/commit; -- the runner owns the transaction. DEPLOY THE CODE FIRST (the route, and the 25-minute window).

do $$
declare
  v_job bigint;
  v_cmd text;
  v_new text;
  v_route text;
  v_pat text;
  v_ingest_old constant text := $old$select net.http_post(url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/self-mastery/ingestion/step', headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'self_mastery_ingestion_secret')), body := '{}'::jsonb, timeout_milliseconds := 290000) as request_id;$old$;
  v_ingest_new constant text := $new$select net.http_post(url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/self-mastery/ingestion/step', headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'self_mastery_ingestion_secret')), body := '{}'::jsonb, timeout_milliseconds := 290000) as request_id
where extract(minute from now())::int % 10 = 0
   or exists (select 1 from public.ingestion_jobs j
               where j.cursor_attempt < j.max_attempts
                 and j.stage not in ('done', 'failed')
                 and j.waiting_on_agent_since is null);$new$;
  v_heartbeat constant text := $hb$select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/heartbeat',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mcp_cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;$hb$;
  v_merged text[] := array['daily-due-card', 'nightly-morning-brief', 'sleep-reminder', 'weekly-synthesis', 'practice-test-assembly'];
begin
  -- 1. the ingestion driver
  select jobid, command into v_job, v_cmd from cron.job where jobname = 'self-mastery-ingestion-driver-every-1min';
  if v_job is null then raise exception 'cron job self-mastery-ingestion-driver-every-1min not found'; end if;
  if position(v_ingest_new in v_cmd) > 0 then
    raise notice 'ingestion guard already present; nothing to do';
  else
    if position(v_ingest_old in v_cmd) = 0 then raise exception 'ingestion driver statement not found in the live command (it changed); refusing to guess'; end if;
    perform cron.alter_job(job_id := v_job, command := replace(v_cmd, v_ingest_old, v_ingest_new));
  end if;

  -- 2. the 15-minute heartbeat: five posts -> one
  select jobid, command into v_job, v_cmd from cron.job where jobname = 'dispatch-notifications-every-15min';
  if v_job is null then raise exception 'cron job dispatch-notifications-every-15min not found'; end if;
  if position('/api/cron/heartbeat' in v_cmd) > 0 then
    raise notice 'merged heartbeat already present; nothing to do';
  else
    v_new := v_cmd;
    foreach v_route in array v_merged loop
      -- every quantifier non-greedy: Postgres gives the WHOLE pattern the greediness of its first quantifier
      v_pat := 'select net\.http_post\(\s*?url := \(select decrypted_secret from vault\.decrypted_secrets where name = ''app_url''\) \|\| ''/api/cron/' || v_route || ''',.*?\) as request_id;';
      if v_new !~ v_pat then raise exception 'post to /api/cron/% not found in the live heartbeat command; refusing to guess', v_route; end if;
      -- the first one (daily-due-card) becomes the single merged post; the rest are removed
      v_new := regexp_replace(v_new, v_pat, case when v_route = 'daily-due-card' then replace(v_heartbeat, '\', '\\') else '' end);
    end loop;
    if v_new = v_cmd then raise exception 'merge changed nothing'; end if;
    perform cron.alter_job(job_id := v_job, command := v_new);
  end if;
end
$$;
