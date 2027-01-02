-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_proposal_event_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if tg_op='DELETE' then
    if current_setting('vm.retention',true)='on' then return old; end if;
  -- Only the removal of the account itself clears who it was about.
  elsif tg_op='UPDATE' and old.owner_id is not null and new.owner_id is null
    and (to_jsonb(new)-'owner_id')=(to_jsonb(old)-'owner_id')
    and not exists(select 1 from auth.users u where u.id=old.owner_id) then return new; end if;
  raise exception '% is append-only',tg_table_name using errcode='23514';
end;
$function$;
alter function internal.posting_route_proposal_event_guard() owner to postgres;
revoke all on function internal.posting_route_proposal_event_guard() from public;
