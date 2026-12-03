-- Hourly scheduler + shared secret. Run after the edge function is deployed.
-- Replace YOUR-PROJECT-REF. The cron secret is generated here and lives only in Vault;
-- the bot checks it with sb_check_cron_secret(), so it never needs to be copied anywhere.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select vault.create_secret('https://YOUR-PROJECT-REF.supabase.co', 'sb_project_url', 'Scoreboard bot: project URL for the hourly cron call');
select vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'sb_cron_secret', 'Scoreboard bot: shared secret for /cron and /register');

create or replace function public.sb_check_cron_secret(p_secret text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'sb_cron_secret' and decrypted_secret = p_secret);
$$;
revoke execute on function public.sb_check_cron_secret(text) from public, anon, authenticated;
grant execute on function public.sb_check_cron_secret(text) to service_role;

select cron.schedule(
  'scoreboard-auto-reset',
  '5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'sb_project_url')
           || '/functions/v1/scoreboard-bot/cron',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sb_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);

-- Register (or re-register) slash commands from the SQL editor, then check net._http_response:
-- select net.http_get(
--   url := (select decrypted_secret from vault.decrypted_secrets where name = 'sb_project_url') || '/functions/v1/scoreboard-bot/register',
--   params := jsonb_build_object('secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sb_cron_secret')),
--   timeout_milliseconds := 15000);
