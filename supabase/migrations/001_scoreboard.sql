-- Scoreboard bot schema. Tables are prefixed sb_ so they can live in an
-- existing project next to other apps.

create table if not exists public.sb_boards (
  id            bigint generated always as identity primary key,
  guild_id      text not null,
  name          text not null,
  created_at    timestamptz not null default now(),
  -- auto reset settings (null weekday = auto reset off)
  reset_weekday int  check (reset_weekday between 0 and 6),   -- 0 = Sunday
  reset_hour    int  check (reset_hour between 0 and 23),
  reset_tz      text not null default 'America/New_York',
  announce_channel_id text,
  award_board_id bigint references public.sb_boards(id) on delete set null,
  last_reset_at timestamptz
);
create unique index if not exists sb_boards_guild_name on public.sb_boards (guild_id, lower(name));

create table if not exists public.sb_scores (
  board_id     bigint not null references public.sb_boards(id) on delete cascade,
  user_id      text   not null,
  display_name text,
  points       numeric not null default 0,
  updated_at   timestamptz not null default now(),
  primary key (board_id, user_id)
);

-- One row per reset (manual or automatic): a snapshot of the final standings.
create table if not exists public.sb_history (
  id         bigint generated always as identity primary key,
  board_id   bigint not null references public.sb_boards(id) on delete cascade,
  reset_at   timestamptz not null default now(),
  automatic  boolean not null default false,
  standings  jsonb not null,          -- [{user_id, display_name, points}] sorted desc
  winners    text[] not null default '{}'
);
create index if not exists sb_history_board on public.sb_history (board_id, reset_at desc);

-- Only the bot (service role) writes. Read policies for the website come in phase 2.
alter table public.sb_boards  enable row level security;
alter table public.sb_scores  enable row level security;
alter table public.sb_history enable row level security;

-- Add (or subtract) points for many users at once, creating rows as needed.
create or replace function public.sb_add_points(p_board bigint, p_users jsonb, p_delta numeric)
returns void language sql security definer set search_path = public as $$
  insert into sb_scores (board_id, user_id, display_name, points)
  select p_board, u->>'id', u->>'name', p_delta from jsonb_array_elements(p_users) u
  on conflict (board_id, user_id) do update
    set points = sb_scores.points + excluded.points,
        display_name = coalesce(excluded.display_name, sb_scores.display_name),
        updated_at = now();
$$;

-- Snapshot standings, award the leader(s) a point on the award board, zero the scores.
-- Members stay on the board at 0. Ties: every tied leader gets the point.
-- No award if nobody scored above 0.
create or replace function public.sb_reset_board(p_board bigint, p_award boolean, p_automatic boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_board     sb_boards;
  v_standings jsonb;
  v_top       numeric;
  v_winners   text[] := '{}';
  v_awarded   boolean := false;
begin
  select * into v_board from sb_boards where id = p_board for update;
  if not found then raise exception 'board % not found', p_board; end if;

  select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'display_name', display_name, 'points', points)
                            order by points desc, display_name), '[]'::jsonb),
         max(points)
    into v_standings, v_top
    from sb_scores where board_id = p_board;

  if v_top is not null and v_top > 0 then
    select array_agg(user_id) into v_winners from sb_scores where board_id = p_board and points = v_top;
  end if;

  insert into sb_history (board_id, automatic, standings, winners)
  values (p_board, p_automatic, v_standings, v_winners);

  if p_award and v_board.award_board_id is not null and cardinality(v_winners) > 0 then
    perform sb_add_points(
      v_board.award_board_id,
      (select jsonb_agg(jsonb_build_object('id', user_id, 'name', display_name))
         from sb_scores where board_id = p_board and user_id = any(v_winners)),
      1);
    v_awarded := true;
  end if;

  update sb_scores set points = 0, updated_at = now() where board_id = p_board;
  update sb_boards set last_reset_at = now() where id = p_board;

  return jsonb_build_object('standings', v_standings, 'winners', v_winners, 'top', v_top,
                            'awarded', v_awarded, 'award_board_id', v_board.award_board_id);
end;
$$;

revoke execute on function public.sb_add_points(bigint, jsonb, numeric) from public, anon, authenticated;
revoke execute on function public.sb_reset_board(bigint, boolean, boolean) from public, anon, authenticated;
