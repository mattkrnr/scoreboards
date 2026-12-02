-- Run AFTER the edge function is deployed and the CRON_SECRET function secret is set.
-- Replace the two placeholders, then run this once in the Supabase SQL editor.
-- Calls the bot every hour at :05; the bot resets any board whose
-- scheduled day/hour (in that board's time zone) has arrived.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select vault.create_secret('https://YOUR-PROJECT-REF.supabase.co', 'sb_project_url');
select vault.create_secret('SAME-VALUE-AS-CRON_SECRET', 'sb_cron_secret');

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
