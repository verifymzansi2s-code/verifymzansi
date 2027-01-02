-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_case_photos (
  artifact_id uuid not null,
  case_id uuid not null,
  case_version integer not null,
  visitor_id uuid not null,
  content_digest text not null,
  mime text not null,
  owner_shown boolean default false not null,
  latitude numeric(7,5),
  longitude numeric(8,5),
  created_at timestamp with time zone default clock_timestamp() not null,
  constraint posting_route_case_photos_artifact_id_fkey FOREIGN KEY (artifact_id) REFERENCES private.evidence_artifacts(id) ON DELETE CASCADE,
  constraint posting_route_case_photos_case_id_content_digest_key UNIQUE (case_id, content_digest),
  constraint posting_route_case_photos_case_id_fkey FOREIGN KEY (case_id) REFERENCES private.posting_route_cases(id) ON DELETE CASCADE,
  constraint posting_route_case_photos_content_digest_check CHECK (content_digest ~ '^[0-9a-f]{64}$'::text),
  constraint posting_route_case_photos_latitude_check CHECK (latitude >= '-90'::integer::numeric AND latitude <= 90::numeric),
  constraint posting_route_case_photos_longitude_check CHECK (longitude >= '-180'::integer::numeric AND longitude <= 180::numeric),
  constraint posting_route_case_photos_mime_check CHECK (mime = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text])),
  constraint posting_route_case_photos_pkey PRIMARY KEY (artifact_id),
  constraint posting_route_case_photos_visitor_id_fkey FOREIGN KEY (visitor_id) REFERENCES auth.users(id) ON DELETE RESTRICT
);
alter table private.posting_route_case_photos owner to postgres;
alter table private.posting_route_case_photos enable row level security;
CREATE INDEX posting_route_case_photos_visitor_idx ON private.posting_route_case_photos USING btree (visitor_id);
revoke all on private.posting_route_case_photos from public;
