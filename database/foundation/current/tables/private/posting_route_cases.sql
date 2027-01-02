-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_cases (
  id uuid not null,
  owner_id uuid not null,
  route text default 'shop_visit'::text not null,
  state text default 'invited'::text not null,
  version integer default 1 not null,
  invited_by uuid not null,
  visitor_id uuid,
  visit_at timestamp with time zone,
  post_id uuid,
  details jsonb,
  details_frozen_at timestamp with time zone,
  consent_version text,
  consent_at timestamp with time zone,
  identity_hmac text,
  confirmed_name text,
  report jsonb,
  reported_at timestamp with time zone,
  renewal_of uuid,
  permission_id uuid,
  invited_at timestamp with time zone default statement_timestamp() not null,
  expires_at timestamp with time zone default (statement_timestamp() + '30 days'::interval) not null,
  ended_at timestamp with time zone,
  end_code text,
  cleared_at timestamp with time zone,
  constraint posting_route_cases_case_fkey FOREIGN KEY (id, owner_id) REFERENCES private.evidence_cases(id, subject_id) ON DELETE CASCADE,
  constraint posting_route_cases_clear_check CHECK (cleared_at IS NULL OR ended_at IS NOT NULL AND details IS NULL AND identity_hmac IS NULL AND confirmed_name IS NULL AND report IS NULL),
  constraint posting_route_cases_confirmed_name_check CHECK (confirmed_name = btrim(confirmed_name) AND char_length(confirmed_name) >= 2 AND char_length(confirmed_name) <= 200 AND confirmed_name !~ '[[:cntrl:]]'::text),
  constraint posting_route_cases_consent_check CHECK ((consent_at IS NULL) = (consent_version IS NULL)),
  constraint posting_route_cases_consent_version_check CHECK (consent_version ~ '^[a-z0-9][a-z0-9-]{0,39}$'::text),
  constraint posting_route_cases_details_check CHECK (details IS NULL OR jsonb_typeof(details) = 'object'::text),
  constraint posting_route_cases_end_check CHECK ((state = ANY (ARRAY['approved'::text, 'refused'::text, 'expired'::text, 'cancelled'::text])) = (ended_at IS NOT NULL) AND (ended_at IS NULL) = (end_code IS NULL)),
  constraint posting_route_cases_end_code_check CHECK (end_code ~ '^[a-z0-9_]{1,80}$'::text),
  constraint posting_route_cases_frozen_check CHECK (details_frozen_at IS NULL OR details IS NOT NULL OR cleared_at IS NOT NULL),
  constraint posting_route_cases_identity_hmac_check CHECK (identity_hmac ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'::text),
  constraint posting_route_cases_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_cases_people_check CHECK (invited_by <> owner_id AND visitor_id IS DISTINCT FROM owner_id AND visitor_id IS DISTINCT FROM invited_by),
  constraint posting_route_cases_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES private.posting_route_permissions(id) ON DELETE SET NULL,
  constraint posting_route_cases_pkey PRIMARY KEY (id),
  constraint posting_route_cases_post_id_fkey FOREIGN KEY (post_id) REFERENCES private.posts(id) ON DELETE SET NULL,
  constraint posting_route_cases_renewal_of_fkey FOREIGN KEY (renewal_of) REFERENCES private.posting_route_cases(id) ON DELETE SET NULL,
  constraint posting_route_cases_report_check CHECK (report IS NULL OR jsonb_typeof(report) = 'object'::text),
  constraint posting_route_cases_reported_check CHECK ((report IS NULL) = (reported_at IS NULL) OR cleared_at IS NOT NULL),
  constraint posting_route_cases_route_check CHECK (route = 'shop_visit'::text),
  constraint posting_route_cases_state_check CHECK (state = ANY (ARRAY['invited'::text, 'drafting'::text, 'booked'::text, 'visited'::text, 'calling'::text, 'approved'::text, 'refused'::text, 'expired'::text, 'cancelled'::text])),
  constraint posting_route_cases_term_check CHECK (isfinite(expires_at) AND expires_at > invited_at),
  constraint posting_route_cases_version_check CHECK (version > 0),
  constraint posting_route_cases_visit_at_check CHECK (visit_at IS NULL OR isfinite(visit_at) AND visit_at = date_trunc('hour'::text, visit_at)),
  constraint posting_route_cases_visitor_id_fkey FOREIGN KEY (visitor_id) REFERENCES auth.users(id) ON DELETE RESTRICT
);
alter table private.posting_route_cases owner to postgres;
alter table private.posting_route_cases enable row level security;
CREATE INDEX posting_route_cases_invited_by_idx ON private.posting_route_cases USING btree (invited_by);
CREATE INDEX posting_route_cases_owner_idx ON private.posting_route_cases USING btree (owner_id);
CREATE UNIQUE INDEX posting_route_cases_owner_open_idx ON private.posting_route_cases USING btree (owner_id) WHERE (ended_at IS NULL);
CREATE INDEX posting_route_cases_permission_idx ON private.posting_route_cases USING btree (permission_id);
CREATE INDEX posting_route_cases_post_idx ON private.posting_route_cases USING btree (post_id);
CREATE INDEX posting_route_cases_renewal_idx ON private.posting_route_cases USING btree (renewal_of);
CREATE INDEX posting_route_cases_visitor_idx ON private.posting_route_cases USING btree (visitor_id, visit_at);
revoke all on private.posting_route_cases from public;
