-- Phase 2: let the read-only website (publishable/anon key) view boards, scores and history.
-- No insert/update/delete policies exist, so the website can't change anything;
-- only the bot (service role) writes.

create policy "public can read boards"  on public.sb_boards  for select to anon, authenticated using (true);
create policy "public can read scores"  on public.sb_scores  for select to anon, authenticated using (true);
create policy "public can read history" on public.sb_history for select to anon, authenticated using (true);
