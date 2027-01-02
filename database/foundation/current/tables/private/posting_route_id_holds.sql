-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_id_holds (
  id uuid default gen_random_uuid() not null,
  owner_id uuid not null,
  source text not null,
  source_id uuid not null,
  held_at timestamp with time zone default clock_timestamp() not null,
  cleared_by uuid,
  cleared_at timestamp with time zone,
  clear_reason text,
  constraint posting_route_id_holds_clear_check CHECK ((cleared_at IS NULL) = (clear_reason IS NULL) AND (cleared_at IS NULL) = (cleared_by IS NULL)),
  constraint posting_route_id_holds_cleared_by_fkey FOREIGN KEY (cleared_by) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_id_holds_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_id_holds_pkey PRIMARY KEY (id),
  constraint posting_route_id_holds_reason_check CHECK (char_length(clear_reason) >= 5 AND char_length(clear_reason) <= 500),
  constraint posting_route_id_holds_source_check CHECK (source = ANY (ARRAY['refused'::text, 'returned'::text, 'upload'::text])),
  constraint posting_route_id_holds_source_key UNIQUE (source, source_id)
);
alter table private.posting_route_id_holds owner to postgres;
alter table private.posting_route_id_holds enable row level security;
CREATE INDEX posting_route_id_holds_cleared_by_idx ON private.posting_route_id_holds USING btree (cleared_by) WHERE (cleared_by IS NOT NULL);
CREATE INDEX posting_route_id_holds_owner_idx ON private.posting_route_id_holds USING btree (owner_id);
revoke all on private.posting_route_id_holds from public;
comment on table private.posting_route_id_holds is 'Posting routes: an ID check that was refused or returned, or an ID refused at its upload, until staff clear it. Without its reason.';
