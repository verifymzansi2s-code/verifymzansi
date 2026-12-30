-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.list_my_liked_posts()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
$function$;
alter function internal.list_my_liked_posts() owner to postgres;
revoke all on function internal.list_my_liked_posts() from public;
grant execute on function internal.list_my_liked_posts() to authenticated;
