-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create view private.browse_eligible_posts with (security_invoker=true) as
 SELECT p.id
   FROM private.posts p
     JOIN private.event_details ev ON ev.post_id = p.id
  WHERE p.status = 'live'::text AND p.kind = 'event'::text AND p.published_at <= statement_timestamp() AND p.visible_until > statement_timestamp() AND ev.ends_at > statement_timestamp() AND NOT (p.owner_id = ANY ((ARRAY( SELECT blocked_acct.id
           FROM ( SELECT u.id
                   FROM auth.users u
                  WHERE u.is_anonymous IS NOT FALSE OR u.deleted_at IS NOT NULL OR u.email_confirmed_at IS NULL OR u.banned_until > statement_timestamp()
                UNION ALL
                 SELECT c.user_id AS id
                   FROM private.account_closures c
                UNION ALL
                 SELECT c.subject_id AS id
                   FROM private.decisions d
                     JOIN private.evidence_cases c ON c.id = d.case_id
                     LEFT JOIN private.frontend_account_restrictions x ON x.decision_id = d.id AND NOT x.emergency
                  WHERE d.status = 'approved'::text AND d.action = 'restrict_account'::text AND x.lifted_at IS NULL AND ((d.scope_kind = ANY (ARRAY['native'::text, 'report_ban'::text])) OR LEAST(d.approved_at + make_interval(days => d.suspension_days), x.ends_at) > statement_timestamp())
                UNION ALL
                 SELECT x.account_id AS id
                   FROM private.frontend_account_restrictions x
                  WHERE x.emergency AND x.lifted_at IS NULL AND x.ends_at > statement_timestamp()) blocked_acct
          WHERE blocked_acct.id IS NOT NULL)))) AND NOT (p.id = ANY ((ARRAY( SELECT h.post_id
           FROM private.frontend_content_holds h
          WHERE h.released_at IS NULL AND h.post_id IS NOT NULL))))
UNION ALL
 SELECT p.id
   FROM private.posts p
     JOIN private.post_activations a ON a.post_id = p.id AND a.released_at IS NULL
     JOIN private.entitlements e_1 ON e_1.id = a.entitlement_id
  WHERE p.status = 'live'::text AND p.kind <> 'event'::text AND p.published_at <= statement_timestamp() AND e_1.status = 'active'::text AND e_1.starts_at <= statement_timestamp() AND e_1.ends_at > statement_timestamp() AND e_1.owner_id IS NOT NULL AND NOT (e_1.source = 'retail_paid'::text AND (e_1.payment_id = ANY ((ARRAY( SELECT pay.id
           FROM private.payments pay
          WHERE pay.status <> 'complete'::text))))) AND
        CASE
            WHEN a.owner_id IS DISTINCT FROM p.owner_id THEN false
            WHEN e_1.area IS NOT NULL AND e_1.area <> p.area THEN false
            ELSE true
        END AND NOT (p.owner_id = ANY ((ARRAY( SELECT blocked_acct.id
           FROM ( SELECT u.id
                   FROM auth.users u
                  WHERE u.is_anonymous IS NOT FALSE OR u.deleted_at IS NOT NULL OR u.email_confirmed_at IS NULL OR u.banned_until > statement_timestamp()
                UNION ALL
                 SELECT c.user_id AS id
                   FROM private.account_closures c
                UNION ALL
                 SELECT c.subject_id AS id
                   FROM private.decisions d
                     JOIN private.evidence_cases c ON c.id = d.case_id
                     LEFT JOIN private.frontend_account_restrictions x ON x.decision_id = d.id AND NOT x.emergency
                  WHERE d.status = 'approved'::text AND d.action = 'restrict_account'::text AND x.lifted_at IS NULL AND ((d.scope_kind = ANY (ARRAY['native'::text, 'report_ban'::text])) OR LEAST(d.approved_at + make_interval(days => d.suspension_days), x.ends_at) > statement_timestamp())
                UNION ALL
                 SELECT x.account_id AS id
                   FROM private.frontend_account_restrictions x
                  WHERE x.emergency AND x.lifted_at IS NULL AND x.ends_at > statement_timestamp()) blocked_acct
          WHERE blocked_acct.id IS NOT NULL)))) AND (e_1.owner_id = p.owner_id OR (EXISTS ( SELECT 1
           FROM private.current_account_access fo
          WHERE fo.id = e_1.owner_id)) AND (EXISTS ( SELECT 1
           FROM private.entitlement_members m
          WHERE m.entitlement_id = e_1.id AND m.member_id = p.owner_id))) AND NOT ((p.id = ANY ((ARRAY( WITH mins AS MATERIALIZED (
                 SELECT COALESCE(min(e0.max_photos), 0) AS mp,
                    COALESCE(min(e0.max_videos), 0) AS mv
                   FROM private.entitlements e0
                  WHERE e0.status = 'active'::text AND e0.ends_at > statement_timestamp()
                )
         SELECT pm.post_id
           FROM private.post_media pm,
            mins
          WHERE pm.purpose = 'video'::text AND pm."position" >= mins.mv
        UNION
         SELECT pm.post_id
           FROM private.post_media pm,
            mins
          WHERE pm.purpose = 'gallery'::text AND pm."position" >= GREATEST(mins.mp - 2, 0)
        UNION
         SELECT pm.post_id
           FROM private.post_media pm,
            mins
          WHERE mins.mp <= 1 AND (pm.purpose = ANY (ARRAY['cover'::text, 'logo'::text])))))) AND ((( SELECT count(DISTINCT pm.object_id) AS count
           FROM private.post_media pm
          WHERE pm.post_id = p.id AND pm.purpose <> 'video'::text)) > e_1.max_photos OR (( SELECT count(DISTINCT pm.object_id) AS count
           FROM private.post_media pm
          WHERE pm.post_id = p.id AND pm.purpose = 'video'::text)) > e_1.max_videos)) AND NOT (p.id = ANY ((ARRAY( SELECT h.post_id
           FROM private.frontend_content_holds h
          WHERE h.released_at IS NULL AND h.post_id IS NOT NULL))))
UNION ALL
 SELECT p.id
   FROM ( SELECT e2.id
           FROM private.entitlements n
             JOIN private.entitlements e2 ON e2.id = n.slot_id OR e2.slot_id = n.slot_id
          WHERE n.slot_id IS NOT NULL AND n.status = 'active'::text AND n.ends_at > statement_timestamp()
        UNION
         SELECT e2.id
           FROM private.entitlements n
             JOIN private.entitlements e2 ON e2.package_id = n.package_id
          WHERE n.package_id IS NOT NULL AND n.status = 'active'::text AND n.ends_at > statement_timestamp()
        UNION
         SELECT e2.id
           FROM private.entitlements n
             JOIN private.entitlements e2 ON e2.owner_id = n.owner_id AND e2.package_id IS NULL AND e2.source = 'retail_paid'::text
          WHERE n.package_id IS NOT NULL AND n.status = 'active'::text AND n.ends_at > statement_timestamp()) bridged
     JOIN private.entitlements e_1 ON e_1.id = bridged.id
     JOIN private.post_activations a ON a.entitlement_id = e_1.id AND a.released_at IS NULL
     JOIN private.posts p ON p.id = a.post_id
     JOIN private.current_account_access u ON u.id = p.owner_id
  WHERE p.status = 'live'::text AND p.kind <> 'event'::text AND p.published_at <= statement_timestamp() AND a.owner_id = p.owner_id AND e_1.status = 'active'::text AND e_1.starts_at <= statement_timestamp() AND e_1.ends_at <= statement_timestamp() AND internal.slot_chain_end(e_1.id) > statement_timestamp() AND (e_1.area IS NULL OR e_1.area = p.area) AND (e_1.owner_id = p.owner_id OR (EXISTS ( SELECT 1
           FROM private.current_account_access fo
          WHERE fo.id = e_1.owner_id)) AND (EXISTS ( SELECT 1
           FROM private.entitlement_members m
          WHERE m.entitlement_id = e_1.id AND m.member_id = p.owner_id))) AND (e_1.source <> 'retail_paid'::text OR (EXISTS ( SELECT 1
           FROM private.payments pay
          WHERE pay.id = e_1.payment_id AND pay.owner_id = e_1.owner_id AND pay.status = 'complete'::text))) AND (( SELECT count(DISTINCT pm.object_id) AS count
           FROM private.post_media pm
          WHERE pm.post_id = p.id AND pm.purpose <> 'video'::text)) <= e_1.max_photos AND (( SELECT count(DISTINCT pm.object_id) AS count
           FROM private.post_media pm
          WHERE pm.post_id = p.id AND pm.purpose = 'video'::text)) <= e_1.max_videos AND NOT (EXISTS ( SELECT 1
           FROM private.frontend_content_holds h
          WHERE h.post_id = p.id AND h.released_at IS NULL));
alter view private.browse_eligible_posts owner to postgres;
revoke all on private.browse_eligible_posts from public;
comment on view private.browse_eligible_posts is 'The posts of private.public_eligible_posts, for lists that read them all. The same rule: change both together (scripts/test-foundation-public-browse-and-showroom-scaling.mjs compares them).';
