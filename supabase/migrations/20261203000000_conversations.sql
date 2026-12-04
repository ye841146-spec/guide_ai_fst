-- Chat history per user.
-- One row per conversation; the messages are stored as JSON, exactly as the app keeps them locally.
-- Row Level Security: a signed-in user can only see and change their own rows.

create table if not exists public.conversations (
  id          text        not null,
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  messages    jsonb       not null default '[]'::jsonb,
  updated_at  bigint      not null,              -- milliseconds since epoch, set by the app
  created_at  timestamptz not null default now(),
  primary key (user_id, id),
  constraint messages_is_array check (jsonb_typeof(messages) = 'array'),
  constraint messages_size check (pg_column_size(messages) < 1000000)
);

comment on table public.conversations is 'Saved chats of the Assistant Frugal, one row per conversation and user.';

create index if not exists conversations_user_updated_idx on public.conversations (user_id, updated_at desc);

alter table public.conversations enable row level security;

drop policy if exists "Users read their own conversations" on public.conversations;
create policy "Users read their own conversations"
  on public.conversations for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users create their own conversations" on public.conversations;
create policy "Users create their own conversations"
  on public.conversations for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users update their own conversations" on public.conversations;
create policy "Users update their own conversations"
  on public.conversations for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users delete their own conversations" on public.conversations;
create policy "Users delete their own conversations"
  on public.conversations for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Signed-out visitors get nothing; signed-in users only what the policies above allow.
revoke all on public.conversations from anon;
grant select, insert, update, delete on public.conversations to authenticated;
