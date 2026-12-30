do $$begin
  set transaction read only;
end$$;
select 'summary', 'member activity: ' || case count(to_regprocedure(name))
  when 0 then 'update not applied'
  when 4 then 'already applied'
  else 'partial installation - investigate before applying'
end from unnest(array['api.list_my_liked_posts()', 'api.get_my_enquiry_totals()',
  'internal.list_my_liked_posts()', 'internal.get_my_enquiry_totals()']) as f(name);
