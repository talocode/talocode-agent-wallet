create table if not exists connector_grants (
  id text primary key,
  user_id text not null,
  name text not null,
  token_hash text not null unique,
  prefix text not null,
  scope text not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists connector_grants_user_idx on connector_grants (user_id);

create table if not exists oauth_clients (
  id text primary key,
  name text not null default '',
  redirect_uris text not null,
  created_at timestamptz not null default now()
);

create table if not exists oauth_codes (
  code_hash text primary key,
  client_id text not null,
  user_id text not null,
  scope text not null,
  hours integer not null,
  redirect_uri text not null,
  code_challenge text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
