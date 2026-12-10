create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'np-tick',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://kjennjqfusieqgiomlrw.supabase.co/functions/v1/send-push',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{"type": "tick"}'::jsonb
  );
  $$
);
