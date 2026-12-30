-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.search_text_candidates(p_terms text[], p_area text DEFAULT NULL::text)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
 SET "pg_trgm.word_similarity_threshold" TO '0.5'
 SET plan_cache_mode TO 'force_custom_plan'
 SET random_page_cost TO '1.1'
AS $function$
declare
  v_term text;
  v_term_q tsquery;
  v_term_ids uuid[];
begin
  if p_terms is null then
    return null;
  end if;
  v_term_ids := null;
  foreach v_term in array p_terms loop
    v_term_q := to_tsquery('simple', v_term || ':*');
    if v_term_ids is null then
      if length(v_term) >= 4 then
        select coalesce(array_agg(t.post_id), '{}'::uuid[]) into v_term_ids
        from (
          select d.post_id
          from private.post_search_documents d
          where d.is_visible
            and (p_area is null or d.area = p_area)
            and d.document @@ v_term_q
          union
          select d.post_id
          from private.post_search_documents d
          where d.is_visible
            and (p_area is null or d.area = p_area)
            and d.search_text OPERATOR(extensions.%>) v_term
            and extensions.word_similarity(v_term, d.search_text) >= 0.5
        ) t;
      else
        select coalesce(array_agg(d.post_id), '{}'::uuid[]) into v_term_ids
        from private.post_search_documents d
        where d.is_visible
          and (p_area is null or d.area = p_area)
          and d.document @@ v_term_q;
      end if;
    elsif cardinality(v_term_ids) > 2000 then
      if length(v_term) >= 4 then
        select coalesce(array_agg(t.post_id), '{}'::uuid[]) into v_term_ids
        from (
          select d.post_id
          from private.post_search_documents d
          where d.is_visible
            and d.post_id = any(v_term_ids)
            and d.document @@ v_term_q
          union
          select d.post_id
          from private.post_search_documents d
          where d.is_visible
            and d.post_id = any(v_term_ids)
            and d.search_text OPERATOR(extensions.%>) v_term
            and extensions.word_similarity(v_term, d.search_text) >= 0.5
        ) t;
      else
        select coalesce(array_agg(d.post_id), '{}'::uuid[]) into v_term_ids
        from private.post_search_documents d
        where d.is_visible
          and d.post_id = any(v_term_ids)
          and d.document @@ v_term_q;
      end if;
    else
      if length(v_term) >= 4 then
        select coalesce(array_agg(d.post_id), '{}'::uuid[]) into v_term_ids
        from private.post_search_documents d
        where d.post_id = any(v_term_ids)
          and (d.document @@ v_term_q or extensions.word_similarity(v_term, d.search_text) >= 0.5);
      else
        select coalesce(array_agg(d.post_id), '{}'::uuid[]) into v_term_ids
        from private.post_search_documents d
        where d.post_id = any(v_term_ids)
          and d.document @@ v_term_q;
      end if;
    end if;
    exit when cardinality(v_term_ids) = 0;
  end loop;
  return v_term_ids;
end;
$function$;
alter function internal.search_text_candidates(text[],text) owner to postgres;
revoke all on function internal.search_text_candidates(text[],text) from public;
