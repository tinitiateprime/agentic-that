-- Daily account check. Once a day, for every connected account, the
-- Companion that holds it signs in with the saved session and opens the
-- post window the same way publishing does, then closes it. Nothing is
-- typed, attached or posted. A signed-out account or a changed app screen
-- shows up that day instead of when a real post fails. Needs Companion
-- 2.16.3; older Companions are never handed these jobs.

alter table public.jobs drop constraint if exists jobs_type_check;
alter table public.jobs add constraint jobs_type_check
  check (job_type in ('publish', 'scrape.instagram', 'scrape.facebook', 'collect.inbox', 'check.account'));

-- Queues at most one check per call (checks spread out instead of all at
-- once), for an account on this Companion not checked in the last 24 hours
-- and with nothing else waiting or running for it. Returns how many.
create or replace function private.queue_account_checks(p_workspace_id text, p_device_id text, p_device_version text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.social_accounts%rowtype;
  new_job_id text;
  inserted integer;
begin
  if not private.semver_at_least(p_device_version, '2.16.3') then
    return 0;
  end if;
  for account in
    select a.* from public.social_accounts a
     where a.workspace_id = p_workspace_id
       and a.enabled and a.credential_configured
       and a.platform in ('facebook', 'instagram', 'linkedin', 'x', 'youtube', 'reddit')
       and coalesce(a.metadata->>'executionEngine', '') <> 'api'
       and (a.companion_device_id is null or a.companion_device_id = p_device_id)
       and not exists (
         select 1 from public.jobs j
          where j.account_id = a.id and j.workspace_id = a.workspace_id
            and (
              (j.job_type = 'check.account' and j.created_at > now() - interval '24 hours')
              or j.status in ('queued', 'waiting_for_companion', 'claimed', 'running', 'opening_platform', 'uploading', 'publishing', 'cancel_requested')
            ))
     order by a.id
     for update of a skip locked
  loop
    new_job_id := 'checkjob_' || replace(gen_random_uuid()::text, '-', '');
    insert into public.jobs(id, workspace_id, job_type, platform, account_id, idempotency_key, priority, payload, max_attempts)
    values (
      new_job_id, account.workspace_id, 'check.account', account.platform, account.id,
      'account-check:' || account.id || ':' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD'),
      5,
      jsonb_build_object('source', 'account-check'),
      1)
    on conflict (workspace_id, idempotency_key) do nothing;
    get diagnostics inserted = row_count;
    continue when inserted = 0;
    insert into public.job_events(job_id, workspace_id, event_type, status, message)
    values (new_job_id, account.workspace_id, 'job.queued', 'queued', 'Daily account check.');
    return 1;
  end loop;
  return 0;
end
$$;

revoke all on function private.queue_account_checks(text, text, text) from public;

-- The Companion's job hand-out: as before, plus the account-check hook and
-- the rule that only Companion 2.16.3 or later receives account checks.
-- Generated from the live definition.
CREATE OR REPLACE FUNCTION public.companion_claim_jobs(p_token text, p_instance_id text, p_limit integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  device public.companion_devices%rowtype;
  claimed jsonb;
  maximum integer := greatest(1, least(coalesce(p_limit, 1), 5));
  minimum_version text;
begin
  select * into device from public.companion_devices
   where token_hash = private.companion_token_hash(p_token) and revoked_at is null
   for update;
  if not found then
    raise exception 'This Companion pairing is no longer valid.' using errcode = '28000';
  end if;
  if device.companion_instance_id <> left(trim(coalesce(p_instance_id, '')), 120) then
    raise exception 'This Companion token belongs to a different installation.' using errcode = '28000';
  end if;

  select value into minimum_version from public.job_control_settings where key = 'minimum_companion_version';
  if not private.semver_at_least(device.version, coalesce(minimum_version, '2.0.0')) then
    raise exception 'Update Companion to % or later to continue.', coalesce(minimum_version, '2.0.0') using errcode = '55000';
  end if;

  update public.companion_devices set status = 'online', last_seen_at = now(), updated_at = now()
   where id = device.id;

  with stale as (
    select id, workspace_id, status, final_action_started_at, attempt_count, max_attempts
      from public.jobs
     where workspace_id = device.workspace_id
       and lease_expires_at <= now()
       and status in ('claimed', 'running', 'opening_platform', 'uploading', 'publishing', 'cancel_requested')
     for update skip locked
  ), recovered as (
    update public.jobs j set
      status = case
        when stale.final_action_started_at is not null then 'uncertain'
        when stale.status = 'cancel_requested' then 'cancelled'
        when stale.attempt_count < stale.max_attempts then 'queued'
        else 'failed'
      end,
      message = case
        when stale.final_action_started_at is not null
          then 'Result is uncertain after Companion disconnected. Verify before retrying.'
        when stale.status = 'cancel_requested'
          then 'Cancelled after the Companion disconnected.'
        when stale.attempt_count < stale.max_attempts
          then 'Recovered after the previous Companion lease expired.'
        else 'The Companion stopped repeatedly before completing this job.'
      end,
      assigned_device_id = null, lease_expires_at = null,
      completed_at = case when stale.final_action_started_at is not null or stale.status = 'cancel_requested' or stale.attempt_count >= stale.max_attempts then now() else null end,
      updated_at = now()
    from stale where j.id = stale.id
    returning j.*
  )
  insert into public.job_results(job_id, workspace_id, outcome, result, error)
  select id, workspace_id,
         case when status = 'uncertain' then 'UNCERTAIN' when status = 'cancelled' then 'CANCELLED' else 'FAILED' end,
         '{}'::jsonb, jsonb_build_object('message', message, 'code', 'lease_expired')
    from recovered where status in ('uncertain', 'failed', 'cancelled')
  on conflict (job_id) do update set outcome = excluded.outcome, error = excluded.error, updated_at = now();

  update public.jobs j set status = 'reconnect_required', message = 'The saved social session needs reconnecting.', updated_at = now()
   where j.workspace_id = device.workspace_id and j.job_type = 'publish'
     and j.status in ('queued', 'waiting_for_companion')
     and exists (select 1 from public.social_accounts a where a.id = j.account_id and (not a.enabled or not a.credential_configured));

  -- Social Manager: queue today's automatic analytics updates (public post
  -- numbers for the company's own Instagram and Facebook) while this
  -- Companion is online. Never let it get in the way of handing out jobs.
  begin
    perform private.queue_social_analytics_syncs(device.workspace_id);
  exception when others then
    raise warning 'Social analytics updates were not queued: %', sqlerrm;
  end;

  -- Social Manager inbox: queue comment checks for accounts on this Companion.
  begin
    perform private.queue_social_inbox_collections(device.workspace_id, device.id, device.version);
  exception when others then
    raise warning 'Social inbox checks were not queued: %', sqlerrm;
  end;

  -- Daily account check: sign in and open the post window, post nothing.
  begin
    perform private.queue_account_checks(device.workspace_id, device.id, device.version);
  exception when others then
    raise warning 'Account checks were not queued: %', sqlerrm;
  end;

  with candidates as (
    select j.id
      from public.jobs j
     where j.workspace_id = device.workspace_id
       and j.status in ('queued', 'waiting_for_companion')
       and j.not_before <= now()
       and j.attempt_count < j.max_attempts
       -- Older Companions don't know inbox jobs; they must never receive one.
       and (j.job_type <> 'collect.inbox' or private.semver_at_least(device.version, private.social_inbox_min_version(j.platform)))
       -- Account checks need Companion 2.16.3.
       and (j.job_type <> 'check.account' or private.semver_at_least(device.version, '2.16.3'))
       and (
         j.account_id is null
         or exists (
           select 1 from public.social_accounts account
            where account.id = j.account_id
              and account.workspace_id = j.workspace_id
              and account.enabled
              and account.credential_configured
              and coalesce(account.metadata->>'executionEngine', '') <> 'api'
              and (account.companion_device_id is null or account.companion_device_id = device.id)
         )
       )
     order by j.priority desc, j.created_at
     for update skip locked
     limit maximum
  ), updated as (
    update public.jobs j set
      status = 'claimed', assigned_device_id = device.id,
      lease_expires_at = now() + interval '5 minutes',
      attempt_count = attempt_count + 1,
      started_at = coalesce(started_at, now()), updated_at = now()
    from candidates where j.id = candidates.id
    returning j.*
  ), events as (
    insert into public.job_events(job_id, workspace_id, device_id, event_type, status, message)
    select id, workspace_id, device.id, 'job.claimed', status, 'Claimed by the paired Companion.' from updated
    returning job_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', u.id, 'workspaceId', u.workspace_id, 'type', u.job_type,
      'platform', u.platform, 'accountId', u.account_id, 'status', u.status,
      'attemptCount', u.attempt_count, 'maxAttempts', u.max_attempts,
      'leaseExpiresAt', u.lease_expires_at, 'payload', u.payload
    ) order by u.priority desc, u.created_at
  ), '[]'::jsonb) into claimed from updated u;

  return claimed;
end
$function$;
