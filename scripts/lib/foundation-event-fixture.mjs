// Requires a synthetic member to have created the vmtest schema.
export function eventFixture(q) {
  q(`create or replace function vmtest.media(p_owner uuid) returns uuid language plpgsql as $$
    declare oid uuid:=gen_random_uuid(); begin
      insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
        values(oid,p_owner,'image','media/'||oid,1024,1024,encode(sha256(convert_to(oid::text,'UTF8')),'hex'),'image/jpeg',800,600,'ready');
      return oid;
    end$$;
    -- An event with a ready cover; a live event (with its search document)
    -- is public until it ends.
    create or replace function vmtest.event(p_owner uuid,p_live boolean) returns uuid language plpgsql as $$
    declare pid uuid:=gen_random_uuid(); begin
      insert into private.posts(id,owner_id,kind,area,category_key,activity_key,title,description,province_id,city_id)
        values(pid,p_owner,'event','tourism_events','events',(select a.key from private.category_activities a
          join private.categories c on c.key=a.category_key where a.category_key='events' and c.activity_required
          order by a.key limit 1),'Fixture event '||left(pid::text,8),'A synthetic description long enough for every rule.',
          'gp','gp_johannesburg');
      insert into private.event_details(post_id,starts_at,ends_at,timezone)
        values(pid,date_trunc('milliseconds',now()+interval '20 days'),date_trunc('milliseconds',now()+interval '21 days'),
          'Africa/Johannesburg');
      insert into private.post_contacts(post_id,post_kind,channels) values(pid,'event',array['form']);
      insert into private.post_media(post_id,object_id,purpose,position) values(pid,vmtest.media(p_owner),'cover',0);
      if p_live then
        update private.posts set status='live',published_at=now()-interval '2 days',
          visible_until=(select e.ends_at from private.event_details e where e.post_id=pid) where id=pid;
        perform internal.write_post_projection(pid);
      end if;
      return pid;
    end$$;`);
  const event = (owner, live = true) => q(`select vmtest.event('${owner.id}',${live});`);
  return event;
}
