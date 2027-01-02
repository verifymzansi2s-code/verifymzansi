-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_case_people (
  case_id uuid not null,
  staff_id uuid not null,
  side text not null,
  added_at timestamp with time zone default clock_timestamp() not null,
  constraint posting_route_case_people_case_id_fkey FOREIGN KEY (case_id) REFERENCES private.posting_route_cases(id) ON DELETE CASCADE,
  constraint posting_route_case_people_pkey PRIMARY KEY (case_id, staff_id),
  constraint posting_route_case_people_side_check CHECK (side = ANY (ARRAY['gathering'::text, 'oversight'::text])),
  constraint posting_route_case_people_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES auth.users(id) ON DELETE RESTRICT
);
alter table private.posting_route_case_people owner to postgres;
alter table private.posting_route_case_people enable row level security;
CREATE INDEX posting_route_case_people_staff_idx ON private.posting_route_case_people USING btree (staff_id);
revoke all on private.posting_route_case_people from public;
