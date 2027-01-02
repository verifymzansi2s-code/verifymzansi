-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_case_events (
  id uuid default gen_random_uuid() not null,
  case_id uuid not null,
  event text not null,
  actor_id uuid,
  artifact_id uuid,
  created_at timestamp with time zone default clock_timestamp() not null,
  constraint posting_route_case_events_actor_check CHECK (actor_id IS NOT NULL OR (event = ANY (ARRAY['expired'::text, 'cancelled'::text, 'refused'::text]))),
  constraint posting_route_case_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_case_events_case_id_fkey FOREIGN KEY (case_id) REFERENCES private.posting_route_cases(id) ON DELETE CASCADE,
  constraint posting_route_case_events_event_check CHECK (event = ANY (ARRAY['invited'::text, 'details_saved'::text, 'booked'::text, 'rebooked'::text, 'visitor_chosen'::text, 'visitor_confirmed'::text, 'code_shown'::text, 'code_used'::text, 'code_refused'::text, 'id_matched'::text, 'id_mismatch'::text, 'id_conflict'::text, 'photo_added'::text, 'photo_removed'::text, 'photo_viewed'::text, 'reported'::text, 'visitor_refused'::text, 'call_recorded'::text, 'approved'::text, 'refused'::text, 'expired'::text, 'cancelled'::text])),
  constraint posting_route_case_events_photo_check CHECK ((event ~~ 'photo%'::text) = (artifact_id IS NOT NULL)),
  constraint posting_route_case_events_pkey PRIMARY KEY (id)
);
alter table private.posting_route_case_events owner to postgres;
alter table private.posting_route_case_events enable row level security;
CREATE INDEX posting_route_case_events_actor_idx ON private.posting_route_case_events USING btree (actor_id);
CREATE INDEX posting_route_case_events_case_idx ON private.posting_route_case_events USING btree (case_id, created_at);
CREATE TRIGGER posting_route_case_events_append_only BEFORE DELETE OR UPDATE ON private.posting_route_case_events FOR EACH ROW EXECUTE FUNCTION internal.append_only_guard();
CREATE TRIGGER posting_route_case_events_no_truncate BEFORE TRUNCATE ON private.posting_route_case_events FOR EACH STATEMENT EXECUTE FUNCTION internal.append_only_guard();
revoke all on private.posting_route_case_events from public;
