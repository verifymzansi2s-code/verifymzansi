-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_identities (
  permission_id uuid not null,
  owner_id uuid not null,
  identity_hmac text not null,
  confirmed_name text not null,
  recorded_at timestamp with time zone default statement_timestamp() not null,
  corrected_at timestamp with time zone,
  constraint posting_route_identities_hmac_check CHECK (identity_hmac ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'::text),
  constraint posting_route_identities_name_check CHECK (confirmed_name = btrim(confirmed_name) AND char_length(confirmed_name) >= 2 AND char_length(confirmed_name) <= 200 AND confirmed_name !~ '[[:cntrl:]]'::text),
  constraint posting_route_identities_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_identities_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES private.posting_route_permissions(id) ON DELETE RESTRICT,
  constraint posting_route_identities_pkey PRIMARY KEY (permission_id)
);
alter table private.posting_route_identities owner to postgres;
alter table private.posting_route_identities enable row level security;
CREATE INDEX posting_route_identities_hmac_idx ON private.posting_route_identities USING btree (identity_hmac);
CREATE INDEX posting_route_identities_owner_idx ON private.posting_route_identities USING btree (owner_id);
CREATE TRIGGER posting_route_identity_guard BEFORE INSERT OR UPDATE ON private.posting_route_identities FOR EACH ROW EXECUTE FUNCTION internal.posting_route_identity_guard();
revoke all on private.posting_route_identities from public;
comment on table private.posting_route_identities is 'Posting routes: the person confirmed for a shop approval, as a one-way fingerprint and a name. Never an accepted ID review and never shown. corrected_at: staff found that it was another person; it counts nowhere any more.';
