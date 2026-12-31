-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_my_enquiry_totals()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  actor uuid := internal.price_draft_actor();
begin
  return (
    select jsonb_build_object('received',count(*),'unread',count(*) filter (where e.status='new'))
    from private.enquiries e
    where e.owner_id=actor and e.created_at>=
      (((statement_timestamp() at time zone 'Africa/Johannesburg')::date - 29)::timestamp at time zone 'Africa/Johannesburg')
  );
end;
$function$;
alter function internal.get_my_enquiry_totals() owner to postgres;
revoke all on function internal.get_my_enquiry_totals() from public;
grant execute on function internal.get_my_enquiry_totals() to authenticated;
