-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.save_posting_route_visit_details(p_case uuid, p_version integer, p_name text, p_address text, p_premises text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); x private.posting_route_cases; shop text; place text;
begin
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.price_draft_actor();
  if x.owner_id<>actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  if x.details_frozen_at is not null then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if p_premises is null or p_premises not in('standalone_shop','mall_store') then
    raise exception 'a shop with its own premises is required' using errcode='22023'; end if;
  shop:=internal.posting_route_text(p_name,2,120); place:=internal.posting_route_text(p_address,5,300);
  if char_length(internal.posting_route_address_key(place))<5 then raise exception 'a full address is required' using errcode='22023'; end if;
  update private.posting_route_cases c set state='drafting',version=c.version+1,
    details=jsonb_build_object('name',shop,'address',place,'premises',p_premises) where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'details_saved',actor);
  return jsonb_build_object('case_id',x.id,'state','drafting','version',x.version+1);
end;
$function$;
alter function internal.save_posting_route_visit_details(uuid,integer,text,text,text) owner to postgres;
revoke all on function internal.save_posting_route_visit_details(uuid,integer,text,text,text) from public;
