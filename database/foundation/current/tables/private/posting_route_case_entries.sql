-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_case_entries (
  case_id uuid not null,
  side text not null,
  case_version integer not null,
  code_id uuid not null,
  session_id uuid not null,
  identity_hmac text not null,
  expires_at timestamp with time zone not null,
  constraint posting_route_case_entries_case_id_fkey FOREIGN KEY (case_id) REFERENCES private.posting_route_cases(id) ON DELETE CASCADE,
  constraint posting_route_case_entries_code_id_fkey FOREIGN KEY (code_id) REFERENCES private.posting_route_case_codes(id) ON DELETE CASCADE,
  constraint posting_route_case_entries_identity_hmac_check CHECK (identity_hmac ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'::text),
  constraint posting_route_case_entries_pkey PRIMARY KEY (case_id, side),
  constraint posting_route_case_entries_side_check CHECK (side = ANY (ARRAY['owner'::text, 'visitor'::text]))
);
alter table private.posting_route_case_entries owner to postgres;
alter table private.posting_route_case_entries enable row level security;
CREATE INDEX posting_route_case_entries_code_idx ON private.posting_route_case_entries USING btree (code_id);
revoke all on private.posting_route_case_entries from public;
