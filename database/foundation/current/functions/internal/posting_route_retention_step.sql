-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_retention_step(p_step text, p_owner uuid, p_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare done integer:=0; n integer;
begin
  -- One account's part of internal.retention_posting_routes, under its lock:
  -- whatever is true now decides, not what the list said.
  if p_step not in('ran_out','visit_ran_out') and p_owner is not null then
    -- A report being sent in right now holds these rows: that account waits.
    perform 1 from auth.users u where u.id=p_owner for update nowait;
    perform 1 from private.posts p where p.owner_id=p_owner order by p.id for update nowait;
    if internal.posting_route_kept(p_owner) then return 0; end if;
  end if;
  if p_step='ran_out' then
    if exists(select 1 from private.posting_route_permissions r where r.id=p_id and r.ended_at is null and r.expires_at<=statement_timestamp())
      and internal.end_posting_route(p_owner,'The approval ran out.') then
      perform internal.pause_posting_route_posts(p_owner); done:=1; end if;
  elsif p_step='visit_ran_out' then
    if exists(select 1 from private.posting_route_cases c where c.id=p_id and c.ended_at is null and c.expires_at<=statement_timestamp())
      and internal.end_posting_route_case(p_id,'expired','ran_out',null) then done:=1; end if;
  elsif p_step='visit_places' then
    update private.posting_route_case_photos p set latitude=null,longitude=null from private.posting_route_cases c
      where c.id=p.case_id and c.id=p_id and c.ended_at<=statement_timestamp()-case c.state when 'approved' then interval '90 days' else interval '30 days' end
        and (p.latitude is not null or p.longitude is not null);
    get diagnostics done=row_count;
  elsif p_step='visit_details' then
    if internal.clear_posting_route_case(p_id) then done:=1; end if;
  elsif p_step='visit_history' then
    delete from private.posting_route_cases c where c.id=p_id and c.cleared_at is not null and c.permission_id is null
      and c.ended_at<=statement_timestamp()-interval '12 months';
    get diagnostics done=row_count;
  elsif p_step='details' then
    update private.posting_route_permissions set approved_name=null,phone=null,sign_in_email=null,address_text=null,registration_number=null,
      details_cleared_at=clock_timestamp() where id=p_id and details_cleared_at is null;
    get diagnostics done=row_count;
    delete from private.posting_route_identities i where i.permission_id=p_id;
    perform internal.clear_posting_route_case(c.id) from private.posting_route_cases c where c.permission_id=p_id;
  elsif p_step='history' then
    if exists(select 1 from private.posting_route_stops s join private.posting_route_stop_holds x on x.stop_id=s.id
        join private.frontend_content_holds h on h.id=x.hold_id where s.permission_id=p_id and h.released_at is null) then return 0; end if;
    delete from private.posting_route_stop_holds x using private.posting_route_stops s where s.id=x.stop_id and s.permission_id=p_id;
    delete from private.posting_route_proposal_events e using private.posting_route_stops s
      where e.kind='restore' and e.target_id=s.id and s.permission_id=p_id;
    delete from private.posting_route_stops s where s.permission_id=p_id;
    delete from private.posting_route_permission_events e where e.permission_id=p_id;
    delete from private.posting_route_cases c where c.permission_id=p_id;
    delete from private.posting_route_permissions r where r.id=p_id;
    get diagnostics done=row_count;
  elsif p_step='checks' then
    if exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner)
      or exists(select 1 from private.posting_route_cases c where c.owner_id=p_owner and c.ended_at is null) then return 0; end if;
    delete from private.posting_route_id_holds h where h.owner_id=p_owner and h.held_at<=statement_timestamp()-interval '12 months';
    get diagnostics done=row_count;
    delete from private.posting_route_staff_answers a where a.owner_id=p_owner and a.answered_at<=statement_timestamp()-interval '12 months';
    get diagnostics n=row_count; done:=done+n;
  elsif p_step='blocks' then
    delete from private.posting_route_blocks b where (b.owner_id=p_owner or (p_owner is null and b.owner_id is null and b.id=p_id)) and b.retain_until<=statement_timestamp();
    get diagnostics done=row_count;
  elsif p_step='proposals' then
    delete from private.posting_route_proposal_events e where e.kind='block_release' and (e.owner_id=p_owner or (p_owner is null and e.owner_id is null and e.id=p_id))
      and e.created_at<=statement_timestamp()-interval '5 years';
    get diagnostics done=row_count;
  else raise exception 'unknown step' using errcode='22023'; end if;
  return done;
end;
$function$;
alter function internal.posting_route_retention_step(text,uuid,uuid) owner to postgres;
revoke all on function internal.posting_route_retention_step(text,uuid,uuid) from public;
