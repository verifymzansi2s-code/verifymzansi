-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_blocks (
  id uuid default gen_random_uuid() not null,
  kind text not null,
  value text not null,
  owner_id uuid,
  restriction_id uuid,
  blocked_at timestamp with time zone not null,
  retain_until timestamp with time zone not null,
  lifted_at timestamp with time zone,
  lifted_by uuid,
  release_reason text,
  release_proposed_by uuid,
  release_proposed_at timestamp with time zone,
  released_by uuid,
  released_at timestamp with time zone,
  constraint posting_route_blocks_kind_check CHECK (kind = ANY (ARRAY['identity'::text, 'phone'::text, 'registration_number'::text, 'email_domain'::text, 'address'::text])),
  constraint posting_route_blocks_lifted_by_fkey FOREIGN KEY (lifted_by) REFERENCES auth.users(id) ON DELETE SET NULL,
  constraint posting_route_blocks_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE SET NULL,
  constraint posting_route_blocks_pkey PRIMARY KEY (id),
  constraint posting_route_blocks_reason_check CHECK (char_length(release_reason) >= 5 AND char_length(release_reason) <= 500),
  constraint posting_route_blocks_release_check CHECK ((release_proposed_at IS NULL) = (release_reason IS NULL) AND (released_at IS NULL OR release_proposed_at IS NOT NULL)),
  constraint posting_route_blocks_release_proposed_by_fkey FOREIGN KEY (release_proposed_by) REFERENCES auth.users(id) ON DELETE SET NULL,
  constraint posting_route_blocks_released_by_fkey FOREIGN KEY (released_by) REFERENCES auth.users(id) ON DELETE SET NULL,
  constraint posting_route_blocks_restriction_id_fkey FOREIGN KEY (restriction_id) REFERENCES private.frontend_account_restrictions(id) ON DELETE SET NULL,
  constraint posting_route_blocks_source_key UNIQUE (restriction_id, kind, value),
  constraint posting_route_blocks_term_check CHECK (retain_until = (blocked_at + '5 years'::interval)),
  constraint posting_route_blocks_value_check CHECK (char_length(value) >= 3 AND char_length(value) <= 400)
);
alter table private.posting_route_blocks owner to postgres;
alter table private.posting_route_blocks enable row level security;
CREATE INDEX posting_route_blocks_lifted_by_idx ON private.posting_route_blocks USING btree (lifted_by) WHERE (lifted_by IS NOT NULL);
CREATE INDEX posting_route_blocks_owner_idx ON private.posting_route_blocks USING btree (owner_id);
CREATE INDEX posting_route_blocks_proposed_by_idx ON private.posting_route_blocks USING btree (release_proposed_by) WHERE (release_proposed_by IS NOT NULL);
CREATE INDEX posting_route_blocks_released_by_idx ON private.posting_route_blocks USING btree (released_by) WHERE (released_by IS NOT NULL);
CREATE INDEX posting_route_blocks_value_idx ON private.posting_route_blocks USING btree (kind, value);
revoke all on private.posting_route_blocks from public;
comment on table private.posting_route_blocks is 'Posting routes: details checked for an approval of a banned account. An address and an email domain are flags for staff only. Separate from private.banned_identities.';
