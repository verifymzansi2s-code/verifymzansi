-- Reviewed rollback for updates/20270102150000_shop_visit_steps.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. The website needs no change. It
-- removes the new functions. It refuses (55000) once a visit was recorded or
-- a route has a setting other than off. It also refuses once a part of the update was changed, or another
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
      ('internal.posting_route_text(text,integer,integer)'),
      ('internal.lock_posting_route_case(uuid,integer)'),
      ('internal.assert_posting_route_visit_open(boolean)'),
      ('internal.posting_route_took_part(uuid,uuid,text)'),
      ('internal.posting_route_address_key(text)'),
      ('internal.posting_route_own_identity(uuid,text)'),
      ('internal.join_posting_route_case(uuid,uuid,uuid,text)'),
      ('internal.posting_route_visitors(uuid,uuid,timestamp with time zone)'),
      ('internal.posting_route_hour_fits(uuid[],uuid[],timestamp with time zone)'),
      ('internal.void_posting_route_visit(uuid)'),
      ('internal.invite_posting_route_visit(uuid)'),
      ('internal.save_posting_route_visit_details(uuid,integer,text,text,text)'),
      ('internal.book_posting_route_visit(uuid,integer,timestamp with time zone,text)'),
      ('internal.choose_posting_route_visitor(uuid,integer,uuid)'),
      ('internal.show_posting_route_code(uuid,integer,uuid,text)'),
      ('internal.use_posting_route_code(uuid,integer,text)'),
      ('internal.record_posting_route_id_entry(uuid,integer,uuid,uuid,uuid,text)'),
      ('internal.posting_route_visit_in_hand(uuid)'),
      ('internal.reserve_posting_route_photo(uuid,text,text,boolean,numeric,numeric)'),
      ('internal.remove_posting_route_photo(uuid,uuid)'),
      ('internal.report_posting_route_visit(uuid,integer,jsonb)'),
      ('internal.refuse_posting_route_visit(uuid,text)'),
      ('internal.cancel_posting_route_visit(uuid)'),
      ('internal.end_posting_route_visit(uuid,text)')
    ) v(signature) where to_regprocedure(v.signature) is not null loop
    if (select p.proisstrict from pg_proc p where p.oid=fn.signature) then
      raise exception 'shop visit steps rollback precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
    execute format('alter function %s called on null input',fn.signature);
  end loop;
  for fn in select * from (values
      ('internal.staff_actor(text)','269f0871f156f57c029cedcab72f6c3f','269f0871f156f57c029cedcab72f6c3f',true,'','vv'),
      ('internal.price_draft_actor()','2c1b68ea7020dd0f70b7a3b069e6682d','2c1b68ea7020dd0f70b7a3b069e6682d',true,'','vv'),
      ('internal.lock_evidence_subject(uuid)','3ef77cf81542607c0ba91f6687255f01','3ef77cf81542607c0ba91f6687255f01',false,'','vv'),
      ('internal.privacy_text(text,integer,integer)','50c53405245bc94a2740aca83de954f6','50c53405245bc94a2740aca83de954f6',false,'','ii'),
      ('internal.assert_posting_route_staff(uuid,uuid,text)','13f4c6f1584db8630bf9342f38746aaf','13f4c6f1584db8630bf9342f38746aaf',false,'','vv'),
      ('internal.posting_route_related(uuid,uuid)','d5cb811b5568d9abff6b0bad94e3ec43','d5cb811b5568d9abff6b0bad94e3ec43',false,'','ss'),
      ('internal.current_verified_identity(uuid)','21ddcbe302db51a56431583aedae6957','21ddcbe302db51a56431583aedae6957',false,'','vv'),
      ('internal.record_posting_route_id_holds(uuid)','597a6906331128f9301c434eaf9c4463','597a6906331128f9301c434eaf9c4463',false,'','vv'),
      ('internal.phone_number_banned(text)','8044572614b6fce6a0a8d0d9b699f102','8044572614b6fce6a0a8d0d9b699f102',false,'','ss'),
      ('internal.validate_seen_hour(timestamp with time zone)','61c3718e6946b645cacb518637a0f101','61c3718e6946b645cacb518637a0f101',false,'','vv'),
      ('internal.unavailable_viewing_hours(uuid,uuid,uuid,boolean)','12f2f09ad8f1600f97d81ff4f5851a62','12f2f09ad8f1600f97d81ff4f5851a62',false,'','ss'),
      ('internal.end_posting_route_case(uuid,text,text,uuid)','8bcee1063dc20bc7779e2d7cfd12d0dd','8bcee1063dc20bc7779e2d7cfd12d0dd',false,'','vv'),
      ('internal.posting_route_text(text,integer,integer)',null::text,'26f65aff8c50dc6fb226d4339690b85a',false,'','vv'),
      ('internal.lock_posting_route_case(uuid,integer)',null::text,'20cf6e66d50860b663667b066982f5ee',false,'','vv'),
      ('internal.assert_posting_route_visit_open(boolean)',null::text,'69c38746871038ce775f4ac417bfb8a1',false,'','vv'),
      ('internal.posting_route_took_part(uuid,uuid,text)',null::text,'75cb8c4685fb0e4aa22560fc34ef91dc',false,'','vv'),
      ('internal.posting_route_address_key(text)',null::text,'eb4f699b2ad561dbf29a63d95ac5b45f',false,'','vv'),
      ('internal.posting_route_own_identity(uuid,text)',null::text,'d6e738f10e7820560174861a3adde407',false,'','vv'),
      ('internal.join_posting_route_case(uuid,uuid,uuid,text)',null::text,'bf45435eb6fdb195cc11313b2fd7ef16',false,'','vv'),
      ('internal.posting_route_visitors(uuid,uuid,timestamp with time zone)',null::text,'7a6ff538df34012433bc435851d7a7bc',false,'','vv'),
      ('internal.posting_route_hour_fits(uuid[],uuid[],timestamp with time zone)',null::text,'7f04c9ec680423198e0a1abcb11a5cd5',false,'','vv'),
      ('internal.void_posting_route_visit(uuid)',null::text,'6962f830f155d48ac445e5b1b1e78a63',false,'','vv'),
      ('internal.invite_posting_route_visit(uuid)',null::text,'ab89c8598a080f0489d467373f7f523f',false,'','vv'),
      ('internal.save_posting_route_visit_details(uuid,integer,text,text,text)',null::text,'86595661fc985d7f194341e4e408543f',false,'','vv'),
      ('internal.book_posting_route_visit(uuid,integer,timestamp with time zone,text)',null::text,'786f7fd277d34c0759131f83c03daa5d',false,'','vv'),
      ('internal.choose_posting_route_visitor(uuid,integer,uuid)',null::text,'2314fc380cfcff1ad2f42150c9dfd57c',false,'','vv'),
      ('internal.show_posting_route_code(uuid,integer,uuid,text)',null::text,'90f746a78eebd3edeffc4a6a478fced6',false,'','vv'),
      ('internal.use_posting_route_code(uuid,integer,text)',null::text,'0c1da514c6643c0a6c0d23dd17b6adf6',false,'','vv'),
      ('internal.record_posting_route_id_entry(uuid,integer,uuid,uuid,uuid,text)',null::text,'fa19ab63f5dcdfb47243b7ba4af9c8ac',false,'','vv'),
      ('internal.posting_route_visit_in_hand(uuid)',null::text,'8ed7f8c2762eb8e85d5ed27dfee67fc6',false,'','vv'),
      ('internal.reserve_posting_route_photo(uuid,text,text,boolean,numeric,numeric)',null::text,'80fe3c15b72306d9a61ff18795340ed9',false,'','vv'),
      ('internal.remove_posting_route_photo(uuid,uuid)',null::text,'f15f6957fbf84c3aa745ad5cca4b7a6f',false,'','vv'),
      ('internal.report_posting_route_visit(uuid,integer,jsonb)',null::text,'be2ae91690573bed758c12042265f2df',false,'','vv'),
      ('internal.refuse_posting_route_visit(uuid,text)',null::text,'26460f4d1374272bd576eabaa40e0d14',false,'','vv'),
      ('internal.cancel_posting_route_visit(uuid)',null::text,'f80951136c8126791539f44ef16f3405',false,'','vv'),
      ('internal.end_posting_route_visit(uuid,text)',null::text,'8e7b55fa64fc5aca203170e344f91bc1',false,'','vv')
    ) v(signature,reviewed,applied,definer,member,volatility) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(fn.signature);
    waiting:=waiting and body is not distinct from fn.reviewed;
    done:=done and body is not distinct from fn.applied;
    if body is distinct from fn.reviewed and body is distinct from fn.applied then
      raise exception 'shop visit steps rollback precondition: % is not the reviewed body (%)',fn.signature,coalesce(body,'missing') using errcode='55000';
    end if;
    -- "create or replace" and the grants below would put these back silently.
    if body is not null and (not exists(select 1 from pg_proc p where p.oid=to_regprocedure(fn.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=fn.definer and not p.proisstrict
        and p.provolatile=substr(fn.volatility,case when md5(replace(p.prosrc,E'\r\n',E'\n'))=fn.applied then 2 else 1 end,1)::"char"
        and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(fn.signature),'execute') <> (fn.member=r.role)
          or has_function_privilege(r.role,to_regprocedure(fn.signature),'execute with grant option'))) then
      raise exception 'shop visit steps rollback precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
  end loop;
  tables:=(select md5(string_agg(x.line,E'\n' order by x.line collate "C")) from (
      select 'column '||c.relname||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||' '||a.attnotnull||' '||coalesce(pg_get_expr(d.adbin,d.adrelid),'') as line
        from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
          left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
        where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_cases','posting_route_case_people','posting_route_case_codes','posting_route_case_entries','posting_route_case_photos','posting_route_case_calls','posting_route_case_events','evidence_cases','evidence_artifacts','posting_route_settings') and c.relkind='r'
      union all select 'table '||c.relname||' '||c.relrowsecurity||' '||pg_get_userbyid(c.relowner)||' '||
          exists(select 1 from unnest(array['anon','authenticated','service_role']) r(role) where has_any_column_privilege(r.role,c.oid,'select,insert,update,references')
            or has_table_privilege(r.role,c.oid,'delete,truncate,trigger'))
        from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_cases','posting_route_case_people','posting_route_case_codes','posting_route_case_entries','posting_route_case_photos','posting_route_case_calls','posting_route_case_events','evidence_cases','evidence_artifacts','posting_route_settings','frontend_staff_nonpayment_audit_events') and c.relkind in ('r','v')
      union all select 'constraint '||k.conname||' '||k.convalidated||' '||pg_get_constraintdef(k.oid) from pg_constraint k
        where k.conrelid in (select c.oid from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_cases','posting_route_case_people','posting_route_case_codes','posting_route_case_entries','posting_route_case_photos','posting_route_case_calls','posting_route_case_events','evidence_cases','evidence_artifacts','posting_route_settings')) and k.contype<>'n'
      union all select 'index '||pg_get_indexdef(i.indexrelid)||' '||i.indisvalid from pg_index i
        where i.indrelid in (select c.oid from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_cases','posting_route_case_people','posting_route_case_codes','posting_route_case_entries','posting_route_case_photos','posting_route_case_calls','posting_route_case_events','evidence_cases','evidence_artifacts','posting_route_settings'))
      union all select 'trigger '||t.tgenabled::text||' '||pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where not t.tgisinternal and c.relnamespace='private'::regnamespace and c.relname in ('posting_route_cases','posting_route_case_people','posting_route_case_codes','posting_route_case_entries','posting_route_case_photos','posting_route_case_calls','posting_route_case_events','evidence_cases','evidence_artifacts','posting_route_settings')
      union all select 'view '||coalesce(array_to_string(c.reloptions,','),'')||' '||pg_get_viewdef(c.oid) from pg_class c
        where c.relnamespace='private'::regnamespace and c.relname='frontend_staff_nonpayment_audit_events') x);
  if not done or tables is distinct from '6e63036ddc872356b29cfcebe9b44e54' then
    raise exception 'shop visit steps rollback precondition: this is not the unchanged update; fix forward' using errcode='55000'; end if;
  -- Postgres does not record which functions a function body calls.
  select string_agg(p.oid::regprocedure::text,', ' order by p.oid::regprocedure::text) into dependants
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in('api','internal','private','public')
      and coalesce(pg_get_function_sqlbody(p.oid),p.prosrc) ~* 'posting_route_text|lock_posting_route_case|assert_posting_route_visit_open|posting_route_took_part|posting_route_address_key|posting_route_own_identity|join_posting_route_case|posting_route_visitors|posting_route_hour_fits|void_posting_route_visit|invite_posting_route_visit|save_posting_route_visit_details|book_posting_route_visit|choose_posting_route_visitor|show_posting_route_code|use_posting_route_code|record_posting_route_id_entry|posting_route_visit_in_hand|reserve_posting_route_photo|remove_posting_route_photo|report_posting_route_visit|refuse_posting_route_visit|cancel_posting_route_visit|end_posting_route_visit'
      and p.oid not in(select to_regprocedure(v.signature)::oid from (values
        ('internal.posting_route_text(text,integer,integer)'),
        ('internal.lock_posting_route_case(uuid,integer)'),
        ('internal.assert_posting_route_visit_open(boolean)'),
        ('internal.posting_route_took_part(uuid,uuid,text)'),
        ('internal.posting_route_address_key(text)'),
        ('internal.posting_route_own_identity(uuid,text)'),
        ('internal.join_posting_route_case(uuid,uuid,uuid,text)'),
        ('internal.posting_route_visitors(uuid,uuid,timestamp with time zone)'),
        ('internal.posting_route_hour_fits(uuid[],uuid[],timestamp with time zone)'),
        ('internal.void_posting_route_visit(uuid)'),
        ('internal.invite_posting_route_visit(uuid)'),
        ('internal.save_posting_route_visit_details(uuid,integer,text,text,text)'),
        ('internal.book_posting_route_visit(uuid,integer,timestamp with time zone,text)'),
        ('internal.choose_posting_route_visitor(uuid,integer,uuid)'),
        ('internal.show_posting_route_code(uuid,integer,uuid,text)'),
        ('internal.use_posting_route_code(uuid,integer,text)'),
        ('internal.record_posting_route_id_entry(uuid,integer,uuid,uuid,uuid,text)'),
        ('internal.posting_route_visit_in_hand(uuid)'),
        ('internal.reserve_posting_route_photo(uuid,text,text,boolean,numeric,numeric)'),
        ('internal.remove_posting_route_photo(uuid,uuid)'),
        ('internal.report_posting_route_visit(uuid,integer,jsonb)'),
        ('internal.refuse_posting_route_visit(uuid,text)'),
        ('internal.cancel_posting_route_visit(uuid)'),
        ('internal.end_posting_route_visit(uuid,text)')
      ) v(signature));
  if dependants is not null then
    raise exception 'shop visit steps rollback precondition: other functions use the new ones: %; fix forward',dependants using errcode='55000'; end if;
  -- Nothing may be recorded between the check and the end of the rollback.
  lock table private.posting_route_settings,private.posting_route_cases,
    private.posting_route_case_people,
    private.posting_route_case_codes,
    private.posting_route_case_entries,
    private.posting_route_case_photos,
    private.posting_route_case_calls,
    private.posting_route_case_events in access exclusive mode;
  if exists(select 1 from private.posting_route_settings s where s.mode<>'off')
    or exists(select 1 from private.posting_route_cases)
    or exists(select 1 from private.posting_route_case_people)
    or exists(select 1 from private.posting_route_case_codes)
    or exists(select 1 from private.posting_route_case_entries)
    or exists(select 1 from private.posting_route_case_photos)
    or exists(select 1 from private.posting_route_case_calls)
    or exists(select 1 from private.posting_route_case_events)
    or exists(select 1 from private.evidence_cases c where c.kind='posting_route') then
    raise exception 'shop visit steps rollback precondition: posting route records exist; keep them and fix forward' using errcode='55000';
  end if;
end$$;

drop function internal.end_posting_route_visit(uuid,text);
drop function internal.cancel_posting_route_visit(uuid);
drop function internal.refuse_posting_route_visit(uuid,text);
drop function internal.report_posting_route_visit(uuid,integer,jsonb);
drop function internal.remove_posting_route_photo(uuid,uuid);
drop function internal.reserve_posting_route_photo(uuid,text,text,boolean,numeric,numeric);
drop function internal.posting_route_visit_in_hand(uuid);
drop function internal.record_posting_route_id_entry(uuid,integer,uuid,uuid,uuid,text);
drop function internal.use_posting_route_code(uuid,integer,text);
drop function internal.show_posting_route_code(uuid,integer,uuid,text);
drop function internal.choose_posting_route_visitor(uuid,integer,uuid);
drop function internal.book_posting_route_visit(uuid,integer,timestamp with time zone,text);
drop function internal.save_posting_route_visit_details(uuid,integer,text,text,text);
drop function internal.invite_posting_route_visit(uuid);
drop function internal.void_posting_route_visit(uuid);
drop function internal.posting_route_hour_fits(uuid[],uuid[],timestamp with time zone);
drop function internal.posting_route_visitors(uuid,uuid,timestamp with time zone);
drop function internal.join_posting_route_case(uuid,uuid,uuid,text);
drop function internal.posting_route_own_identity(uuid,text);
drop function internal.posting_route_address_key(text);
drop function internal.posting_route_took_part(uuid,uuid,text);
drop function internal.assert_posting_route_visit_open(boolean);
drop function internal.lock_posting_route_case(uuid,integer);
drop function internal.posting_route_text(text,integer,integer);
commit;
