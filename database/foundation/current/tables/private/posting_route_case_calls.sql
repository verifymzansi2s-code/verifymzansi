-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_case_calls (
  id uuid default gen_random_uuid() not null,
  case_id uuid not null,
  kind text not null,
  caller_id uuid not null,
  confirmed boolean not null,
  source text,
  called_at timestamp with time zone default clock_timestamp() not null,
  constraint posting_route_case_calls_caller_id_fkey FOREIGN KEY (caller_id) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_case_calls_case_id_fkey FOREIGN KEY (case_id) REFERENCES private.posting_route_cases(id) ON DELETE CASCADE,
  constraint posting_route_case_calls_kind_check CHECK (kind = ANY (ARRAY['number'::text, 'video'::text])),
  constraint posting_route_case_calls_pkey PRIMARY KEY (id),
  constraint posting_route_case_calls_source_check CHECK (char_length(source) >= 3 AND char_length(source) <= 300)
);
alter table private.posting_route_case_calls owner to postgres;
alter table private.posting_route_case_calls enable row level security;
CREATE INDEX posting_route_case_calls_caller_idx ON private.posting_route_case_calls USING btree (caller_id);
CREATE INDEX posting_route_case_calls_case_idx ON private.posting_route_case_calls USING btree (case_id);
revoke all on private.posting_route_case_calls from public;
