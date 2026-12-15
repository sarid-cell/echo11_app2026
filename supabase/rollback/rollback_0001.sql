-- Undo 0001: REMOVES ALL ACCOUNT LISTENING DATA. Use only before sign-in is public, or after
-- exporting the four tables (Supabase dashboard → Table editor → Export to CSV).
-- Turn sign-in off first, so no app writes while the tables are removed.
begin;
drop table if exists public.listening_history;
drop table if exists public.bookmarks;
drop table if exists public.resume_state;
drop table if exists public.breath_streak;
commit;
