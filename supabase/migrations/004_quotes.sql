-- Quote book: /addquote saves free text ("hello -Alex"), /quote posts a random one.
-- The website reads quotes (read only); only the bot and the admin page (service role) write or delete.

create table if not exists public.sb_quotes (
  id            bigint generated always as identity primary key,
  guild_id      text not null,
  text          text not null check (char_length(text) between 1 and 1000),
  added_by      text,            -- Discord user id of whoever ran /addquote
  added_by_name text,
  created_at    timestamptz not null default now()
);
create index if not exists sb_quotes_guild on public.sb_quotes (guild_id, created_at desc);
comment on table public.sb_quotes is 'WWG bot (Discord): saved quotes. Free text, attribution is part of the text.';

alter table public.sb_quotes enable row level security;
create policy "public can read quotes" on public.sb_quotes for select to anon, authenticated using (true);

-- One random quote for a server (null if there are none).
create or replace function public.sb_random_quote(p_guild text)
returns setof public.sb_quotes language sql stable set search_path = public as $$
  select * from sb_quotes where guild_id = p_guild order by random() limit 1;
$$;
revoke execute on function public.sb_random_quote(text) from public, anon, authenticated;
grant execute on function public.sb_random_quote(text) to service_role;
