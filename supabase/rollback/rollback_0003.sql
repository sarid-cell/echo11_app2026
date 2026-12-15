-- Undo 0003 (guards). Keeps every row. Policies go back to the 0001 wording (same rules).
begin;
drop trigger if exists listening_history_a_keep_newer on public.listening_history;
drop trigger if exists bookmarks_keep_newer on public.bookmarks;
drop trigger if exists resume_state_keep_newer on public.resume_state;
drop trigger if exists breath_streak_keep_newer on public.breath_streak;
drop trigger if exists listening_history_row_limit on public.listening_history;
drop trigger if exists bookmarks_row_limit on public.bookmarks;
drop function if exists public.listening_history_keep_newer();
drop function if exists public.keep_newer_change();
drop function if exists public.limit_rows_per_user();
drop function if exists public.listening_summary(text);
alter table public.listening_history drop constraint if exists listening_history_text_check,
                                     drop constraint if exists listening_history_time_check;
alter table public.bookmarks drop constraint if exists bookmarks_name_check;
alter table public.resume_state drop constraint if exists resume_state_values_check;
alter table public.breath_streak drop constraint if exists breath_streak_values_check;
do $$
declare t text;
begin
  foreach t in array array['listening_history', 'bookmarks', 'resume_state', 'breath_streak'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_update_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete_own', t);
    execute format('create policy %I on public.%I for select to authenticated using (user_id = auth.uid())', t || '_select_own', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (user_id = auth.uid())', t || '_insert_own', t);
    execute format('create policy %I on public.%I for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t || '_update_own', t);
    execute format('create policy %I on public.%I for delete to authenticated using (user_id = auth.uid())', t || '_delete_own', t);
  end loop;
end $$;
commit;
