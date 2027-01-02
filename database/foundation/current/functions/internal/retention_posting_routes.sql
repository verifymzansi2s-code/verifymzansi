-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.retention_posting_routes(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare v record; due jsonb:='[]'::jsonb; n integer; failed integer:=0;
  waited text:=current_setting('lock_timeout'); counts jsonb:='{"visit_ran_out":0,"visit_places":0,"visit_details":0,"visit_history":0,"ran_out":0,"details":0,"history":0,"checks":0,"blocks":0,"proposals":0}'::jsonb;
begin
  -- visit_ran_out: a shop visit not finished in time. visit_places, visit_details:
  -- where photos were taken, and what was noted, 30 days after the end (places of
  -- an approval 90 days). visit_history: 12 months, or with its approval.
  -- Codes and typed entries that ran out go at every run.
  -- ran_out: an approval whose time is over has ended. details: 12 months after
  -- the end, the confirmed person and the checked details. history: 5 years
  -- after the end, who did what and when, never while a post is still hidden
  -- by its stop. checks: refused ID checks and staff answers, after 12 months
  -- and as long as an approval of the account is on record. blocks: at their
  -- own end, as ID bans. proposals: 5 years, to release a block. In any order,
  -- so what fails every time never keeps the rest from its turn.
  perform pg_catalog.set_config('lock_timeout','500ms',true);
  begin
    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into due from (
    (select 'ran_out' as step,r.owner_id,r.id from private.posting_route_permissions r
      where r.ended_at is null and r.expires_at<=statement_timestamp() order by random() limit p_limit)
    union all (select 'visit_ran_out',c.owner_id,c.id from private.posting_route_cases c
      where c.ended_at is null and c.expires_at<=statement_timestamp() order by random() limit p_limit)
    union all (select 'visit_places',c.owner_id,c.id from private.posting_route_cases c
      where c.ended_at<=statement_timestamp()-case c.state when 'approved' then interval '90 days' else interval '30 days' end
        and exists(select 1 from private.posting_route_case_photos p where p.case_id=c.id and (p.latitude is not null or p.longitude is not null))
        and not internal.posting_route_kept(c.owner_id) order by random() limit p_limit)
    union all (select 'visit_details',c.owner_id,c.id from private.posting_route_cases c
      where c.ended_at<=statement_timestamp()-interval '30 days' and c.state<>'approved' and c.cleared_at is null
        and not internal.posting_route_kept(c.owner_id) order by random() limit p_limit)
    union all (select 'visit_history',c.owner_id,c.id from private.posting_route_cases c
      where c.ended_at<=statement_timestamp()-interval '12 months' and c.cleared_at is not null and c.permission_id is null
        and not internal.posting_route_kept(c.owner_id) order by random() limit p_limit)
    union all (select 'details',r.owner_id,r.id from private.posting_route_permissions r
      where r.ended_at<=statement_timestamp()-interval '12 months' and r.details_cleared_at is null
        and not internal.posting_route_kept(r.owner_id) order by random() limit p_limit)
    union all (select 'history',r.owner_id,r.id from private.posting_route_permissions r
      where r.ended_at<=statement_timestamp()-interval '5 years' and r.details_cleared_at is not null
        and not internal.posting_route_kept(r.owner_id)
        and not exists(select 1 from private.posting_route_stops s join private.posting_route_stop_holds x on x.stop_id=s.id
          join private.frontend_content_holds h on h.id=x.hold_id where s.permission_id=r.id and h.released_at is null)
      order by random() limit p_limit)
    union all (select 'checks',c.owner_id,null from (
        select h.owner_id,h.held_at as at from private.posting_route_id_holds h where h.held_at<=statement_timestamp()-interval '12 months'
        union all select a.owner_id,a.answered_at from private.posting_route_staff_answers a where a.answered_at<=statement_timestamp()-interval '12 months') c
      where not exists(select 1 from private.posting_route_permissions r where r.owner_id=c.owner_id)
        and not exists(select 1 from private.posting_route_cases o where o.owner_id=c.owner_id and o.ended_at is null) and not internal.posting_route_kept(c.owner_id)
      group by c.owner_id order by random() limit p_limit)
    union all (select 'blocks',b.owner_id,null from private.posting_route_blocks b
      where b.owner_id is not null and b.retain_until<=statement_timestamp() and not internal.posting_route_kept(b.owner_id)
      group by b.owner_id order by random() limit p_limit)
    union all (select 'blocks',null,b.id from private.posting_route_blocks b
      where b.owner_id is null and b.retain_until<=statement_timestamp() order by random() limit p_limit)
    union all (select 'proposals',e.owner_id,null from private.posting_route_proposal_events e
      where e.kind='block_release' and e.owner_id is not null and e.created_at<=statement_timestamp()-interval '5 years' and not internal.posting_route_kept(e.owner_id)
      group by e.owner_id order by random() limit p_limit)
    union all (select 'proposals',null,e.id from private.posting_route_proposal_events e
      where e.kind='block_release' and e.owner_id is null and e.created_at<=statement_timestamp()-interval '5 years' order by random() limit p_limit)
    ) x;
  exception when others then
    -- The rest of the clean-up never waits for, or fails with, this part.
    failed:=1; raise warning 'posting route clean-up not read: %',sqlstate;
  end;
  begin
    -- What was typed goes with its code. A code in use is left for the next run.
    delete from private.posting_route_case_codes c where c.id in(select k.id from private.posting_route_case_codes k
      where k.expires_at<=statement_timestamp() order by k.expires_at limit p_limit for update skip locked);
  exception when others then
    failed:=failed+1; raise warning 'posting route codes not cleaned: %',sqlstate;
  end;
  -- A row in use is left for the next run, without waiting for it.
  perform pg_catalog.set_config('lock_timeout','5ms',true);
  for v in select x.step,x.owner_id,x.id from jsonb_to_recordset(due) x(step text,owner_id uuid,id uuid)
  loop
    if v.owner_id is not null and not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(v.owner_id::text,2408)) then continue; end if;
    -- Each on its own: a failure is counted and tried again at the next run.
    begin
      n:=internal.posting_route_retention_step(v.step,v.owner_id,v.id);
      counts:=jsonb_set(counts,array[v.step],to_jsonb((counts->>v.step)::integer+n));
    exception when lock_not_available then null; -- in use: at the next run
    when others then
      failed:=failed+1;
      raise warning 'posting route clean-up % failed: %',v.step,sqlstate;
    end;
  end loop;
  perform pg_catalog.set_config('lock_timeout',waited,true);
  return counts||jsonb_build_object('failed',failed);
end;
$function$;
alter function internal.retention_posting_routes(integer) owner to postgres;
revoke all on function internal.retention_posting_routes(integer) from public;
