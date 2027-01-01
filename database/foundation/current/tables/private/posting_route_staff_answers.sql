-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_staff_answers (
  id uuid default gen_random_uuid() not null,
  staff_id uuid not null,
  owner_id uuid not null,
  independent boolean not null,
  answered_at timestamp with time zone default clock_timestamp() not null,
  constraint posting_route_staff_answers_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_staff_answers_people_check CHECK (staff_id <> owner_id),
  constraint posting_route_staff_answers_pkey PRIMARY KEY (id),
  constraint posting_route_staff_answers_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES auth.users(id) ON DELETE RESTRICT
);
alter table private.posting_route_staff_answers owner to postgres;
alter table private.posting_route_staff_answers enable row level security;
CREATE INDEX posting_route_staff_answers_owner_idx ON private.posting_route_staff_answers USING btree (owner_id);
CREATE INDEX posting_route_staff_answers_pair_idx ON private.posting_route_staff_answers USING btree (staff_id, owner_id, answered_at DESC);
CREATE TRIGGER posting_route_staff_answers_append_only BEFORE DELETE OR UPDATE ON private.posting_route_staff_answers FOR EACH ROW EXECUTE FUNCTION internal.append_only_guard();
CREATE TRIGGER posting_route_staff_answers_no_truncate BEFORE TRUNCATE ON private.posting_route_staff_answers FOR EACH STATEMENT EXECUTE FUNCTION internal.append_only_guard();
revoke all on private.posting_route_staff_answers from public;
comment on table private.posting_route_staff_answers is 'Posting routes: append-only answers of staff that they are independent of an account.';
