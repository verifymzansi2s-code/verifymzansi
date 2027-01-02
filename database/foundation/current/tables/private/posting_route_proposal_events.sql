-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_proposal_events (
  id uuid default gen_random_uuid() not null,
  kind text not null,
  target_id uuid not null,
  owner_id uuid,
  event text not null,
  actor_id uuid not null,
  reason text,
  created_at timestamp with time zone not null,
  constraint posting_route_proposal_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_proposal_events_event_check CHECK (event = ANY (ARRAY['proposed'::text, 'rejected'::text])),
  constraint posting_route_proposal_events_kind_check CHECK (kind = ANY (ARRAY['restore'::text, 'block_release'::text])),
  constraint posting_route_proposal_events_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE SET NULL,
  constraint posting_route_proposal_events_pkey PRIMARY KEY (id),
  constraint posting_route_proposal_events_reason_check CHECK (char_length(reason) >= 5 AND char_length(reason) <= 500),
  constraint posting_route_proposal_events_shape_check CHECK ((event = 'proposed'::text) = (reason IS NOT NULL))
);
alter table private.posting_route_proposal_events owner to postgres;
alter table private.posting_route_proposal_events enable row level security;
CREATE INDEX posting_route_proposal_events_actor_idx ON private.posting_route_proposal_events USING btree (actor_id);
CREATE INDEX posting_route_proposal_events_owner_idx ON private.posting_route_proposal_events USING btree (owner_id);
CREATE TRIGGER posting_route_proposal_events_append_only BEFORE DELETE OR UPDATE ON private.posting_route_proposal_events FOR EACH ROW EXECUTE FUNCTION internal.posting_route_proposal_event_guard();
CREATE TRIGGER posting_route_proposal_events_no_truncate BEFORE TRUNCATE ON private.posting_route_proposal_events FOR EACH STATEMENT EXECUTE FUNCTION internal.append_only_guard();
revoke all on private.posting_route_proposal_events from public;
comment on table private.posting_route_proposal_events is 'Posting routes: append-only log of who asked to restore an approval or release a block, and who refused it.';
