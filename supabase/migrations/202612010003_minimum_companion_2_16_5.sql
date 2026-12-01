-- Companions older than 2.16.5 stop taking work until they're updated.
-- Older versions could report an account as ready without a session and then
-- hang on its post, and the daily account check needs 2.16.3 or later. When
-- this was raised (2026-12-01) only three companies were still on 2.8.8, none
-- of which had posted in 14 days; the website's update banner links them to
-- the download.
insert into public.job_control_settings (key, value, updated_at)
values ('minimum_companion_version', '2.16.5', now())
on conflict (key) do update
set value = excluded.value,
    updated_at = excluded.updated_at;
