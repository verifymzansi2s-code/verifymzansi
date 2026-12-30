-- Dashboard reads. Derive the member from the live session, never a supplied id.
begin;

create or replace function internal.list_my_liked_posts()
returns jsonb language plpgsql security definer set search_path to 'pg_catalog'
as $body$
declare
  actor uuid := internal.price_draft_actor();
begin
  return (
    select coalesce(jsonb_agg(to_jsonb(item) - 'created_at' order by item.created_at desc,item.id desc),'[]'::jsonb)
    from (
      select d.post_id as id,d.title,d.area,l.created_at
      from private.post_likes l
      join private.post_search_documents d on d.post_id=l.post_id
      where l.account_id=actor and d.is_visible and d.published_at<=statement_timestamp()
        and (d.visible_until is null or d.visible_until>statement_timestamp())
        and exists (select 1 from private.browse_eligible_posts e where e.id=d.post_id)
      order by l.created_at desc,d.post_id desc
      limit 100
    ) item
  );
end;
$body$;
alter function internal.list_my_liked_posts() owner to postgres;
revoke all on function internal.list_my_liked_posts() from public,anon,authenticated,service_role;
grant execute on function internal.list_my_liked_posts() to authenticated;

create or replace function api.list_my_liked_posts()
returns jsonb language sql stable set search_path to 'pg_catalog'
as $body$ select internal.list_my_liked_posts(); $body$;
alter function api.list_my_liked_posts() owner to postgres;
revoke all on function api.list_my_liked_posts() from public,anon,authenticated,service_role;
grant execute on function api.list_my_liked_posts() to authenticated;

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
