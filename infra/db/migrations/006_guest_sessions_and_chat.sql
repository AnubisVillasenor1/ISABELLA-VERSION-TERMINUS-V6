-- Persistent guest sessions and chat history for the Neon/Postgres runtime.
--
-- These tables were previously defined only in `src/database/schema.ts`; fresh
-- databases created through `scripts/migrate.sh` or docker-compose therefore
-- answered 503 PERSISTENCE_* on /api/v1/persistence/chat/* and
-- ATLAS_HCU_SESSION_UNAVAILABLE on /api/v1/atlas/hcu. The Atlas HCU graph
-- migration (`supabase/migrations/20261031000000_atlas_hcu_graph.sql`) relies on
-- the owner hash produced from `isabella_guest_sessions`, so both must exist.
--
-- Apply with the regular Postgres migration flow (no Supabase-only roles here).

begin;

create table if not exists public.isabella_guest_sessions (
  token_hash char(64) primary key,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists isabella_guest_sessions_expires_idx
  on public.isabella_guest_sessions (expires_at);

create table if not exists public.isabella_chat_sessions (
  owner_key_hash char(64) not null,
  id uuid not null,
  title varchar(120) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint isabella_chat_sessions_pkey primary key (owner_key_hash, id)
);

create index if not exists isabella_chat_sessions_owner_updated_idx
  on public.isabella_chat_sessions (owner_key_hash, updated_at desc);

create table if not exists public.isabella_chat_messages (
  owner_key_hash char(64) not null,
  session_id uuid not null,
  message_id uuid not null,
  position integer not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  context text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint isabella_chat_messages_pkey
    primary key (owner_key_hash, session_id, message_id),
  constraint isabella_chat_messages_owner_session_position_key
    unique (owner_key_hash, session_id, position),
  constraint isabella_chat_messages_session_fk
    foreign key (owner_key_hash, session_id)
    references public.isabella_chat_sessions (owner_key_hash, id)
    on delete cascade
);

create index if not exists isabella_chat_messages_owner_created_idx
  on public.isabella_chat_messages (owner_key_hash, session_id, position);

comment on table public.isabella_guest_sessions is
  'Opaque guest session hashes. The raw cookie token is never stored.';
comment on table public.isabella_chat_sessions is
  'Owner-scoped chat sessions. Rows are reachable only through the server-derived owner hash.';
comment on table public.isabella_chat_messages is
  'Owner-scoped chat messages with monotonic position per session.';

commit;
