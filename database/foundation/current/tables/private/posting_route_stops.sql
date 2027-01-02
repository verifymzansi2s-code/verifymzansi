-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_stops (
  id uuid default gen_random_uuid() not null,
  permission_id uuid not null,
  stopped_by uuid not null,
  stopped_at timestamp with time zone not null,
  reason text not null,
  restore_proposed_by uuid,
  restore_proposed_at timestamp with time zone,
  restore_reason text,
  restored_by uuid,
  restored_at timestamp with time zone,
  constraint posting_route_stops_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES private.posting_route_permissions(id) ON DELETE RESTRICT,
  constraint posting_route_stops_pkey PRIMARY KEY (id),
  constraint posting_route_stops_proposal_check CHECK ((restore_proposed_at IS NULL) = (restore_proposed_by IS NULL) AND (restore_proposed_at IS NULL) = (restore_reason IS NULL)),
  constraint posting_route_stops_reason_check CHECK (char_length(reason) >= 5 AND char_length(reason) <= 500),
  constraint posting_route_stops_restore_proposed_by_fkey FOREIGN KEY (restore_proposed_by) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_stops_restore_reason_check CHECK (char_length(restore_reason) >= 5 AND char_length(restore_reason) <= 500),
  constraint posting_route_stops_restored_by_fkey FOREIGN KEY (restored_by) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_stops_restored_check CHECK ((restored_at IS NULL) = (restored_by IS NULL) AND (restored_at IS NULL OR restore_proposed_by IS NOT NULL AND restored_by <> restore_proposed_by)),
  constraint posting_route_stops_stopped_by_fkey FOREIGN KEY (stopped_by) REFERENCES auth.users(id) ON DELETE RESTRICT
);
alter table private.posting_route_stops owner to postgres;
alter table private.posting_route_stops enable row level security;
CREATE UNIQUE INDEX posting_route_stops_open_idx ON private.posting_route_stops USING btree (permission_id) WHERE (restored_at IS NULL);
CREATE INDEX posting_route_stops_permission_idx ON private.posting_route_stops USING btree (permission_id);
CREATE INDEX posting_route_stops_proposed_by_idx ON private.posting_route_stops USING btree (restore_proposed_by) WHERE (restore_proposed_by IS NOT NULL);
CREATE INDEX posting_route_stops_restored_by_idx ON private.posting_route_stops USING btree (restored_by) WHERE (restored_by IS NOT NULL);
CREATE INDEX posting_route_stops_stopped_by_idx ON private.posting_route_stops USING btree (stopped_by);
CREATE TRIGGER posting_route_stop_guard BEFORE DELETE OR UPDATE ON private.posting_route_stops FOR EACH ROW EXECUTE FUNCTION internal.posting_route_stop_guard();
CREATE TRIGGER posting_route_stops_no_truncate BEFORE TRUNCATE ON private.posting_route_stops FOR EACH STATEMENT EXECUTE FUNCTION internal.append_only_guard();
revoke all on private.posting_route_stops from public;
comment on table private.posting_route_stops is 'Posting routes: each time staff stopped an approval, and the two staff members who restored it.';
