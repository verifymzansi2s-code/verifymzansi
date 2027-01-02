-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_case_codes (
  id uuid default gen_random_uuid() not null,
  case_id uuid not null,
  case_version integer not null,
  visitor_id uuid not null,
  owner_session uuid not null,
  visitor_session uuid,
  digest text not null,
  created_at timestamp with time zone default clock_timestamp() not null,
  expires_at timestamp with time zone not null,
  used_at timestamp with time zone,
  constraint posting_route_case_codes_case_id_fkey FOREIGN KEY (case_id) REFERENCES private.posting_route_cases(id) ON DELETE CASCADE,
  constraint posting_route_case_codes_digest_check CHECK (digest ~ '^[0-9a-f]{64}$'::text),
  constraint posting_route_case_codes_pkey PRIMARY KEY (id),
  constraint posting_route_case_codes_term_check CHECK (expires_at > created_at AND expires_at <= (created_at + '00:15:00'::interval)),
  constraint posting_route_case_codes_use_check CHECK ((used_at IS NULL) = (visitor_session IS NULL)),
  constraint posting_route_case_codes_visitor_id_fkey FOREIGN KEY (visitor_id) REFERENCES auth.users(id) ON DELETE CASCADE
);
alter table private.posting_route_case_codes owner to postgres;
alter table private.posting_route_case_codes enable row level security;
CREATE UNIQUE INDEX posting_route_case_codes_case_idx ON private.posting_route_case_codes USING btree (case_id);
CREATE INDEX posting_route_case_codes_visitor_idx ON private.posting_route_case_codes USING btree (visitor_id);
revoke all on private.posting_route_case_codes from public;
