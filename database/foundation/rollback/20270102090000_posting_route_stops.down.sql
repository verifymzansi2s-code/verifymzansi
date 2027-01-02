-- Reviewed rollback for updates/20270102090000_posting_route_stops.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. The website needs no change. It
-- puts back the earlier bodies, the view and the table checks and removes the new
-- triggers, functions, column and tables. It refuses (55000) once anything was
-- recorded for a posting route: an approval, a stop, a hold or a setting other
-- than off. It also refuses once a part of the update was changed, or another
-- function uses the new ones; fix forward then.
begin;
set local lock_timeout='5s';

do $$
declare fn record; body text; tables text; dependants text; waiting boolean:=true; done boolean:=true;
begin
  -- Hold the functions until the end: this rewrites each one's catalogue row
  -- with the setting it already has, so another transaction that replaces one of
  -- them waits or stops, and what is checked below is what is replaced.
  for fn in select to_regprocedure(v.signature) as signature from (values
      ('internal.posting_route_permission_guard()'),
      ('internal.posting_route_ban_effect()'),
      ('internal.assert_posting_route_staff(uuid,uuid,text)'),
      ('internal.propose_posting_route_block_release(uuid,text)'),
      ('internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean)'),
      ('internal.record_posting_route_staff_answer(uuid,boolean)'),
      ('internal.finish_posting_route_lift(uuid)'),
      ('internal.assess_identity_upload(uuid,text,text,text)'),
      ('internal.release_frontend_content_hold(uuid,integer,text)'),
      ('internal.close_account_evidence(uuid)'),
      ('internal.retention_staff_records(integer)'),
      ('internal.run_retention(integer)'),
      ('internal.frontend_privacy_export_data(uuid)'),
      ('internal.identity_upload_assessment(uuid,text,text,text,timestamp with time zone)'),
      ('internal.posting_route_reason(text)'),
      ('internal.assert_posting_route_block_staff(uuid,uuid)'),
      ('internal.lift_frontend_content_hold(uuid,uuid,text)'),
      ('internal.posting_route_stop_guard()'),
      ('internal.stop_posting_route(uuid,text)'),
      ('internal.propose_posting_route_restore(uuid,text)'),
      ('internal.review_posting_route_restore(uuid,timestamp with time zone,boolean)'),
      ('internal.end_posting_route(uuid,text)'),
      ('internal.posting_route_kept(uuid)'),
      ('internal.posting_route_proposal_event_guard()'),
      ('internal.posting_route_retention_step(text,uuid,uuid)'),
      ('internal.retention_posting_routes(integer)')
    ) v(signature) where to_regprocedure(v.signature) is not null loop
    if (select p.proisstrict from pg_proc p where p.oid=fn.signature) then
      raise exception 'posting route stops rollback precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
    execute format('alter function %s called on null input',fn.signature);
  end loop;
  for fn in select * from (values
      ('internal.posting_route_permission_guard()','e938fc7203fa361d289505b977a2f03e','d5276625071e59269d11098f087cc28a',false,'','vv'),
      ('internal.posting_route_ban_effect()','8bb033bfdf824ce4a306f77203b347eb','640f6811e60dbd804feb8ea7f69cde7b',false,'','vv'),
      ('internal.assert_posting_route_staff(uuid,uuid,text)','87dfd121f77b6f13f624519b2cdec11a','13f4c6f1584db8630bf9342f38746aaf',false,'','vv'),
      ('internal.propose_posting_route_block_release(uuid,text)','2671df9edae9034cd464543576afa27a','2a562c3f75996197d67174f1d91dc303',false,'','vv'),
      ('internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean)','6f613a6ea35d949e49c6fffe5a0723ae','cd103d4e1d5613b086fb40a95a203897',false,'','vv'),
      ('internal.record_posting_route_staff_answer(uuid,boolean)','6ddfa0b15816e767ea406f08e946cf54','abafbcdd96261fc09edf1cc45ee052e1',false,'','vv'),
      ('internal.finish_posting_route_lift(uuid)','041a0f13302984509b9e8a169323490b','ae8071e26b64b42fc7c54fdd2f14672a',false,'','vv'),
      ('internal.assess_identity_upload(uuid,text,text,text)','adb182d0629314c7fe7e08e98d2383f2','e2f8a7804f2ee719cafa82ab41913edf',true,'service_role','sv'),
      ('internal.release_frontend_content_hold(uuid,integer,text)','099c9915eee1b29047add1d253953ef2','3429fe16a0e6803c7c0569d4d16150fc',true,'','vv'),
      ('internal.close_account_evidence(uuid)','1b447b3fe8805138814c3cdb0ceb6daa','a9fbef0825c04103752b3a03de07a913',true,'service_role','vv'),
      ('internal.retention_staff_records(integer)','496ec58ab0c97bea017cbbf66a583575','a2be9a96c8b4e9185b57d3f685912c73',true,'','vv'),
      ('internal.run_retention(integer)','dec83be8e04e5283c9c73c50afd88d2a','d723bf1af2c45713feba924693ac28df',true,'service_role','vv'),
      ('internal.frontend_privacy_export_data(uuid)','d4de40977f9756e0befdd066e42b448a','d2788d0a0105a4454ed96bdd4f02a748',false,'','ss'),
      ('internal.staff_actor(text)','269f0871f156f57c029cedcab72f6c3f','269f0871f156f57c029cedcab72f6c3f',true,'','vv'),
      ('internal.append_only_guard()','dfac5657b00f4d86a399e04e44d2ea59','dfac5657b00f4d86a399e04e44d2ea59',false,'','vv'),
      ('internal.lock_verification_subject(uuid)','7b86872a4f8c8495ab393817fe360853','7b86872a4f8c8495ab393817fe360853',false,'','vv'),
      ('internal.current_verified_identity(uuid)','21ddcbe302db51a56431583aedae6957','21ddcbe302db51a56431583aedae6957',false,'','vv'),
      ('internal.posting_route_mode(text)','7f16f23615938c078778aa959ae84131','7f16f23615938c078778aa959ae84131',false,'','ss'),
      ('internal.posting_route_related(uuid,uuid)','d5cb811b5568d9abff6b0bad94e3ec43','d5cb811b5568d9abff6b0bad94e3ec43',false,'','ss'),
      ('internal.posting_permission_key(uuid,uuid)','e68443e62e1e9a76d40ab6b4a264c0a6','e68443e62e1e9a76d40ab6b4a264c0a6',false,'','vv'),
      ('internal.retention_reason(text)','e452f846d3d2bcff13706c6e315bb53b','e452f846d3d2bcff13706c6e315bb53b',false,'','vv'),
      ('internal.audit_reason(text)','3c0489dd22dd648ed557bcb0272294cb','3c0489dd22dd648ed557bcb0272294cb',false,'','ii'),
      ('internal.write_post_projection(uuid)','aea4b9d7f9b4aa62308d71f6061abdd4','aea4b9d7f9b4aa62308d71f6061abdd4',false,'','vv'),
      ('internal.identity_upload_assessment(uuid,text,text,text,timestamp with time zone)',null::text,'cf3e6d3420d7a21a076d1511b643436c',false,'','ss'),
      ('internal.posting_route_reason(text)',null::text,'1256fa235c06ba8a47fbe2a1979e3a60',false,'','vv'),
      ('internal.assert_posting_route_block_staff(uuid,uuid)',null::text,'8900d76dce99b3bdfd9119411fef530e',false,'','vv'),
      ('internal.lift_frontend_content_hold(uuid,uuid,text)',null::text,'2047c21613b05a62ba69cbe4d5cfad63',false,'','vv'),
      ('internal.posting_route_stop_guard()',null::text,'ece6e533c9a0af4fb1b5889be3b1844f',false,'','vv'),
      ('internal.stop_posting_route(uuid,text)',null::text,'bbbcff0a993f33b66b95ea95b5fd8809',false,'','vv'),
      ('internal.propose_posting_route_restore(uuid,text)',null::text,'d6812e7018cd7e75c3be3b7abb52ce0f',false,'','vv'),
      ('internal.review_posting_route_restore(uuid,timestamp with time zone,boolean)',null::text,'fb05723d3342f4a38ff85ae11d52d57d',false,'','vv'),
      ('internal.end_posting_route(uuid,text)',null::text,'ce6f228ce471c722e8c4eb5c9839dbc2',false,'','vv'),
      ('internal.posting_route_kept(uuid)',null::text,'2b545169498afd3a5a4c4dc4a10b4800',false,'','ss'),
      ('internal.posting_route_proposal_event_guard()',null::text,'758b566dba7c10044d01826f1e1cd63a',false,'','vv'),
      ('internal.posting_route_retention_step(text,uuid,uuid)',null::text,'5b87a84d7b23ea944388722e63e4d2cc',false,'','vv'),
      ('internal.retention_posting_routes(integer)',null::text,'608df4b35bc73ddafded910ddde68ea4',false,'','vv')
    ) v(signature,reviewed,applied,definer,member,volatility) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(fn.signature);
    waiting:=waiting and body is not distinct from fn.reviewed;
    done:=done and body is not distinct from fn.applied;
    if body is distinct from fn.reviewed and body is distinct from fn.applied then
      raise exception 'posting route stops rollback precondition: % is not the reviewed body (%)',fn.signature,coalesce(body,'missing') using errcode='55000';
    end if;
    -- "create or replace" and the grants below would put these back silently.
    if body is not null and (not exists(select 1 from pg_proc p where p.oid=to_regprocedure(fn.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=fn.definer and not p.proisstrict
        and p.provolatile=substr(fn.volatility,case when md5(replace(p.prosrc,E'\r\n',E'\n'))=fn.applied then 2 else 1 end,1)::"char"
        and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(fn.signature),'execute') <> (fn.member=r.role)
          or has_function_privilege(r.role,to_regprocedure(fn.signature),'execute with grant option'))) then
      raise exception 'posting route stops rollback precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
  end loop;
  tables:=(select md5(string_agg(x.line,E'\n' order by x.line collate "C")) from (
      select 'column '||c.relname||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||' '||a.attnotnull||' '||coalesce(pg_get_expr(d.adbin,d.adrelid),'') as line
        from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
          left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
        where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_stops','posting_route_stop_holds','posting_route_proposal_events','posting_route_permissions','posting_route_id_holds','posting_route_settings') and c.relkind='r'
      union all select 'table '||c.relname||' '||c.relrowsecurity||' '||pg_get_userbyid(c.relowner)||' '||
          exists(select 1 from unnest(array['anon','authenticated','service_role']) r(role) where has_any_column_privilege(r.role,c.oid,'select,insert,update,references')
            or has_table_privilege(r.role,c.oid,'delete,truncate,trigger'))
        from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_stops','posting_route_stop_holds','posting_route_proposal_events','posting_route_permissions','posting_route_id_holds','posting_route_settings','frontend_staff_nonpayment_audit_events') and c.relkind in ('r','v')
      union all select 'constraint '||k.conname||' '||k.convalidated||' '||pg_get_constraintdef(k.oid) from pg_constraint k
        where k.conrelid in (select c.oid from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_stops','posting_route_stop_holds','posting_route_proposal_events','posting_route_permissions','posting_route_id_holds','posting_route_settings')) and k.contype<>'n'
      union all select 'index '||pg_get_indexdef(i.indexrelid)||' '||i.indisvalid from pg_index i
        where i.indrelid in (select c.oid from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_stops','posting_route_stop_holds','posting_route_proposal_events','posting_route_permissions','posting_route_id_holds','posting_route_settings'))
      union all select 'trigger '||t.tgenabled::text||' '||pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where not t.tgisinternal and c.relnamespace='private'::regnamespace and c.relname in ('posting_route_stops','posting_route_stop_holds','posting_route_proposal_events','posting_route_permissions','posting_route_id_holds','posting_route_settings')
      union all select 'view '||coalesce(array_to_string(c.reloptions,','),'')||' '||pg_get_viewdef(c.oid) from pg_class c
        where c.relnamespace='private'::regnamespace and c.relname='frontend_staff_nonpayment_audit_events') x);
  if not done or tables is distinct from '7572ebbe35abc96792048481e98da380' then
    raise exception 'posting route stops rollback precondition: this is not the unchanged update; fix forward' using errcode='55000'; end if;
  -- Postgres does not record which functions a function body calls.
  select string_agg(p.oid::regprocedure::text,', ' order by p.oid::regprocedure::text) into dependants
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in('api','internal','private','public')
      and coalesce(pg_get_function_sqlbody(p.oid),p.prosrc) ~* 'posting_route_stops|posting_route_stop_holds|posting_route_proposal_events|details_cleared_at|identity_upload_assessment|posting_route_reason|assert_posting_route_block_staff|lift_frontend_content_hold|posting_route_stop_guard|stop_posting_route|propose_posting_route_restore|review_posting_route_restore|end_posting_route|posting_route_kept|posting_route_proposal_event_guard|posting_route_retention_step|retention_posting_routes'
      and p.oid not in(select to_regprocedure(v.signature)::oid from (values
        ('internal.posting_route_permission_guard()'),
        ('internal.posting_route_ban_effect()'),
        ('internal.assert_posting_route_staff(uuid,uuid,text)'),
        ('internal.propose_posting_route_block_release(uuid,text)'),
        ('internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean)'),
        ('internal.record_posting_route_staff_answer(uuid,boolean)'),
        ('internal.finish_posting_route_lift(uuid)'),
        ('internal.assess_identity_upload(uuid,text,text,text)'),
        ('internal.release_frontend_content_hold(uuid,integer,text)'),
        ('internal.close_account_evidence(uuid)'),
        ('internal.retention_staff_records(integer)'),
        ('internal.run_retention(integer)'),
        ('internal.frontend_privacy_export_data(uuid)'),
        ('internal.identity_upload_assessment(uuid,text,text,text,timestamp with time zone)'),
        ('internal.posting_route_reason(text)'),
        ('internal.assert_posting_route_block_staff(uuid,uuid)'),
        ('internal.lift_frontend_content_hold(uuid,uuid,text)'),
        ('internal.posting_route_stop_guard()'),
        ('internal.stop_posting_route(uuid,text)'),
        ('internal.propose_posting_route_restore(uuid,text)'),
        ('internal.review_posting_route_restore(uuid,timestamp with time zone,boolean)'),
        ('internal.end_posting_route(uuid,text)'),
        ('internal.posting_route_kept(uuid)'),
        ('internal.posting_route_proposal_event_guard()'),
        ('internal.posting_route_retention_step(text,uuid,uuid)'),
        ('internal.retention_posting_routes(integer)')
      ) v(signature));
  if dependants is not null then
    raise exception 'posting route stops rollback precondition: other functions use the new ones: %; fix forward',dependants using errcode='55000'; end if;
  -- Nothing may be recorded between the check and the end of the rollback.
  lock table private.posting_route_settings,private.posting_route_stops,
    private.posting_route_stop_holds,
    private.posting_route_proposal_events,
    private.posting_route_permissions,
    private.posting_route_id_holds,
    private.posting_route_permission_events,
    private.posting_route_identities,
    private.posting_route_staff_answers,
    private.posting_route_blocks in access exclusive mode;
  if exists(select 1 from private.posting_route_settings s where s.mode<>'off')
    or exists(select 1 from private.posting_route_stops)
    or exists(select 1 from private.posting_route_stop_holds)
    or exists(select 1 from private.posting_route_proposal_events)
    or exists(select 1 from private.posting_route_permissions)
    or exists(select 1 from private.posting_route_id_holds)
    or exists(select 1 from private.posting_route_permission_events)
    or exists(select 1 from private.posting_route_identities)
    or exists(select 1 from private.posting_route_staff_answers)
    or exists(select 1 from private.posting_route_blocks) then
    raise exception 'posting route stops rollback precondition: posting route records exist; keep them and fix forward' using errcode='55000';
  end if;
end$$;

create or replace view private.frontend_staff_nonpayment_audit_events with (security_invoker=true) as
 SELECT 'moderation:'::text || m.id::text AS id,
    m.decided_at AS occurred_at,
    m.staff_id AS actor_id,
    m.post_id AS target_id,
    'post'::text AS target_type,
        CASE
            WHEN m.self_approved THEN 'post:self_approved'::text
            ELSE 'post:'::text || m.decision
        END AS action,
    m.reason
   FROM private.moderation_log m
UNION ALL
 SELECT 'evidence_access:'::text || e.id::text AS id,
    e.accessed_at AS occurred_at,
    e.staff_id AS actor_id,
    e.case_id AS target_id,
    'case'::text AS target_type,
    'evidence:read'::text AS action,
    e.purpose AS reason
   FROM private.evidence_access_log e
UNION ALL
 SELECT 'decision_proposed:'::text || d.id::text AS id,
    d.proposed_at AS occurred_at,
    d.proposed_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:proposed'::text AS action,
    NULL::text AS reason
   FROM private.decisions d
UNION ALL
 SELECT 'decision_approved:'::text || d.id::text AS id,
    d.approved_at AS occurred_at,
    d.approved_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:approved'::text AS action,
    NULL::text AS reason
   FROM private.decisions d
  WHERE d.approved_at IS NOT NULL
UNION ALL
 SELECT 'decision_withdrawn:'::text || d.id::text AS id,
    d.withdrawn_at AS occurred_at,
    d.withdrawn_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:withdrawn'::text AS action,
    d.withdrawal_reason AS reason
   FROM private.decisions d
  WHERE d.withdrawn_at IS NOT NULL
UNION ALL
 SELECT 'organisation:'::text || o.id::text AS id,
    o.created_at AS occurred_at,
    o.actor_id,
    o.organisation_id AS target_id,
    'organisation'::text AS target_type,
    'organisation:'::text || o.action AS action,
    o.reason
   FROM private.organisation_events o
UNION ALL
 SELECT 'partner:'::text || p.id::text AS id,
    p.created_at AS occurred_at,
    p.actor_id,
    p.partner_id AS target_id,
    'partner'::text AS target_type,
    'partner:'::text || p.action AS action,
    p.reason
   FROM private.partner_events p
UNION ALL
 SELECT 'queue:'::text || q.id::text AS id,
    q.created_at AS occurred_at,
    q.actor_id,
    COALESCE(q.post_id, q.report_id) AS target_id,
        CASE
            WHEN q.post_id IS NULL THEN 'report'::text
            ELSE 'post'::text
        END AS target_type,
    'queue:'::text || q.event AS action,
    q.reason
   FROM private.queue_claim_events q
UNION ALL
 SELECT 'staff_granted:'::text || r.id::text AS id,
    r.granted_at AS occurred_at,
    r.granted_by AS actor_id,
    r.user_id AS target_id,
    'account'::text AS target_type,
    'staff:granted'::text AS action,
    NULL::text AS reason
   FROM private.staff_roles r
UNION ALL
 SELECT 'staff_revoked:'::text || r.id::text AS id,
    r.revoked_at AS occurred_at,
    r.revoked_by AS actor_id,
    r.user_id AS target_id,
    'account'::text AS target_type,
    'staff:revoked'::text AS action,
    NULL::text AS reason
   FROM private.staff_roles r
  WHERE r.revoked_at IS NOT NULL
UNION ALL
 SELECT 'governance_note:'::text || g.id::text AS id,
    g.created_at AS occurred_at,
    g.actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'governance:'::text || g.action AS action,
    g.reason
   FROM private.frontend_governance_events g
     JOIN private.decisions d ON d.id = g.decision_id
UNION ALL
 SELECT 'feature_flag:'::text || f.id::text AS id,
    f.created_at AS occurred_at,
    f.actor_id,
    f.flag_id AS target_id,
    'feature_flag'::text AS target_type,
    'feature_flag:updated'::text AS action,
    f.reason
   FROM private.frontend_feature_flag_events f
UNION ALL
 SELECT 'evidence_claim:'::text || h.id::text AS id,
    h.created_at AS occurred_at,
    h.actor_id,
    h.case_id AS target_id,
    'case'::text AS target_type,
    'queue:'::text || h.event AS action,
    h.reason
   FROM private.frontend_evidence_claim_events h
UNION ALL
 SELECT 'report_action:'::text || r.id::text AS id,
    r.created_at AS occurred_at,
    r.actor_id,
    r.report_id AS target_id,
    'report'::text AS target_type,
    ('report:'::text || r.action) ||
        CASE r.status
            WHEN 'proposed'::text THEN '_proposed'::text
            WHEN 'emergency_applied'::text THEN '_emergency'::text
            ELSE ''::text
        END AS action,
    r.reason
   FROM private.frontend_report_action_receipts r
UNION ALL
 SELECT 'appeal_submit:'::text || a.id AS id,
    a.created_at AS occurred_at,
    a.appellant_id AS actor_id,
    a.appellant_id AS target_id,
    'account'::text AS target_type,
    'appeal:submitted'::text AS action,
    NULL::text AS reason
   FROM private.frontend_appeals a
UNION ALL
 SELECT 'appeal_review:'::text || a.id AS id,
    a.resolved_at AS occurred_at,
    a.reviewer_id AS actor_id,
    a.appellant_id AS target_id,
    'account'::text AS target_type,
    'appeal:'::text || a.status AS action,
    a.reviewer_rationale AS reason
   FROM private.frontend_appeals a
  WHERE a.resolved_at IS NOT NULL
UNION ALL
 SELECT 'restriction_lift:'::text || x.id AS id,
    x.lifted_at AS occurred_at,
    x.lifted_by AS actor_id,
    x.account_id AS target_id,
    'account'::text AS target_type,
    'restriction:lifted'::text AS action,
    x.lift_reason AS reason
   FROM private.frontend_account_restrictions x
  WHERE x.lifted_at IS NOT NULL
UNION ALL
 SELECT 'privacy_request:'::text || e.id AS id,
    e.occurred_at,
    e.actor_id,
    e.request_id AS target_id,
    'case'::text AS target_type,
    'privacy:'::text || e.action AS action,
    NULL::text AS reason
   FROM private.privacy_request_events e
UNION ALL
 SELECT 'staff_role_proposal:'::text || x.id AS id,
    x.created_at AS occurred_at,
    x.proposer_id AS actor_id,
    x.target_id,
    'account'::text AS target_type,
    'staff_role:proposed'::text AS action,
    x.reason
   FROM private.frontend_staff_role_changes x
  WHERE NOT x.direct_removal
UNION ALL
 SELECT 'staff_role_outcome:'::text || x.id AS id,
    x.decided_at AS occurred_at,
    x.reviewer_id AS actor_id,
    x.target_id,
    'account'::text AS target_type,
    'staff_role:'::text || x.status AS action,
    COALESCE(x.note, x.reason) AS reason
   FROM private.frontend_staff_role_changes x
  WHERE x.status <> 'proposed'::text
UNION ALL
 SELECT 'account_lookup:'::text || l.id::text AS id,
    l.looked_up_at AS occurred_at,
    l.staff_id AS actor_id,
    l.account_id AS target_id,
    'account'::text AS target_type,
    'account:looked_up'::text AS action,
        CASE
            WHEN l.account_id IS NULL THEN 'No account found'::text
            ELSE NULL::text
        END AS reason
   FROM private.staff_account_lookups l
UNION ALL
 SELECT 'post_take_down:'::text || h.id::text AS id,
    h.applied_at AS occurred_at,
    h.actor_id,
    h.post_id AS target_id,
    'post'::text AS target_type,
    'post:taken_down'::text AS action,
    h.reason
   FROM private.frontend_content_holds h
  WHERE NOT (EXISTS ( SELECT 1
           FROM private.frontend_report_action_receipts r
          WHERE r.id = h.id))
UNION ALL
 SELECT 'member_invitation:'::text || i.id::text AS id,
    i.created_at AS occurred_at,
    i.actor_id,
    NULL::uuid AS target_id,
    'member_invitation'::text AS target_type,
    'member_invitation:'::text ||
        CASE i.action
            WHEN 'invite'::text THEN 'sent'::text
            WHEN 'renew'::text THEN 'renewed'::text
            ELSE 'withdrawn'::text
        END AS action,
    NULL::text AS reason
   FROM private.member_invitation_events i
UNION ALL
 SELECT 'identity_check_mode:'::text || m.id::text AS id,
    m.changed_at AS occurred_at,
    m.changed_by AS actor_id,
    NULL::uuid AS target_id,
    'setting'::text AS target_type,
    'identity_check:mode_changed'::text AS action,
    (((replace(m.from_mode, '_'::text, ' '::text) || ' to '::text) || replace(m.to_mode, '_'::text, ' '::text)) || ': '::text) || internal.audit_reason(m.reason) AS reason
   FROM private.identity_check_mode_events m
UNION ALL
 SELECT 'signup_mode:'::text || m.id::text AS id,
    m.changed_at AS occurred_at,
    m.changed_by AS actor_id,
    NULL::uuid AS target_id,
    'setting'::text AS target_type,
    'signup:mode_changed'::text AS action,
    (((replace(m.from_mode, '_'::text, ' '::text) || ' to '::text) || replace(m.to_mode, '_'::text, ' '::text)) || ': '::text) || internal.audit_reason(m.reason) AS reason
   FROM private.signup_mode_events m
UNION ALL
 SELECT 'support_ticket:'::text || md5((t.ticket_id::text || ':'::text) || t.revision::text) AS id,
    t.created_at AS occurred_at,
    t.actor_id,
    t.ticket_id AS target_id,
    'support_ticket'::text AS target_type,
    'support_ticket:status_changed'::text AS action,
    'Status: '::text || replace(t.status, '_'::text, ' '::text) AS reason
   FROM private.support_ticket_events t
UNION ALL
 SELECT 'social_share:'::text || s.id::text AS id,
    s.recorded_at AS occurred_at,
    s.staff_id AS actor_id,
    s.post_id AS target_id,
    'post'::text AS target_type,
    'social_share:'::text || s.action AS action,
        CASE s.platform
            WHEN 'facebook'::text THEN 'Facebook'::text
            WHEN 'instagram'::text THEN 'Instagram'::text
            WHEN 'tiktok'::text THEN 'TikTok'::text
            WHEN 'youtube'::text THEN 'YouTube'::text
            ELSE s.platform
        END AS reason
   FROM private.social_share_posting_events s
UNION ALL
 SELECT (('phone_release_'::text || v.step) || ':'::text) || n.release_key AS id,
        CASE v.step
            WHEN 'proposed'::text THEN n.release_proposed_at
            ELSE n.released_at
        END AS occurred_at,
        CASE v.step
            WHEN 'proposed'::text THEN n.release_proposed_by
            ELSE n.released_by
        END AS actor_id,
    NULL::uuid AS target_id,
    'phone_number'::text AS target_type,
    'phone_release:'::text || v.step AS action,
    NULL::text AS reason
   FROM ( SELECT md5(EXTRACT(epoch FROM b.release_proposed_at)::text ||
                CASE
                    WHEN (EXISTS ( SELECT 1
                       FROM private.banned_phone_numbers o
                      WHERE o.release_proposed_at = b.release_proposed_at AND o.phone <> b.phone)) THEN ((':'::text || min(b.identity_hmac)) || ':'::text) || b.phone
                    ELSE ''::text
                END) AS release_key,
            b.release_proposed_at,
            min(b.release_proposed_by::text)::uuid AS release_proposed_by,
            min(b.released_at) AS released_at,
            min(b.released_by::text)::uuid AS released_by
           FROM private.banned_phone_numbers b
          WHERE b.released_at IS NOT NULL
          GROUP BY b.phone, b.release_proposed_at) n
     CROSS JOIN ( VALUES ('proposed'::text), ('approved'::text)) v(step)
UNION ALL
 SELECT 'identity_accepted:'::text || f.id::text AS id,
    f.reviewed_at AS occurred_at,
    f.reviewed_by AS actor_id,
    s.case_id AS target_id,
    'case'::text AS target_type,
    'verification:identity_accepted'::text AS action,
    NULL::text AS reason
   FROM private.accepted_identity_facts f
     JOIN private.verification_identity_submissions s ON s.id = f.submission_id
  WHERE f.reviewed_by IS NOT NULL AND f.decision_id IS NULL
UNION ALL
 SELECT 'verification_return:'::text || r.id::text AS id,
    r.created_at AS occurred_at,
    r.reviewer_id AS actor_id,
    r.case_id AS target_id,
    'case'::text AS target_type,
    'verification:'::text ||
        CASE r.decision
            WHEN 'rejected'::text THEN 'rejected'::text
            ELSE 'returned'::text
        END AS action,
    NULL::text AS reason
   FROM private.verification_return_requests r
UNION ALL
 SELECT 'business_check:'::text || c.id::text AS id,
    c.decided_at AS occurred_at,
    c.reviewed_by AS actor_id,
    c.id AS target_id,
    'case'::text AS target_type,
    'business_check:'::text ||
        CASE
            WHEN c.status = 'rejected'::text THEN 'rejected'::text
            ELSE 'approved'::text
        END AS action,
        CASE c.kind
            WHEN 'seen'::text THEN 'Business viewing'::text
            ELSE 'Company registration'::text
        END AS reason
   FROM private.frontend_business_checks c
  WHERE c.reviewed_by IS NOT NULL AND c.decided_at IS NOT NULL AND (c.status = 'approved'::text OR c.revoked_at IS NOT NULL OR c.status = 'rejected'::text AND c.reason_code IS DISTINCT FROM 'documents_expired'::text)
UNION ALL
 SELECT 'business_check_ended:'::text || c.id::text AS id,
    c.revoked_at AS occurred_at,
    m.author_id AS actor_id,
    c.id AS target_id,
    'case'::text AS target_type,
    'business_check:ended'::text AS action,
        CASE c.kind
            WHEN 'seen'::text THEN 'Business viewing'::text
            ELSE 'Company registration'::text
        END ||
        CASE
            WHEN m.author_id IS NULL THEN '. The staff member is no longer on record'::text
            ELSE ''::text
        END AS reason
   FROM private.frontend_business_checks c
     LEFT JOIN LATERAL ( SELECT x.author_id
           FROM private.frontend_business_check_messages x
          WHERE x.check_id = c.id AND x.author_role = 'staff'::text AND x.created_at >= c.revoked_at
          ORDER BY x.created_at, x.id
         LIMIT 1) m ON true
  WHERE c.revoked_at IS NOT NULL
UNION ALL
 SELECT 'content_hold_release:'::text || h.id::text AS id,
    h.released_at AS occurred_at,
    h.released_by AS actor_id,
    h.post_id AS target_id,
    'post'::text AS target_type,
    'post:hold_released'::text AS action,
    internal.audit_reason(h.release_reason) AS reason
   FROM private.frontend_content_holds h
  WHERE h.released_by IS NOT NULL
UNION ALL
 SELECT 'legal_hold_placed:'::text || h.id::text AS id,
    h.placed_at AS occurred_at,
    h.placed_by AS actor_id,
    h.subject_id AS target_id,
    'account'::text AS target_type,
    'legal_hold:placed'::text AS action,
    internal.audit_reason(h.reason) AS reason
   FROM private.legal_holds h
UNION ALL
 SELECT 'legal_hold_released:'::text || h.id::text AS id,
    h.released_at AS occurred_at,
    h.released_by AS actor_id,
    h.subject_id AS target_id,
    'account'::text AS target_type,
    'legal_hold:released'::text AS action,
    NULL::text AS reason
   FROM private.legal_holds h
  WHERE h.released_by IS NOT NULL
UNION ALL
 SELECT 'fraud_hold_placed:'::text || h.id::text AS id,
    h.placed_at AS occurred_at,
    h.placed_by AS actor_id,
    h.case_id AS target_id,
    'case'::text AS target_type,
    'fraud_hold:placed'::text AS action,
    internal.audit_reason(h.reason) AS reason
   FROM private.evidence_fraud_holds h
UNION ALL
 SELECT 'fraud_hold_closed:'::text || h.id::text AS id,
    h.closed_at AS occurred_at,
    h.closed_by AS actor_id,
    h.case_id AS target_id,
    'case'::text AS target_type,
    'fraud_hold:closed'::text AS action,
    internal.audit_reason(h.close_reason) AS reason
   FROM private.evidence_fraud_holds h
  WHERE h.closed_by IS NOT NULL
UNION ALL
 SELECT 'cost_alarm:'::text || a.id::text AS id,
    a.acknowledged_at AS occurred_at,
    a.acknowledged_by AS actor_id,
    a.id AS target_id,
    'cost_alarm'::text AS target_type,
    'cost_alarm:acknowledged'::text AS action,
    (((replace(a.metric, '_'::text, ' '::text) || ', '::text) || a.level) || ', '::text) || a.period AS reason
   FROM private.cost_alarms a
  WHERE a.acknowledged_by IS NOT NULL
UNION ALL
 SELECT 'organisation_registration:'::text || r.id::text AS id,
    r.decided_at AS occurred_at,
    r.decided_by AS actor_id,
    r.id AS target_id,
    'organisation_registration'::text AS target_type,
    'organisation_registration:refused'::text AS action,
    internal.audit_reason(r.decision_reason) AS reason
   FROM private.organisation_registrations r
  WHERE r.status = 'refused'::text AND r.decided_by IS NOT NULL
UNION ALL
 SELECT 'organisation_note:'::text || n.id::text AS id,
    n.created_at AS occurred_at,
    n.author_id AS actor_id,
    n.organisation_id AS target_id,
    'organisation'::text AS target_type,
    'organisation:note_added'::text AS action,
    NULL::text AS reason
   FROM private.organisation_notes n
UNION ALL
 SELECT 'duplicate_flag:'::text || r.id::text AS id,
    r.created_at AS occurred_at,
    r.duplicate_created_by AS actor_id,
    r.id AS target_id,
    'report'::text AS target_type,
    'report:duplicate_flagged'::text AS action,
    internal.audit_reason(r.description) AS reason
   FROM private.reports r
  WHERE r.report_origin = 'staff'::text AND r.duplicate_created_by IS NOT NULL
UNION ALL
 SELECT 'duplicate_flag_outcome:'::text || r.id::text AS id,
    r.resolved_at AS occurred_at,
    r.resolved_by AS actor_id,
    r.id AS target_id,
    'report'::text AS target_type,
    'report:'::text || r.status AS action,
    internal.audit_reason(r.resolution_note) AS reason
   FROM private.reports r
  WHERE r.report_origin = 'staff'::text AND r.resolved_by IS NOT NULL AND NOT (EXISTS ( SELECT 1
           FROM private.frontend_report_action_receipts x
          WHERE x.report_id = r.id));
alter view private.frontend_staff_nonpayment_audit_events owner to postgres;
revoke all on private.frontend_staff_nonpayment_audit_events from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_permission_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
-- address_key is generated after this trigger.
declare life constant text[]:=array['expires_at','paused_at','pause_reason','stopped_at','stop_reason','ended_at','end_reason','address_key'];
begin
  if tg_op='UPDATE' then
    -- Only a pause, a stop, the end or an earlier expiry may be recorded. Any
    -- other change, and a longer term, is a new approval.
    if (to_jsonb(new)-life) is distinct from (to_jsonb(old)-life) or new.expires_at>old.expires_at then
      raise exception 'an approval is not changed' using errcode='23514'; end if;
    if old.ended_at is not null and (to_jsonb(new)-'address_key'::text) is distinct from (to_jsonb(old)-'address_key'::text) then
      raise exception 'an ended approval stays ended' using errcode='23514'; end if;
    if old.stopped_at is not null and (new.stopped_at,new.stop_reason) is distinct from (old.stopped_at,old.stop_reason) then
      raise exception 'a stop is not undone here' using errcode='23514'; end if;
    return new;
  end if;
  perform internal.lock_evidence_subject(new.owner_id);
  -- No change of name while this is being given.
  perform 1 from private.profiles p where p.account_id=new.owner_id for update;
  -- Two people: the one who gathered never approves, also not as another
  -- account of the same person.
  perform internal.assert_posting_route_staff(new.gathered_by,new.owner_id,'posting_route:review');
  perform internal.assert_posting_route_staff(new.approved_by,new.owner_id,'posting_route:decide');
  if internal.posting_route_related(new.gathered_by,new.approved_by) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if not exists(select 1 from auth.mfa_factors f where f.user_id=new.owner_id and f.factor_type='totp' and f.status='verified') then
    raise exception 'the account has no second sign-in step yet' using errcode='PT409',detail='posting_route_second_step'; end if;
  if internal.public_email_domain(split_part(new.sign_in_email,'@',2)) then
    raise exception 'a company email address is required' using errcode='PT409',detail='posting_route_company_email'; end if;
  perform internal.record_posting_route_id_holds(new.owner_id);
  -- A banned, suspended or closed account gets none: its ban recorded no blocks.
  if not exists(select 1 from private.current_account_access a where a.id=new.owner_id)
    or exists(select 1 from private.posting_route_id_holds h where h.owner_id=new.owner_id and h.cleared_at is null)
    or internal.phone_number_banned_for(new.owner_id,new.phone)
    or internal.posting_route_blocked('registration_number',new.registration_number)
    -- Only the phone number the owner proves now, and the company mailbox the
    -- owner signs in with: a ban may block what stands here.
    or not exists(select 1 from private.verification_phone_proofs p where p.owner_id=new.owner_id and p.revoked_at is null and p.phone=new.phone)
    or exists(select 1 from private.accepted_identity_facts f where f.owner_id=new.owner_id and f.revoked_at is null)
    or (new.route='company' and not exists(select 1 from auth.users u where u.id=new.owner_id
      and u.email_confirmed_at is not null and lower(u.email)=new.sign_in_email)) then
    raise exception 'this approval cannot be given' using errcode='PT409',detail='posting_route_not_clear'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_permission_guard() owner to postgres;
revoke all on function internal.posting_route_permission_guard() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_ban_effect()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare v record;
begin
  if tg_op='UPDATE' then
    if not exists(select 1 from private.posting_route_blocks b where b.restriction_id=new.id and b.lifted_at is null) then return null; end if;
    -- Lifting the ban lifts its blocks: only by staff who could release them.
    perform internal.assert_posting_route_staff(new.lifted_by,new.account_id,'account:restore');
    update private.posting_route_blocks b set lifted_at=new.lifted_at,lifted_by=new.lifted_by
      where b.restriction_id=new.id and b.lifted_at is null;
    return null;
  end if;
  if not exists(select 1 from private.posting_route_permissions r where r.owner_id=new.account_id) then return null; end if;
  -- Every fingerprint first, in one order, with those the ban of an accepted ID
  -- locks after this; then the numbers, so that nobody proves one meanwhile.
  for v in select distinct x.value from (select i.identity_hmac as value from private.posting_route_identities i where i.owner_id=new.account_id
      union all select f.identity_hmac from private.accepted_identity_facts f where f.owner_id=new.account_id) x order by 1 loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v.value,2701));
  end loop;
  for v in select r.phone as value from private.posting_route_permissions r where r.owner_id=new.account_id
      union select h.phone from private.verification_phone_proofs h where h.owner_id=new.account_id order by 1 loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||v.value,2702));
  end loop;
  -- Only what was checked for an approval of the banned account, and phone
  -- numbers it proved by code. A number another person proves now stays free.
  -- The address and the email domain are flags for staff and block nobody.
  for v in
    select 'identity' as kind,i.identity_hmac as value from private.posting_route_identities i where i.owner_id=new.account_id and i.corrected_at is null
    union select 'phone',p.phone from (
        select r.phone from private.posting_route_permissions r where r.owner_id=new.account_id
        union select h.phone from private.verification_phone_proofs h where h.owner_id=new.account_id) p
      where not exists(select 1 from private.verification_phone_proofs o where o.phone=p.phone and o.revoked_at is null
        and not internal.same_identity(o.owner_id,new.account_id))
    union select 'registration_number',r.registration_number from private.posting_route_permissions r
      where r.owner_id=new.account_id and r.registration_number is not null
    union select 'email_domain',split_part(r.sign_in_email,'@',2) from private.posting_route_permissions r
      where r.owner_id=new.account_id and r.sign_in_email is not null
        and not internal.public_email_domain(split_part(r.sign_in_email,'@',2))
    union select 'address',r.city_id||' '||r.address_key from private.posting_route_permissions r
      where r.owner_id=new.account_id and r.address_key is not null
    order by 1,2
  loop
    insert into private.posting_route_blocks(kind,value,owner_id,restriction_id,blocked_at,retain_until)
      values(v.kind,v.value,new.account_id,new.id,new.starts_at,new.starts_at+interval '5 years')
      on conflict(restriction_id,kind,value) do nothing;
  end loop;
  return null;
end;
$function$;
alter function internal.posting_route_ban_effect() owner to postgres;
revoke all on function internal.posting_route_ban_effect() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.assert_posting_route_staff(p_staff uuid, p_owner uuid, p_capability text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- Staff act on a posting route only with a current role, a current accepted ID
  -- review of their own, their answer that they are independent of the account,
  -- and nothing that links them to it. Single-administrator mode changes none
  -- of this. One neutral refusal.
  if p_staff is null or p_owner is null
    or not exists(select 1 from private.staff_roles s join private.staff_capabilities c on c.role=s.role and c.capability=p_capability
      where s.user_id=p_staff and s.revoked_at is null)
    or internal.current_verified_identity(p_staff) is null
    or internal.posting_route_related(p_staff,p_owner)
    or not coalesce((select a.independent from private.posting_route_staff_answers a
      where a.staff_id=p_staff and a.owner_id=p_owner order by a.answered_at desc,a.id desc limit 1),false) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  perform internal.assert_staff_not_referrer(p_staff,p_owner);
  if exists(select 1 from private.account_acquisitions a join private.partners p on p.id=a.partner_id
      where a.account_id=p_owner and internal.posting_route_related(p.account_id,p_staff)) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
end;
$function$;
alter function internal.assert_posting_route_staff(uuid,uuid,text) owner to postgres;
revoke all on function internal.assert_posting_route_staff(uuid,uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.propose_posting_route_block_release(p_block uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('account:restore'); note text; subject uuid; b private.posting_route_blocks; now_at timestamptz;
begin
  note:=internal.retention_reason(p_reason);
  -- The account first, as the lifting of a ban does.
  select x.owner_id into subject from private.posting_route_blocks x where x.id=p_block;
  if subject is not null then perform internal.lock_evidence_subject(subject); end if;
  select x.* into b from private.posting_route_blocks x where x.id=p_block for update;
  actor:=internal.staff_actor('account:restore'); now_at:=clock_timestamp();
  if b.id is null or b.kind in ('address','email_domain') or b.lifted_at is not null or b.released_at is not null or b.retain_until<=now_at then
    raise exception 'block unavailable' using errcode='PT409',detail='posting_route_block_changed'; end if;
  perform internal.assert_posting_route_staff(actor,b.owner_id,'account:restore');
  -- A wrongly confirmed person: end that approval first.
  if b.kind='identity' and exists(select 1 from private.posting_route_identities i join private.posting_route_permissions r on r.id=i.permission_id
      where i.owner_id=b.owner_id and i.identity_hmac=b.value and r.ended_at is null) then
    raise exception 'end the approval first' using errcode='PT409',detail='posting_route_block_changed'; end if;
  if b.release_proposed_at>now_at-interval '7 days' then
    raise exception 'a release is already waiting' using errcode='PT409',detail='posting_route_block_changed'; end if;
  update private.posting_route_blocks set release_proposed_by=actor,release_proposed_at=now_at,release_reason=note where id=b.id;
  return jsonb_build_object('block_id',b.id,'status','proposed','proposed_at',now_at);
end;
$function$;
alter function internal.propose_posting_route_block_release(uuid,text) owner to postgres;
revoke all on function internal.propose_posting_route_block_release(uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.review_posting_route_block_release(p_block uuid, p_proposed_at timestamp with time zone, p_approve boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('account:restore'); subject uuid; b private.posting_route_blocks; now_at timestamptz;
begin
  if p_approve is null then raise exception 'decision required' using errcode='22023'; end if;
  -- The account first, as the lifting of a ban does.
  select x.owner_id into subject from private.posting_route_blocks x where x.id=p_block;
  if subject is not null then perform internal.lock_evidence_subject(subject); end if;
  select x.* into b from private.posting_route_blocks x where x.id=p_block for update;
  if b.kind='phone' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||b.value,2702));
  elsif b.kind='identity' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(b.value,2701)); end if;
  actor:=internal.staff_actor('account:restore'); now_at:=clock_timestamp();
  if b.id is null or b.lifted_at is not null or b.released_at is not null or b.retain_until<=now_at
    or b.release_proposed_at is distinct from p_proposed_at or b.release_proposed_at is null
    or b.release_proposed_at<=now_at-interval '7 days' then
    raise exception 'release request expired or changed' using errcode='PT409',detail='posting_route_block_changed'; end if;
  perform internal.assert_posting_route_staff(actor,b.owner_id,'account:restore');
  if not p_approve then
    update private.posting_route_blocks set release_proposed_by=null,release_proposed_at=null,release_reason=null where id=b.id;
    return jsonb_build_object('block_id',b.id,'status','rejected');
  end if;
  -- Two different people, and the first one may still do this.
  if b.release_proposed_by is null or internal.posting_route_related(actor,b.release_proposed_by) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  perform internal.assert_posting_route_staff(b.release_proposed_by,b.owner_id,'account:restore');
  -- A wrongly confirmed person: end that approval first.
  if b.kind='identity' and exists(select 1 from private.posting_route_identities i join private.posting_route_permissions r on r.id=i.permission_id
      where i.owner_id=b.owner_id and i.identity_hmac=b.value and r.ended_at is null) then
    raise exception 'end the approval first' using errcode='PT409',detail='posting_route_block_changed'; end if;
  update private.posting_route_blocks set released_by=actor,released_at=now_at where id=b.id;
  if b.kind='phone' then perform internal.free_posting_route_phone(b.owner_id,b.value); end if;
  -- The ban stands, so the person was wrong: that link counts nowhere any more.
  if b.kind='identity' then
    update private.posting_route_identities i set corrected_at=now_at
      where i.owner_id=b.owner_id and i.identity_hmac=b.value and i.corrected_at is null; end if;
  return jsonb_build_object('block_id',b.id,'status','released','still_blocked',
    internal.posting_route_blocked(b.kind,b.value) or (b.kind='phone' and internal.phone_number_banned(b.value))
      or (b.kind='identity' and exists(select 1 from private.banned_identities x where x.identity_hmac=b.value and x.retain_until>now_at)));
end;
$function$;
alter function internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean) owner to postgres;
revoke all on function internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.record_posting_route_staff_answer(p_owner uuid, p_independent boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:review');
begin
  -- "This is not me, not family, and they do not pay me."
  if p_owner is null or p_independent is null or actor=p_owner then
    raise exception 'an answer about another account is required' using errcode='22023'; end if;
  insert into private.posting_route_staff_answers(staff_id,owner_id,independent) values(actor,p_owner,p_independent);
  return jsonb_build_object('owner_id',p_owner,'independent',p_independent);
end;
$function$;
alter function internal.record_posting_route_staff_answer(uuid,boolean) owner to postgres;
revoke all on function internal.record_posting_route_staff_answer(uuid,boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.finish_posting_route_lift(p_restriction uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.frontend_account_restrictions; v record;
begin
  -- The end of the lifting of a ban, after its ID ban is gone: a number released
  -- under another ban that still runs becomes free. Last, after every wait: who
  -- lifted it may still do so.
  select r.* into x from private.frontend_account_restrictions r where r.id=p_restriction and r.lifted_at is not null;
  for v in select distinct b.value from private.posting_route_blocks b where b.owner_id=x.account_id and b.kind='phone'
      and b.released_at is not null and b.lifted_at is null order by 1 loop
    perform internal.free_posting_route_phone(x.account_id,v.value);
  end loop;
  if exists(select 1 from private.posting_route_blocks b where b.restriction_id=x.id) then
    perform internal.assert_posting_route_staff(x.lifted_by,x.account_id,'account:restore'); end if;
end;
$function$;
alter function internal.finish_posting_route_lift(uuid) owner to postgres;
revoke all on function internal.finish_posting_route_lift(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.assess_identity_upload(p_owner uuid, p_fingerprint text, p_document_sha256 text, p_selfie_sha256 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare risk integer:=0; blocked boolean; route_clash boolean;
begin
  if p_owner is null or p_fingerprint !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
    or p_document_sha256 !~ '^[a-f0-9]{64}$' or p_selfie_sha256 !~ '^[a-f0-9]{64}$' then raise exception 'bounded processing receipt required' using errcode='22023'; end if;
  route_clash:=internal.posting_route_identity_clash(p_owner,p_fingerprint) is not null;
  blocked:=route_clash or exists(select 1 from private.banned_identities b where b.identity_hmac=p_fingerprint and b.retain_until>clock_timestamp())
    or exists(select 1 from private.accepted_identity_facts f where f.owner_id<>p_owner and f.identity_hmac=p_fingerprint and f.revoked_at is null);
  if route_clash or exists(select 1 from private.accepted_identity_facts f where f.owner_id<>p_owner and f.identity_hmac=p_fingerprint and f.revoked_at is null)
    or exists(select 1 from private.evidence_artifacts a where a.owner_id<>p_owner and a.content_sha256 in(p_document_sha256,p_selfie_sha256) and a.state in('clean','uploaded')) then risk:=75; end if;
  if (select count(*) from private.verification_identity_submissions s where s.owner_id=p_owner and s.created_at>clock_timestamp()-interval '24 hours')>=3 then risk:=greatest(risk,80); end if;
  return jsonb_build_object('blocked',blocked,'risk_score',risk);
end;
$function$;
alter function internal.assess_identity_upload(uuid,text,text,text) owner to postgres;
revoke all on function internal.assess_identity_upload(uuid,text,text,text) from public, anon, authenticated, service_role;
grant execute on function internal.assess_identity_upload(uuid,text,text,text) to service_role;

CREATE OR REPLACE FUNCTION internal.release_frontend_content_hold(p_hold uuid, p_expected_version integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('content:restore');target uuid;subject uuid;h private.frontend_content_holds;
  post private.posts;state private.frontend_post_hold_state;review_reason text;did_restore boolean:=false;
  funded timestamptz;
begin
  review_reason:=internal.retention_reason(p_reason);
  select x.post_id,x.account_id into target,subject from private.frontend_content_holds x where x.id=p_hold;
  if not found then raise exception 'content hold unavailable' using errcode='PT409';end if;
  perform internal.lock_verification_subject(subject);
  select * into post from private.posts where id=target for update;
  select * into h from private.frontend_content_holds where id=p_hold for update;

  actor:=internal.staff_actor('content:restore');
  if actor=subject or actor=h.actor_id or actor=h.reporter_id then raise exception 'independent restoration reviewer required' using errcode='42501';end if;
  if h.released_at is not null then
    if h.released_by=actor and h.release_reason=review_reason and h.version=p_expected_version+1 then return jsonb_build_object('hold_id',h.id,'status','released','restored',h.restored,'reused',true);end if;
    raise exception 'content hold release changed' using errcode='PT409';
  end if;
  if h.version is distinct from p_expected_version or h.version>=2147483647 then raise exception 'represented content hold changed' using errcode='PT409';end if;
  update private.frontend_content_holds set version=version+1,released_at=clock_timestamp(),released_by=actor,release_reason=review_reason where id=h.id;
  if not exists(select 1 from private.frontend_content_holds x where x.post_id=target and x.released_at is null) then
    -- A paid post whose slot ran on in a renewal while it was held
    -- (20261114093742): its end date first catches up with the slot's run,
    -- so it is restored (or kept) with the days it has, not expired at once.
    if post.kind<>'event' then
      select max(f.funded_until) into funded from internal.post_funding(target) f;
      if funded>clock_timestamp() and post.visible_until is distinct from funded then
        update private.posts set visible_until=funded where id=target returning * into post;
        update private.post_search_documents set visible_until=funded where post_id=target;
      end if;
    end if;
    select * into state from private.frontend_post_hold_state where post_id=target for update;
    if post.status='paused' and post.status_reason='staff_hidden' and post.revision<2147483647 then
      if not state.content_changed and post.revision=state.hidden_revision and state.prior_status='live'
        and internal.posting_permission_key(subject,target) is not null and exists(select 1 from private.frontend_restorable_posts x where x.id=target) then
        update private.posts set status='live',status_reason=state.prior_reason,revision=revision+1 where id=target;
        perform internal.write_post_projection(target);did_restore:=true;
      else
        update private.posts set status_reason=case when state.prior_status='paused' then state.prior_reason else 'staff_review_cleared' end,revision=revision+1 where id=target;
      end if;
    end if;
    delete from private.frontend_post_hold_state where post_id=target;
  end if;
  update private.frontend_content_holds set restored=did_restore where id=h.id;
  perform internal.staff_actor('content:restore');
  return jsonb_build_object('hold_id',h.id,'status','released','restored',did_restore);
end$function$;
alter function internal.release_frontend_content_hold(uuid,integer,text) owner to postgres;
revoke all on function internal.release_frontend_content_hold(uuid,integer,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.close_account_evidence(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare closure private.account_closures; scheduled integer; trial_fingerprints integer;
begin
  perform internal.lock_evidence_subject(p_user_id);
  -- 20261126001811: never an account with an active staff role (the same
  -- check as internal.order_account_erasure), under the per-person lock an
  -- admin invitation claim also takes.
  if exists (select 1 from private.staff_roles s where s.user_id = p_user_id and s.revoked_at is null) then
    raise exception 'end the staff roles of this account first' using errcode = 'PT409', detail = 'staff_account';
  end if;
  perform e.id from private.evidence_cases e where e.subject_id=p_user_id order by e.id for update;
  insert into private.account_closures (user_id, closed_at, evidence_delete_after)
  values (p_user_id, statement_timestamp(), statement_timestamp() + interval '90 days')
  on conflict (user_id) do nothing;
  select * into closure from private.account_closures x where x.user_id = p_user_id;
  update private.evidence_artifacts a
    set retain_until = least(coalesce(a.retain_until,'infinity'::timestamptz), closure.evidence_delete_after)
  where a.owner_id = p_user_id and a.state in ('uploaded', 'clean', 'rejected')
    and a.retain_until is distinct from least(coalesce(a.retain_until,'infinity'::timestamptz), closure.evidence_delete_after);
  get diagnostics scheduled = row_count;
  -- DEC-27: detach the trial fingerprint and keep it 3 years after closure.
  update private.trial_identities set owner_id = null, entitlement_id = null,
    detached_at = closure.closed_at, retain_until = closure.closed_at + interval '3 years'
  where owner_id = p_user_id;
  get diagnostics trial_fingerprints = row_count;
  -- 20261119025106: an open package invoice request is withdrawn, so it leaves
  -- the staff queue and no invoice is issued to a closed account.
  update private.package_invoice_requests set status = 'withdrawn', closed_at = statement_timestamp()
    where account_id = p_user_id and status in ('requested', 'awaiting_approval');
  update private.evidence_cases set status = 'closed', claimed_by = null, claim_expires_at = null,claim_nonce=null,
    version=least(version::bigint+1,2147483647)::integer
  where subject_id = p_user_id and status = 'open' and kind in('kyc','business');
  return jsonb_build_object('closed_at', closure.closed_at,
    'evidence_delete_after', closure.evidence_delete_after, 'scheduled', scheduled,
    'trial_fingerprints_detached', trial_fingerprints);
end$function$;
alter function internal.close_account_evidence(uuid) owner to postgres;
revoke all on function internal.close_account_evidence(uuid) from public, anon, authenticated, service_role;
grant execute on function internal.close_account_evidence(uuid) to service_role;

CREATE OR REPLACE FUNCTION internal.retention_staff_records(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare access_log integer; decisions integer; moderation integer; queue_events integer; reports integer;
  restriction_cases integer:=0; fraud_holds integer; roles integer; holds integer; candidate record; due uuid[];
  appeals integer; content_holds integer; role_changes integer; claim_events integer; slot_limits integer; lookups integer;
begin
  delete from private.evidence_access_log where id in(select l.id from private.evidence_access_log l
    where l.accessed_at<statement_timestamp()-interval '2 years' order by l.accessed_at limit p_limit);
  get diagnostics access_log=row_count;

  select coalesce(array_agg(x.id),'{}') into due from (select d.id from private.decisions d
    where d.status<>'proposed' and coalesce(d.approved_at,d.withdrawn_at)<statement_timestamp()-interval '2 years'
      and not (d.status='approved' and d.action='restrict_account')
      and not exists(select 1 from private.accepted_identity_facts f where f.decision_id=d.id)
      and not exists(select 1 from private.identity_ban_bindings b where b.decision_id=d.id)
      and not exists(select 1 from private.banned_identities b where b.decision_id=d.id)
    order by coalesce(d.approved_at,d.withdrawn_at) limit p_limit for update skip locked) x;
  delete from private.identity_review_proposals where decision_id=any(due);
  delete from private.identity_ban_proposal_requests where decision_id=any(due);
  delete from private.decisions where id=any(due);
  get diagnostics decisions=row_count;

  delete from private.moderation_log where id in(select m.id from private.moderation_log m
    where m.decided_at<statement_timestamp()-interval '2 years' order by m.decided_at limit p_limit);
  get diagnostics moderation=row_count;
  delete from private.queue_claim_events where id in(select e.id from private.queue_claim_events e
    where e.created_at<statement_timestamp()-interval '2 years' order by e.created_at limit p_limit);
  get diagnostics queue_events=row_count;
  delete from private.reports where id in(select r.id from private.reports r
    where r.status<>'open' and r.resolved_at<statement_timestamp()-interval '2 years'
      -- Never while an appeal against a warning it gave still waits.
      and not exists(select 1 from private.frontend_report_action_receipts c join private.frontend_appeals a on a.action_id=c.id
        where c.report_id=r.id and a.status='submitted')
    order by r.resolved_at limit p_limit for update skip locked);
  get diagnostics reports=row_count;

  -- Restriction cases opened only to browse identity history, never decided.
  for candidate in
    select c.id,c.subject_id from private.evidence_cases c
    where c.kind='restriction' and c.created_at<statement_timestamp()-interval '2 years'
      and (c.claim_expires_at is null or c.claim_expires_at<=clock_timestamp())
      and not exists(select 1 from private.decisions d where d.case_id=c.id)
      and not exists(select 1 from private.evidence_access_log l where l.case_id=c.id)
      and not exists(select 1 from private.evidence_artifacts a where a.case_id=c.id)
      and not exists(select 1 from private.evidence_fraud_holds h where h.case_id=c.id)
    order by c.created_at limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.subject_id::text,2408)) then continue; end if;
    delete from private.evidence_cases c where c.id=candidate.id
      and not exists(select 1 from private.decisions d where d.case_id=c.id)
      and not exists(select 1 from private.evidence_access_log l where l.case_id=c.id);
    restriction_cases:=restriction_cases+1;
  end loop;

  delete from private.evidence_fraud_holds where id in(select h.id from private.evidence_fraud_holds h
    where h.closed_at<statement_timestamp()-interval '2 years' order by h.closed_at limit p_limit for update skip locked);
  get diagnostics fraud_holds=row_count;
  delete from private.staff_roles where id in(select r.id from private.staff_roles r
    where r.revoked_at<statement_timestamp()-interval '5 years' order by r.revoked_at limit p_limit for update skip locked);
  get diagnostics roles=row_count;
  delete from private.legal_holds where id in(select h.id from private.legal_holds h
    where h.released_at<statement_timestamp()-interval '5 years' order by h.released_at limit p_limit for update skip locked);
  get diagnostics holds=row_count;
  -- Decided appeals: 2 years, like reports, once the decision appealed is
  -- gone (while it stands, its appeal stops a second one). Released content
  -- holds: 2 years, never while an appeal against them waits.
  delete from private.frontend_appeals where id in(select a.id from private.frontend_appeals a
    where a.resolved_at<statement_timestamp()-interval '2 years'
      and not exists(select 1 from private.frontend_appealable_actions x where x.id=a.action_id)
    order by a.resolved_at limit p_limit for update skip locked);
  get diagnostics appeals=row_count;
  delete from private.frontend_content_holds where id in(select h.id from private.frontend_content_holds h
    where h.released_at<statement_timestamp()-interval '2 years'
      and not exists(select 1 from private.frontend_appeals a where a.action_id=h.id and a.status='submitted')
    order by h.released_at limit p_limit for update skip locked);
  get diagnostics content_holds=row_count;
  -- Staff role change proposals: 5 years after they were decided or
  -- expired, like staff roles.
  delete from private.frontend_staff_role_changes where id in(select c.id from private.frontend_staff_role_changes c
    where coalesce(c.decided_at,c.expires_at)<statement_timestamp()-interval '5 years'
    order by c.created_at limit p_limit for update skip locked);
  get diagnostics role_changes=row_count;
  -- Evidence case claims: 2 years, like queue claims.
  delete from private.frontend_evidence_claim_events where id in(select e.id from private.frontend_evidence_claim_events e
    where e.created_at<statement_timestamp()-interval '2 years' order by e.created_at limit p_limit);
  get diagnostics claim_events=row_count;
  -- Raised slot limits: 2 years after they ended or were ended early.
  delete from private.individual_slot_limits where id in(select l.id from private.individual_slot_limits l
    where coalesce(l.revoked_at,l.ends_at)<statement_timestamp()-interval '2 years'
    order by l.ends_at limit p_limit for update skip locked);
  get diagnostics slot_limits=row_count;
  -- Staff account searches: 2 years, like the other staff access logs.
  delete from private.staff_account_lookups where id in(select l.id from private.staff_account_lookups l
    where l.looked_up_at<statement_timestamp()-interval '2 years' order by l.looked_up_at,l.id limit p_limit);
  get diagnostics lookups=row_count;
  return jsonb_build_object('evidence_access_log',access_log,'decisions',decisions,'moderation_log',moderation,
    'queue_claim_events',queue_events,'reports',reports,'restriction_cases',restriction_cases,
    'fraud_holds',fraud_holds,'staff_roles',roles,'legal_holds',holds,'appeals',appeals,
    'content_holds',content_holds,'staff_role_changes',role_changes,'evidence_claim_events',claim_events,
    'slot_limits',slot_limits,'account_lookups',lookups);
end;
$function$;
alter function internal.retention_staff_records(integer) owner to postgres;
revoke all on function internal.retention_staff_records(integer) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.run_retention(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare result jsonb;
begin
  if p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'limit 1 to 5000' using errcode='22023'; end if;
  perform pg_catalog.set_config('vm.retention','on',true);
  perform internal.purge_frontend_post_commands(p_limit);perform internal.purge_frontend_post_actions(p_limit); result:=jsonb_build_object(
    'accounts',internal.run_account_erasures(least(p_limit,20)),
    'privacy_requests',internal.retention_privacy_requests(p_limit),
    'inbox',internal.purge_expired_inbox(p_limit),
    'identity_bans',internal.purge_expired_identity_bans(p_limit),
    'trial_identities',internal.purge_expired_trial_identities(p_limit),
    'verification',internal.retention_verification(p_limit),
    'staff_records',internal.retention_staff_records(p_limit),
    'commerce',internal.retention_commerce(p_limit),
    'operations',internal.retention_operations(p_limit),
    'member_invitations',internal.purge_member_invitations(p_limit),
    'capture_handoffs',internal.purge_capture_handoffs(p_limit),
    'copy_drafts',internal.purge_copy_drafts(p_limit),
    'social_share',internal.retention_social_share(p_limit));
  perform pg_catalog.set_config('vm.retention','off',true);
  return result;
end;
$function$;
alter function internal.run_retention(integer) owner to postgres;
revoke all on function internal.run_retention(integer) from public, anon, authenticated, service_role;
grant execute on function internal.run_retention(integer) to service_role;

CREATE OR REPLACE FUNCTION internal.frontend_privacy_export_data(p_subject uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
declare entry record;items jsonb;row_count integer;result jsonb:='{}';size_so_far bigint:=0;
begin
  for entry in select * from (values
    ('profile',$q$select account_id,display_name,bio,legal_first_name,legal_last_name,legal_name_locked_at,created_at,updated_at from private.profiles where account_id=$1$q$),
    ('account',$q$select id,email,email_confirmed_at,phone,phone_confirmed_at,created_at,last_sign_in_at from auth.users where id=$1 and deleted_at is null$q$),
    ('listing_drafts',$q$select category_key,price_mode,price_cents,price_negotiable,revision,expires_at from private.listing_price_drafts where owner_id=$1$q$),
    ('post_templates',$q$select id,kind,name,data,created_at,updated_at from private.post_templates where owner_id=$1 order by created_at,id$q$),
    ('posts',$q$select p.id,p.kind,p.area,p.category_key,p.activity_key,p.title,p.description,p.province_id,p.city_id,p.locality_label,
      p.status,p.status_reason,p.created_at,p.submitted_at,p.published_at,p.visible_until,p.edit_of,
      l.price_mode,l.price_cents,l.price_negotiable,l.attributes,b.business_type,e.starts_at,e.ends_at,e.timezone,
      s.slug,d.data presentation,d.contacts contact_details,c.channels,cp.source_post_id copied_from
      from private.posts p left join private.listing_details l on l.post_id=p.id left join private.business_details b on b.post_id=p.id
      left join private.event_details e on e.post_id=p.id left join private.post_slugs s on s.post_id=p.id
      left join private.post_presentations d on d.post_id=p.id left join private.post_contacts c on c.post_id=p.id
      left join private.post_copies cp on cp.post_id=p.id
      where p.owner_id=$1 order by p.created_at,p.id$q$),
    ('post_reviews',$q$select m.post_id,m.edit_id,m.decision,m.reason,m.decided_at,m.price_only
      from private.moderation_log m join private.posts p on p.id=m.post_id where p.owner_id=$1 order by m.decided_at,m.id$q$),
    ('media_metadata',$q$select id,kind,size_bytes,mime,width,height,state,created_at,deleted_at from private.media_objects where owner_id=$1 order by created_at,id$q$),
    ('payments',$q$select p.id,p.product_kind,p.target_post_id,p.amount_cents,p.currency,p.status,p.fulfillment_status,p.merchant_reference,
      p.provider,p.created_at,p.completed_at,coalesce((p.snapshot->>'renewal')::boolean,false) renewal,
      p.snapshot->'cooling_off_consent' cooling_off_consent,p.snapshot->'renewal_starts' renewal_starts,
      (select jsonb_agg(jsonb_build_object('line_number',l.line_number,'amount_cents',l.amount_cents,'status',l.status,
          'renews_entitlement_id',l.renews_entitlement_id,'slot_count',l.slot_count,'reversal_kind',l.reversal_kind,
          'reversed_at',l.reversed_at)
        order by l.line_number) from private.payment_lines l where l.payment_id=p.id) lines
      from private.payments p where p.owner_id=$1 order by p.created_at,p.id$q$),
    ('invoices',$q$select i.id,i.payment_id,i.invoice_number,i.amount_ex_vat_cents,i.vat_cents,i.total_cents,i.description,i.issued_at
      from private.invoices i join private.payments p on p.id=i.payment_id where p.owner_id=$1 order by i.issued_at,i.id$q$),
    ('customer_invoices',$q$select i.invoice_number,i.status,i.description,i.slots,i.unit_price_cents,i.total_cents,i.issued_at,i.due_on,
      i.buyer_name,i.buyer_address,i.buyer_registration_number,i.buyer_saved_at,i.cooling_off_consent_at,i.cooling_off_consent_version,
      i.payment_id,i.paid_at,i.voided_at,(select array_agg(l.payment_id order by l.attempt) from private.customer_invoice_payments l
        where l.invoice_id=i.id) payment_attempts
      from private.customer_invoices i where i.account_id=$1 order by i.issued_at,i.id$q$),
    ('bank_transfers',$q$select t.id,t.payment_id,v.duration_days term_days,t.slots,t.amount_received_cents,t.bank_reference,t.cleared_on,
      t.cooling_off_waiver_confirmed,t.status,t.recorded_at,t.confirmed_at,t.declined_at,t.expired_at
      from private.invoice_transfers t join private.plan_versions v on v.id=t.plan_version_id where t.account_id=$1 order by t.recorded_at,t.id$q$),
    ('entitlements',$q$select id,source,area,slot_capacity,activations_per_period,activation_period_days,max_photos,max_videos,starts_at,ends_at,status,revoked_reason,
      renews_entitlement_id,slot_id,package_id
      from private.entitlements where owner_id=$1 order by created_at,id$q$),
    ('house_slot_events',$q$select h.entitlement_id,h.action,h.ends_at,h.recorded_at from private.house_slot_events h
      join private.entitlements e on e.id=h.entitlement_id where e.owner_id=$1 order by h.recorded_at,h.id$q$),
    ('lost_day_additions',$q$select r.entitlement_id,r.days,r.starts_before,r.starts_after,r.ends_before,r.ends_after,r.reason,r.created_at
      from private.lost_day_additions r join private.entitlements e on e.id=r.entitlement_id where e.owner_id=$1 order by r.created_at,r.id$q$),
    ('slot_packages',$q$select id,term_days,slot_count,created_at from private.slot_packages where owner_id=$1
      order by created_at,id$q$),
    ('package_invoice_requests',$q$select r.id,r.term_days,r.slots,r.unit_price_cents,r.total_cents,r.requested_at,r.consent_at,
      r.consent_version,r.status,r.closed_at,(select i.invoice_number from private.customer_invoices i where i.id=r.invoice_id) invoice_number,
      r.kind,r.package_id,r.days_left,r.invoiced_days
      from private.package_invoice_requests r where r.account_id=$1 order by r.requested_at,r.id$q$),
    ('post_activations',$q$select post_id,entitlement_id,activated_at,released_at,release_reason,continued
      from private.post_activations where owner_id=$1 order by activated_at,id$q$),
    ('event_submissions',$q$select post_id,submitted_at,released_at,release_reason
      from private.event_submissions where owner_id=$1 order by submitted_at,id$q$),
    ('introductory_trials',$q$select post_id,trial_entitlement_id,claimed_at,converted_at
      from private.post_trial_claims where owner_id=$1 order by claimed_at,post_id$q$),
    ('intro_trial_requests',$q$select post_id,requested_at from private.intro_trial_requests where owner_id=$1
      order by requested_at,post_id$q$),
    ('posting_terms',$q$select version,document_hash,accepted_at from private.posting_terms_acceptances where owner_id=$1 order by accepted_at,version$q$),
    ('signup_terms',$q$select version,document_hash,method,accepted_at from private.signup_terms_acceptances where account_id=$1$q$),
    ('communication_choices',$q$select purpose,granted,wording_version,recorded_at from private.communication_choice_events
      where account_id=$1 order by recorded_at,id$q$),
    ('social_share_choices',$q$select c.post_id,c.granted,c.wording_version,c.terms_version,c.source,c.recorded_at
      from (select l.* from (select distinct on (post_id) post_id,granted,wording_version,terms_version,source,recorded_at,id
        from private.post_social_share_events where account_id=$1 order by post_id,recorded_at desc,id desc) l
        order by l.recorded_at desc,l.id limit 2000) c$q$),
    ('social_share_history',$q$select h.post_id,h.granted,h.wording_version,h.terms_version,h.source,h.recorded_at
      from (select post_id,granted,wording_version,terms_version,source,recorded_at,id from private.post_social_share_events
        where account_id=$1 order by recorded_at desc,id limit 2000) h$q$),
    ('social_share_history_summary',$q$select count(*) total,min(recorded_at) first_at,max(recorded_at) last_at
      from private.post_social_share_events where account_id=$1$q$),
    ('verification_cases',$q$select id,kind,status,created_at from private.evidence_cases where subject_id=$1 order by created_at,id$q$),
    ('verification_reviews',$q$select r.case_id,r.reason,r.decision,r.created_at from private.verification_return_requests r join private.evidence_cases c on c.id=r.case_id
      where c.subject_id=$1 order by r.created_at,r.id$q$),
    ('evidence_metadata',$q$select id,case_id,purpose,state,size_bytes,created_at,retain_until,deleted_at
      from private.evidence_artifacts where owner_id=$1 order by created_at,id$q$),
    ('identity_checks',$q$select id,case_id,status,start_first_name,start_last_name,consent_version,consented_at,
      created_at,finished_at,asked_at,ask_reason
      from private.identity_checks where owner_id=$1 order by created_at,id$q$),
    ('identity_submissions',$q$select s.id,s.case_id,n.legal_first_name,n.legal_last_name,s.consent_version,s.consented_at,
      s.created_at,s.number_ciphertext is not null id_number_kept,s.number_erased_at id_number_erased_at,
      f.reviewed_at accepted_at,f.revoked_at acceptance_ended_at
      from private.verification_identity_submissions s
      left join private.identity_submission_names n on n.submission_id=s.id and n.owner_id=s.owner_id
      left join private.accepted_identity_facts f on f.submission_id=s.id and f.owner_id=s.owner_id
      where s.owner_id=$1 order by s.created_at,s.id$q$),
    ('business_checks',$q$select b.id,b.business_id,b.kind,b.status,b.seen_method,b.visit_address,b.available_slots,
      b.screenshots_consent_at,b.scheduled_for,b.proposed_for,b.public_city,b.reason_code,b.review_note,
      b.created_at,b.decided_at,b.expires_at,b.revoked_at,c.registration_number,c.route,c.submitted_at,
      c.registered_name,c.accepted_role,c.position_title,c.registered_office,c.representative_email,
      c.representative_position,c.representative_verified_at
      from private.frontend_business_checks b left join private.frontend_cipc_reviews c on c.check_id=b.id
      where b.owner_id=$1 order by b.created_at,b.id$q$),
    ('business_check_messages',$q$select m.id,m.check_id,m.author_role,m.body,m.created_at
      from private.frontend_business_check_messages m join private.frontend_business_checks b on b.id=m.check_id
      where b.owner_id=$1 order by m.created_at,m.id$q$),
    ('verified_companies',$q$select registration_number,registered_name,accepted_role,position_title,business_id,decided_at,expires_at
      from private.account_companies where owner_id=$1 order by decided_at,registration_number$q$),
    ('phone_verification',$q$select phone,verified_at,contact_changed_at,revoked_at from private.verification_phone_proofs where owner_id=$1 order by verified_at,id$q$),
    ('locality_verification',$q$select province_id,city_id,assurance,confirmed_at from private.verification_localities where owner_id=$1$q$),
    ('locality_changes',$q$select from_province_id,from_city_id,to_province_id,to_city_id,changed_at
      from private.verification_locality_changes where owner_id=$1 order by changed_at,id$q$),
    ('enquiries_sent',$q$select id,post_id,message,created_at from private.enquiries where sender_account_id=$1 order by created_at,id$q$),
    ('enquiries_received',$q$select id,post_id,message,status,created_at from private.enquiries where owner_id=$1 order by created_at,id$q$),
    ('post_likes',$q$select l.post_id,l.created_at from (select post_id,created_at,id from private.post_likes
      where account_id=$1 order by created_at desc,id limit 2000) l$q$),
    ('post_likes_summary',$q$select count(*) total,min(created_at) first_at,max(created_at) last_at
      from private.post_likes where account_id=$1$q$),
    ('notifications',$q$select id,kind,post_id,created_at,read_at from private.notifications where account_id=$1 order by created_at,id$q$),
    ('reports_submitted',$q$select id,post_id,coalesce(frontend_reason,category) category,description,status,created_at,resolved_at
      from private.reports where reporter_id=$1 order by created_at,id$q$),
    ('moderation_decisions',$q$select id,kind,reason,starts_at,ends_at,active from private.frontend_appealable_actions
      where account_id=$1 order by starts_at,id$q$),
    ('appeals',$q$select id,action_id,kind,reason,status,reviewer_rationale,created_at,resolved_at from private.frontend_appeals
      where appellant_id=$1 order by created_at,id$q$),
    ('organisation_applications',$q$select id,organisation_id,programme_id,post_id,reason,member_reference,share_representative_name,consented_at,
      status,info_request,info_response,decision_at,decision_note,created_at from private.organisation_applications where applicant_id=$1 order by created_at,id$q$),
    ('organisation_affiliations',$q$select a.id,a.organisation_id,a.programme_id,a.post_id,a.affiliation_type,a.status,a.confirmed_at,a.revoked_at,a.revoke_reason
      from private.organisation_affiliations a where a.account_id=$1 order by a.created_at,a.id$q$),
    ('organisation_roles',$q$select organisation_id,role,created_at from private.organisation_admins where account_id=$1 order by created_at,organisation_id$q$),
    ('institution_registrations',$q$select id,name,organisation_type,website,official_email,status,created_at,decided_at,decision_reason,organisation_id
      from private.organisation_registrations where applicant_id=$1 order by created_at,id$q$),
    ('sponsorships',$q$select id,organisation_id,post_id,sponsor_type,status,starts_at,ends_at,ended_at,end_reason
      from private.organisation_sponsorships where owner_id=$1 order by created_at,id$q$),
    ('partner_account',$q$select id,code,status,commission_bps,created_at,updated_at,agreement_version,agreement_accepted_at,
      agreement_signed_name from private.partners where account_id=$1 order by created_at,id$q$),
    ('partner_commissions',$q$select c.id,c.base_cents,c.rate_bps,c.amount_cents,c.status,c.eligible_at,c.approved_at,c.paid_at,c.reversed_at
      from private.partner_commissions c join private.partners p on p.id=c.partner_id where p.account_id=$1 order by c.created_at,c.id$q$),
    ('partner_payouts',$q$select y.id,y.amount_cents,y.commission_cents,y.clawback_cents,y.reference,y.created_at
      from private.partner_payouts y join private.partners p on p.id=y.partner_id where p.account_id=$1 order by y.created_at,y.id$q$),
    ('acquisition',$q$select source,campaign,landing_path,referrer_host,first_touch_at,recorded_at from private.account_acquisitions where account_id=$1$q$),
    ('account_closure',$q$select closed_at,evidence_delete_after from private.account_closures where user_id=$1$q$),
    ('data_requests',$q$select id,type,description,status,received_at,due_by,extended_due_at,extension_reason,response_summary,completed_at
      from private.privacy_requests where subject_user_id=$1 order by received_at,id$q$)
  ) as registry(dataset,statement) loop
    execute 'select coalesce(jsonb_agg(to_jsonb(x)),''[]''::jsonb),count(*) from ('||entry.statement||' limit 2501)x'
      into items,row_count using p_subject;
    size_so_far:=size_so_far+octet_length(items::text);
    if row_count>2500 or size_so_far>4194304 then raise exception 'privacy export exceeds the direct delivery limit' using errcode='PT413';end if;
    result:=result||jsonb_build_object(entry.dataset,items);
  end loop;
  return result;
end$function$;
alter function internal.frontend_privacy_export_data(uuid) owner to postgres;
revoke all on function internal.frontend_privacy_export_data(uuid) from public, anon, authenticated, service_role;

drop trigger posting_route_stop_guard on private.posting_route_stops;
drop trigger posting_route_stops_no_truncate on private.posting_route_stops;
drop trigger posting_route_proposal_events_append_only on private.posting_route_proposal_events;
drop trigger posting_route_proposal_events_no_truncate on private.posting_route_proposal_events;
drop function internal.retention_posting_routes(integer);
drop function internal.posting_route_retention_step(text,uuid,uuid);
drop function internal.posting_route_proposal_event_guard();
drop function internal.posting_route_kept(uuid);
drop function internal.end_posting_route(uuid,text);
drop function internal.review_posting_route_restore(uuid,timestamp with time zone,boolean);
drop function internal.propose_posting_route_restore(uuid,text);
drop function internal.stop_posting_route(uuid,text);
drop function internal.posting_route_stop_guard();
drop function internal.lift_frontend_content_hold(uuid,uuid,text);
drop function internal.assert_posting_route_block_staff(uuid,uuid);
drop function internal.posting_route_reason(text);
drop function internal.identity_upload_assessment(uuid,text,text,text,timestamp with time zone);
drop table private.posting_route_proposal_events;
drop table private.posting_route_stop_holds;
drop table private.posting_route_stops;
alter table private.posting_route_permissions drop constraint posting_route_permissions_details_check;
alter table private.posting_route_permissions drop column details_cleared_at;
alter table private.posting_route_permissions alter column approved_name set not null, alter column phone set not null;
alter table private.posting_route_permissions add constraint posting_route_permissions_details_check check (
CASE route
    WHEN 'shop_visit'::text THEN address_text IS NOT NULL AND registration_number IS NULL AND sign_in_email IS NULL
    ELSE registration_number IS NOT NULL AND sign_in_email IS NOT NULL AND address_text IS NULL
END);
alter table private.posting_route_id_holds drop constraint posting_route_id_holds_source_check;
alter table private.posting_route_id_holds add constraint posting_route_id_holds_source_check check (source in ('refused','returned'));
comment on table private.posting_route_id_holds is 'Posting routes: an ID check that was refused or returned, until staff clear it. Without its reason.';

commit;
