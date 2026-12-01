-- Posts that hang before the final click.
--
-- A Companion can keep a post's lease alive while it's stuck (for example an
-- old Companion waiting on a sign-in it doesn't have): today a YouTube post
-- sat at "publishing" for 45 minutes. Healthy posts reach the final click in
-- under 4 minutes, so after 25 minutes in "publishing" without it:
-- - if the account now belongs to another signed-in Companion, the post is
--   handed to it (the stuck one isn't signed in, so it can't post it too);
-- - otherwise the post is stopped as failed with a clear message. It is never
--   handed to another try, because the stuck Companion might still post it.
-- The lease refresh every second no longer writes a history row each time.
-- Both public functions are generated from the live definitions.

create or replace function private.settle_stuck_publish_jobs(p_workspace_id text)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  stuck record;
  settled integer := 0;
  moved_message constant text := 'Moved to the Companion that is signed in to this account; the previous one was stuck before posting.';
  stopped_message constant text := 'The Companion was stuck for 25 minutes before the final Post click, so it was stopped. Nothing was confirmed as posted: check the app, and post again if it isn''t there.';
begin
  for stuck in
    select j.id, j.workspace_id, j.assigned_device_id, j.account_id, j.attempt_count, j.max_attempts
      from public.jobs j
     where j.workspace_id = p_workspace_id
       and j.job_type = 'publish'
       and j.status = 'publishing'
       and j.final_action_started_at is null
       and j.lease_expires_at > now()
       -- When this attempt started posting: its first "publishing" after the last claim.
       and (select min(e.created_at) from public.job_events e
             where e.job_id = j.id and e.status = 'publishing'
               and e.created_at >= coalesce(
                 (select max(c.created_at) from public.job_events c where c.job_id = j.id and c.event_type = 'job.claimed'),
                 j.created_at)) < now() - interval '25 minutes'
     for update of j skip locked
  loop
    if exists (select 1 from public.social_accounts a
                where a.id = stuck.account_id and a.companion_device_id is distinct from stuck.assigned_device_id
                  and a.companion_device_id is not null and a.enabled and a.credential_configured) then
      -- The account now belongs to another, signed-in Companion: the stuck
      -- one isn't signed in there, so it can't post it too. Hand it over.
      update public.jobs set
        status = 'queued', assigned_device_id = null, lease_expires_at = null,
        attempt_count = least(attempt_count, max_attempts - 1),
        message = moved_message, updated_at = now()
      where id = stuck.id;
      insert into public.job_events(job_id, workspace_id, device_id, event_type, status, message)
      values (stuck.id, stuck.workspace_id, stuck.assigned_device_id, 'job.status', 'queued', moved_message);
    else
      -- Same Companion: it may still click Post later, so never hand the post
      -- to another try. A late success from it still marks the post done.
      update public.jobs set
        status = 'failed', assigned_device_id = null, lease_expires_at = null,
        message = stopped_message, error = jsonb_build_object('message', stopped_message, 'code', 'stuck_before_publish'),
        completed_at = now(), updated_at = now()
      where id = stuck.id;
      insert into public.job_events(job_id, workspace_id, device_id, event_type, status, message)
      values (stuck.id, stuck.workspace_id, stuck.assigned_device_id, 'job.status', 'failed', stopped_message);
      insert into public.job_results(job_id, workspace_id, outcome, result, error)
      values (stuck.id, stuck.workspace_id, 'FAILED', '{}'::jsonb, jsonb_build_object('message', stopped_message, 'code', 'stuck_before_publish'))
      on conflict (job_id) do update set outcome = excluded.outcome, error = excluded.error, updated_at = now();
    end if;
    settled := settled + 1;
  end loop;
  return settled;
end
$function$;

revoke all on function private.settle_stuck_publish_jobs(text) from public;

CREATE OR REPLACE FUNCTION public.companion_update_job(p_token text, p_instance_id text, p_job_id text, p_status text, p_progress jsonb DEFAULT '{}'::jsonb, p_message text DEFAULT NULL::text, p_retry boolean DEFAULT false, p_result jsonb DEFAULT NULL::jsonb, p_error jsonb DEFAULT NULL::jsonb, p_final_action boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  device public.companion_devices%rowtype;
  job public.jobs%rowtype;
  next_status text;
  outcome text;
  prior_job public.jobs%rowtype;
begin
  select * into device from public.companion_devices
   where token_hash = private.companion_token_hash(p_token) and revoked_at is null;
  if not found then raise exception 'This Companion pairing is no longer valid.' using errcode = '28000'; end if;
  if device.companion_instance_id <> left(trim(coalesce(p_instance_id, '')), 120) then
    raise exception 'This Companion token belongs to a different installation.' using errcode = '28000';
  end if;

  select * into job from public.jobs
   where id = p_job_id and workspace_id = device.workspace_id for update;
  if not found then raise exception 'This Companion job was not found.' using errcode = 'P0002'; end if;
  if p_status not in ('running', 'opening_platform', 'uploading', 'publishing', 'success', 'failed', 'uncertain', 'reconnect_required', 'cancelled') then
    raise exception 'The Companion job status is invalid.' using errcode = '22023';
  end if;

  if job.status = 'cancel_requested' and p_status not in ('cancelled', 'uncertain', 'success') then
    if coalesce(p_final_action, false) then
      update public.jobs set
        final_action_started_at = coalesce(final_action_started_at, now()),
        lease_expires_at = now() + interval '5 minutes',
        updated_at = now()
      where id = job.id;
      insert into public.job_events(job_id, workspace_id, device_id, event_type, status, message)
      values (job.id, job.workspace_id, device.id, 'job.final_action', job.status, 'Final platform action was observed while cancellation was pending.');
    end if;
    return jsonb_build_object('id', job.id, 'status', job.status, 'cancelRequested', true);
  end if;

  if job.status in ('success', 'cancelled', 'reconnect_required')
     or (job.status in ('failed', 'uncertain') and p_status <> 'success') then
    return jsonb_build_object('id', job.id, 'status', job.status);
  end if;
  if (job.assigned_device_id is distinct from device.id or job.lease_expires_at <= now())
     and not (job.status in ('failed', 'uncertain') and p_status = 'success') then
    raise exception 'This Companion no longer holds the job lease.' using errcode = '42501';
  end if;
  prior_job := job;
  next_status := p_status;
  if p_status = 'failed' and coalesce(p_retry, false) and job.attempt_count < job.max_attempts
     and job.final_action_started_at is null then
    next_status := 'queued';
  end if;

  update public.jobs set
    status = next_status,
    progress = coalesce(p_progress, '{}'::jsonb),
    message = nullif(left(trim(p_message), 1000), ''),
    error = p_error,
    final_action_started_at = case when coalesce(p_final_action, false) then coalesce(final_action_started_at, now()) else final_action_started_at end,
    assigned_device_id = case when next_status = 'queued' then null else assigned_device_id end,
    lease_expires_at = case when next_status in ('success', 'failed', 'uncertain', 'reconnect_required', 'cancelled', 'queued') then null else now() + interval '5 minutes' end,
    completed_at = case when next_status in ('success', 'failed', 'uncertain', 'cancelled') then now() else null end,
    updated_at = now()
  where id = job.id returning * into job;

  update public.companion_devices set
    status = 'online', runtime_status = case when next_status in ('running', 'opening_platform', 'uploading', 'publishing') then 'busy' else 'ready' end,
    last_seen_at = now(), updated_at = now()
  where id = device.id;

  -- The Companion refreshes its lease every second while posting; only a
  -- change (status, message, progress, the final click, an outcome) is history.
  if job.status is distinct from prior_job.status
     or job.message is distinct from prior_job.message
     or job.progress is distinct from prior_job.progress
     or (prior_job.final_action_started_at is null and job.final_action_started_at is not null)
     or job.status in ('success', 'failed', 'uncertain', 'cancelled') then
    insert into public.job_events(job_id, workspace_id, device_id, event_type, status, message, details)
    values (job.id, job.workspace_id, device.id, 'job.status', job.status, job.message, coalesce(p_progress, '{}'::jsonb));
  end if;

  if job.status in ('success', 'failed', 'uncertain', 'cancelled') then
    outcome := case job.status when 'success' then 'SUCCESS' when 'uncertain' then 'UNCERTAIN' when 'cancelled' then 'CANCELLED' else 'FAILED' end;
    insert into public.job_results(job_id, workspace_id, outcome, result, error)
    values (job.id, job.workspace_id, outcome, coalesce(p_result, '{}'::jsonb), p_error)
    on conflict (job_id) do update set outcome = excluded.outcome, result = excluded.result, error = excluded.error, updated_at = now();
  end if;

  return jsonb_build_object(
    'id', job.id, 'workspaceId', job.workspace_id, 'type', job.job_type,
    'status', job.status, 'progress', job.progress, 'message', job.message,
    'attemptCount', job.attempt_count, 'leaseExpiresAt', job.lease_expires_at,
    'cancelRequested', job.status = 'cancel_requested'
  );
end
$function$;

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

  -- A post stuck before its final click (the Companion keeps its lease but
  -- never gets there) is moved or stopped instead of hanging for hours.
  begin
    perform private.settle_stuck_publish_jobs(device.workspace_id);
  exception when others then
    raise warning 'Stuck posts were not settled: %', sqlerrm;
  end;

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
