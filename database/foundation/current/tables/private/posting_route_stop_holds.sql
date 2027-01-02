-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_stop_holds (
  hold_id uuid not null,
  stop_id uuid not null,
  constraint posting_route_stop_holds_hold_id_fkey FOREIGN KEY (hold_id) REFERENCES private.frontend_content_holds(id) ON DELETE CASCADE,
  constraint posting_route_stop_holds_pkey PRIMARY KEY (hold_id),
  constraint posting_route_stop_holds_stop_id_fkey FOREIGN KEY (stop_id) REFERENCES private.posting_route_stops(id) ON DELETE RESTRICT
);
alter table private.posting_route_stop_holds owner to postgres;
alter table private.posting_route_stop_holds enable row level security;
CREATE INDEX posting_route_stop_holds_stop_idx ON private.posting_route_stop_holds USING btree (stop_id);
revoke all on private.posting_route_stop_holds from public;
comment on table private.posting_route_stop_holds is 'Posting routes: the posts hidden by a stop. Such a hold is released only by restoring the stop.';
