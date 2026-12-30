-- Dashboard reads. Derive the member from the live session, never a supplied id.
begin;

create or replace function internal.get_my_enquiry_totals()
returns jsonb language plpgsql security definer set search_path to 'pg_catalog'
as $body$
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
$body$;
alter function internal.get_my_enquiry_totals() owner to postgres;
revoke all on function internal.get_my_enquiry_totals() from public,anon,authenticated,service_role;
grant execute on function internal.get_my_enquiry_totals() to authenticated;

create or replace function api.get_my_enquiry_totals()
returns jsonb language sql stable set search_path to 'pg_catalog'
as $body$ select internal.get_my_enquiry_totals(); $body$;
alter function api.get_my_enquiry_totals() owner to postgres;
revoke all on function api.get_my_enquiry_totals() from public,anon,authenticated,service_role;
grant execute on function api.get_my_enquiry_totals() to authenticated;

commit;
