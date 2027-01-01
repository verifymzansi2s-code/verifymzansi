#!/usr/bin/env node
// Behaviour checks for 20261231203000_posting_route_blocks.sql: who may give an
// approval on a posting route, what stops one, what a ban blocks and how that is
// lifted or released, that one person is never accepted twice, the locked name,
// the authenticator app and the partner rules. Accounts without an approval get
// exactly what they got before.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Both routes are off and stay off in every real database; they are opened
// here only, by replacing a table check in the throwaway database.
//
//   node --import tsx scripts/test-foundation-posting-route-blocks.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { sqlLiteral } from "./lib/foundation-sql-checks.mjs";
import { REVIEWED_IDENTITY_SQL } from "./lib/foundation-sql-lint.mjs";
import {
  P30,
  checkBodiesPreflightAndApply,
  fingerprintOf,
  ozowPurchase,
  psqlSessions,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261231203000_posting_route_blocks.sql";
const LABEL = "posting route blocks";
const BODIES = {
  "internal.same_identity(uuid,uuid)": [
    "535e5c87d944edd45bd2b3dce28f98b6",
    "f61e4ce92737768230a6b80268b80f2d",
  ],
  "internal.assess_identity_upload(uuid,text,text,text)": [
    "ec8355fe3797a0ecdc58a0d8494c1cb5",
    "adb182d0629314c7fe7e08e98d2383f2",
  ],
  "internal.slot_limit_key(uuid)": [
    "1c6f86c48a2aee77dd7a830c9edba7d2",
    "f22161828e96525602a1785136a59838",
  ],
  "internal.lift_frontend_account_restriction(uuid,integer,text)": [
    "6cf9c2c147cf3d684583866c9c81a33a",
    "5f61d8be09e3ddf4453d358c51437761",
  ],
  "internal.slot_approval_ends(uuid)": [
    "0d275aee161c90cae95ed61cdf284529",
    "6a96ae9eb99a135f851d521000975bc0",
  ],
  "internal.member_second_step(uuid,jsonb)": [
    "f6c34233b52010f88a6613d3c7789789",
    "5db3717cd02df042c2a2d2182259a486",
  ],
  "internal.posting_permission_key(uuid,uuid)": [
    "ee441ba79668a66eaae5900c597001d9",
    "e68443e62e1e9a76d40ab6b4a264c0a6",
  ],
  "internal.phone_number_banned(text)": [
    "07c5a85df974869e998f05d22ba00240",
    "8044572614b6fce6a0a8d0d9b699f102",
  ],
  "internal.phone_number_banned_for(uuid,text)": [
    "38ee50fb1e1f49225e3a45dfaaa09252",
    "5902d263db6c64ced922fcf722a37623",
  ],
  "internal.profile_guard()": [
    "ca4c4a157f59c30e1c1cc8f4ba8413af",
    "ffef6878d6a22b7139eb6443752114bc",
  ],
  "internal.enter_partner_code(text)": [
    "080448ecb3758866510ea2d349ad119f",
    "88854c2afaab6d612622442e2f6952c0",
  ],
  "internal.payment_delivery_commission(uuid)": [
    "3703e545a484a08b9f5565938c84dc43",
    "666b863b4dfb2e7b4177633c0cdec91d",
  ],
};
const FRESH = [
  "internal.posting_route_blocked(text,text)",
  "internal.public_email_domain(text)",
  "internal.posting_route_identity_clash(uuid,text)",
  "internal.posting_route_related(uuid,uuid)",
  "internal.posting_route_partner_conflict(uuid,uuid)",
  "internal.assert_posting_route_staff(uuid,uuid,text)",
  "internal.record_posting_route_staff_answer(uuid,boolean)",
  "internal.record_posting_route_id_holds(uuid)",
  "internal.clear_posting_route_id_holds(uuid,text)",
  "internal.posting_route_held(uuid)",
  "internal.free_posting_route_phone(uuid,text)",
  "internal.finish_posting_route_lift(uuid)",
  "internal.propose_posting_route_block_release(uuid,text)",
  "internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean)",
  "internal.posting_route_permission_guard()",
  "internal.posting_route_identity_guard()",
  "internal.posting_route_fact_guard()",
  "internal.posting_route_phone_guard()",
  "internal.posting_route_id_refused()",
  "internal.posting_route_ban_effect()",
];
const TABLES = [
  "posting_route_identities",
  "posting_route_blocks",
  "posting_route_id_holds",
  "posting_route_staff_answers",
];
const NOT_APPLIED = /^posting route blocks: update not applied; approvals: 0; open routes: 0$/;
const APPLIED = /^posting route blocks: already applied; approvals: 0; open routes: 0$/;
const NOT_CLEAR = /posting_route_not_clear/;
const NOT_ALLOWED = /posting_route_staff_not_allowed/;
const REASON = "Synthetic staff reason";

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "route-blocks", title: "Posting route blocks" },
  async ({ database, check, kit, world, admin, admin2 }) => {
    const { q, json, fails, member, staff, service, run } = kit;
    q(REVIEWED_IDENTITY_SQL);
    for (const [person, by, label] of [
      [admin, admin2, "route-blocks-admin"],
      [admin2, admin, "route-blocks-admin2"],
    ])
      q(`set session_replication_role=replica;
        delete from private.accepted_identity_facts where owner_id='${person.id}';
        delete from private.verification_phone_proofs where owner_id='${person.id}';
        delete from private.verification_localities where owner_id='${person.id}';
        set session_replication_role=origin;
        select vmtest.reviewed('${person.id}','${by.id}','${fingerprintOf(label)}');`);
    /** Staff with a full accepted ID review of their own. */
    const reviewer = (label, role) => {
      const person = world.staffUser(label, role);
      q(`select vmtest.reviewed('${person.id}','${admin.id}','${fingerprintOf(label)}');`);
      return person;
    };
    const visitor = reviewer("blocks-visitor", "moderator");
    /** An internal command as this staff member: later steps give it a door. */
    const inside = (person, sql) =>
      staff(person, sql).replace("set role authenticated;", "set role postgres;");

    let phones = 0;
    const nextPhone = () => `+2783${String(++phones).padStart(7, "0")}`;
    const prove = (person, phone) =>
      q(`set session_replication_role=replica; insert into private.verification_phone_proofs(owner_id,challenge_id,phone)
        values('${person.id}',gen_random_uuid(),'${phone}');`);
    const withoutId = (label, email = null) => {
      const person = { ...world.user(label), phone: nextPhone() };
      prove(person, person.phone);
      q(`set session_replication_role=replica; insert into private.verification_localities(owner_id,province_id,city_id)
        values('${person.id}','gp','gp_johannesburg');`);
      if (email) {
        person.email = email;
        q(`update auth.users set email='${email}' where id='${person.id}';`);
      }
      return person;
    };
    const app = (person) => {
      q(
        `insert into auth.mfa_factors(user_id,factor_type,status) values('${person.id}','totp','verified');`
      );
      return person;
    };
    const outcome = (sql) => {
      const result = run(sql);
      if (result.status === 0) return result.stdout.trim().split("\n").at(-1);
      const error = /ERROR:\s+([0-9A-Z]{5}): (.*)/.exec(result.stderr);
      return `${error[1]} ${error[2].trim()}`;
    };
    const hex = (n) => n.toString(16).padStart(64, "0");
    let documents = 1000;
    const assessSql = (person, print) =>
      service(
        `select api.assess_identity_upload('${person.id}','${print}','${hex(++documents)}','${hex(++documents)}');`
      );
    const nameSql = (person, name) => {
      const revision = q(`select revision from private.profiles where account_id='${person.id}';`);
      return member(person, `select api.save_my_profile(${revision},${sqlLiteral(name)},null);`);
    };
    const legalSql = (person, first, last) => {
      const revision = q(`select revision from private.profiles where account_id='${person.id}';`);
      return member(
        person,
        `select api.save_my_legal_name(${revision},${sqlLiteral(first)},${sqlLiteral(last)});`
      );
    };
    const banned = (phone, person) =>
      q(
        person
          ? `select internal.phone_number_banned_for('${person.id}','${phone}');`
          : `select internal.phone_number_banned('${phone}');`
      );
    const partnerOf = (person) =>
      q(`set session_replication_role=replica; insert into private.partners(account_id,code,status,created_by,agreement_version,agreement_accepted_at,agreement_signed_name)
        values('${person.id}',upper(substr(md5('${person.id}'),1,8)),'active','${admin.id}','partner-agreement-v1',now(),'Synthetic Partner') returning code;`);
    const codeSql = (person, code) => member(person, `select api.enter_partner_code('${code}');`);

    /** Everything this update could touch, for accounts without an approval. */
    const everyone = (when) => {
      const one = world.reviewedId(`blocks-one-${when}`, admin);
      const twin = world.reviewedId(`blocks-twin-${when}`, admin);
      const plain = withoutId(`blocks-plain-${when}`);
      const code = partnerOf(one);
      const other = withoutId(`blocks-other-${when}`);
      return [
        outcome(assessSql(plain, fingerprintOf("nobody"))),
        outcome(assessSql(plain, one.fingerprint)),
        q(
          `select internal.same_identity('${one.id}','${one.id}'),internal.same_identity('${one.id}','${twin.id}');`
        ),
        banned(plain.phone),
        banned(plain.phone, plain),
        outcome(nameSql(plain, "Synthetic Name")).startsWith("{"),
        outcome(legalSql(plain, "Synthetic", "Person")).startsWith("{"),
        outcome(nameSql(plain, "Other Name")).startsWith("{"),
        outcome(codeSql(one, code)),
        outcome(codeSql(other, code)).replace(code, "code"),
        outcome(member(plain, "select api.get_my_profile();")).startsWith("{"),
        q(`select coalesce(internal.posting_permission_key('${plain.id}',null),'none'),
          internal.posting_permission_key('${one.id}',null)='${one.fingerprint}';`),
      ];
    };

    let before;
    await check("before the update: what accounts without an approval get", () => {
      before = everyone("before");
      assert.match(before[1], /"blocked": *true/);
      assert.equal(before[11], "none|t");
    });
    await checkBodiesPreflightAndApply(kit, database, check, {
      label: LABEL,
      bodies: BODIES,
      notApplied: NOT_APPLIED,
      applied: APPLIED,
      rows: 2,
    });
    await check("after the update they get exactly the same", () => {
      assert.deepEqual(everyone("after"), before);
      for (const table of TABLES) assert.equal(kit.count(`private.${table}`), 0, table);
    });
    await check("the new tables and functions are closed", () => {
      for (const role of ["anon", "authenticated", "service_role"]) {
        for (const signature of FRESH)
          assert.equal(
            q(`select has_function_privilege('${role}','${signature}','execute');`),
            "f"
          );
        for (const table of TABLES)
          fails(kit.asRole(role, `select 1 from private.${table};`), "42501");
      }
    });
    await check("a repeated run and the rollback refuse any later change", () => {
      const parts = [
        [
          "alter table private.posting_route_blocks add column extra text;",
          "alter table private.posting_route_blocks drop column extra;",
        ],
        [
          "alter table private.accepted_identity_facts disable trigger posting_route_fact_guard;",
          "alter table private.accepted_identity_facts enable trigger posting_route_fact_guard;",
        ],
        [
          "grant select on private.posting_route_identities to authenticated;",
          "revoke select on private.posting_route_identities from authenticated;",
        ],
        [
          `grant execute on function ${FRESH[0]} to anon;`,
          `revoke execute on function ${FRESH[0]} from anon;`,
        ],
      ];
      for (const [damage, repair] of parts) {
        q(damage);
        assert.match(kit.preflight()[0][1], /unexpected state/, damage);
        for (const sql of [kit.step.sql, kit.rollbackSql]) fails(sql, "55000");
        q(repair);
        assert.match(kit.preflight()[0][1], APPLIED, repair);
      }
      q(
        "create function internal.synthetic_reader() returns boolean language sql as $$ select internal.posting_route_held(null) $$;"
      );
      fails(kit.rollbackSql, "55000", /synthetic_reader/);
      q("drop function internal.synthetic_reader();");
    });

    // ------------------------------------------- a route opened in this test
    q(`alter table private.posting_route_settings drop constraint posting_route_settings_mode_check;
      alter table private.posting_route_settings add constraint posting_route_settings_mode_check
        check (mode in ('off','existing_only','on'));
      insert into private.posting_route_settings(route,mode) values('shop_visit','on'),('company','on')
        on conflict(route) do update set mode='on';`);
    const answer = (who, person, independent = true) =>
      q(
        inside(
          who,
          `select internal.record_posting_route_staff_answer('${person.id}',${independent});`
        )
      );
    const answers = (person, who = [visitor, admin]) => {
      for (const one of who) answer(one, person);
      return person;
    };
    const approvalSql = (person, input = {}) => {
      const values = {
        owner_id: person.id,
        route: "shop_visit",
        approved_name: "Synthetic Corner Store",
        phone: person.phone,
        city_id: "gp_johannesburg",
        address_text: `${++phones} Example Street`,
        gathered_by: visitor.id,
        approved_by: admin.id,
        ...input,
      };
      const names = Object.keys(values).filter((name) => values[name] !== null);
      return `insert into private.posting_route_permissions(${names.join(",")},expires_at)
        values(${names.map((name) => sqlLiteral(values[name])).join(",")},now()+interval '12 months') returning id;`;
    };
    const identitySql = (person, print, name = "Synthetic Person") =>
      `insert into private.posting_route_identities(permission_id,owner_id,identity_hmac,confirmed_name)
        select r.id,r.owner_id,'${print}',${sqlLiteral(name)} from private.posting_route_permissions r
        where r.owner_id='${person.id}' and r.ended_at is null;`;
    let shops = 0;
    const ready = (label) => answers(app(withoutId(`blocks-${label}-${++shops}`)));
    const shop = (label = "shop") => {
      const person = ready(label);
      person.permission = q(approvalSql(person));
      person.print = fingerprintOf(person.id);
      q(identitySql(person, person.print));
      return person;
    };
    const companyInput = (person, number, email) => ({
      route: "company",
      address_text: null,
      registration_number: number,
      sign_in_email: email ?? person.email,
    });
    const company = (number, domain) => {
      const person = withoutId(`blocks-company-${++shops}`, `office@${domain}`);
      answers(app(person));
      person.permission = q(approvalSql(person, companyInput(person, number)));
      return person;
    };
    const key = (person) =>
      q(`select coalesce(internal.posting_permission_key('${person.id}',null),'none');`);
    const running = (person) => assert.notEqual(key(person), "none");
    const held = (person) => assert.equal(key(person), "none");
    const end = (person) =>
      q(
        `update private.posting_route_permissions set ended_at=now(),end_reason='Synthetic end' where id='${person.permission}';`
      );

    // -------------------------------------------------------- staff and owner
    await check("an approval needs two independent staff members with their own ID review", () => {
      const person = app(withoutId("blocks-staff"));
      fails(approvalSql(person), "42501", NOT_ALLOWED); // nobody answered
      answer(visitor, person);
      fails(approvalSql(person), "42501", NOT_ALLOWED);
      answer(admin, person, false);
      fails(approvalSql(person), "42501", NOT_ALLOWED);
      answer(admin, person);
      q(`begin; ${approvalSql(person)} rollback;`);
      // The latest answer counts.
      answer(visitor, person, false);
      fails(approvalSql(person), "42501", NOT_ALLOWED);
      answer(visitor, person);
      const without = world.staffUser("blocks-no-id", "governor");
      answer(without, person);
      fails(approvalSql(person, { approved_by: without.id }), "42501", NOT_ALLOWED);
      fails(approvalSql(person, { gathered_by: without.id }), "42501", NOT_ALLOWED);
      // A moderator gathers but never approves; an ordinary member does neither.
      const second = reviewer("blocks-second", "moderator");
      answer(second, person);
      fails(approvalSql(person, { approved_by: second.id }), "42501", NOT_ALLOWED);
      const ordinary = world.reviewedId("blocks-ordinary", admin);
      fails(approvalSql(person, { gathered_by: ordinary.id }), "42501", NOT_ALLOWED);
      // A role that ended, and an ID review that ended.
      q(
        `update private.staff_roles set revoked_at=now(),revoked_by='${admin.id}' where user_id='${second.id}';`
      );
      fails(approvalSql(person, { gathered_by: second.id }), "42501", NOT_ALLOWED);
      const third = reviewer("blocks-third", "moderator");
      answer(third, person);
      q(
        `set session_replication_role=replica; update private.accepted_identity_facts set revoked_at=now() where owner_id='${third.id}';`
      );
      fails(approvalSql(person, { gathered_by: third.id }), "42501", NOT_ALLOWED);
      q(approvalSql(person));
      held(person); // a shop posts only with its person confirmed
      assert.equal(q(`select internal.slot_approval_ends('${person.id}');`), "-infinity");
      q(identitySql(person, fingerprintOf(person.id)));
      running(person);
      fails(
        inside(visitor, `select internal.record_posting_route_staff_answer('${visitor.id}',true);`),
        "22023"
      );
      fails("delete from private.posting_route_staff_answers;", "23514", /append-only/);
    });
    await check("no shared person, phone, email or partner between staff and owner", () => {
      const phoneOf = (who) =>
        q(
          `select phone from private.verification_phone_proofs where owner_id='${who.id}' and revoked_at is null;`
        );
      // A number the owner proved before, that the visitor uses now.
      const shared = ready("shared-phone");
      q(`set session_replication_role=replica; insert into private.verification_phone_proofs(owner_id,challenge_id,phone,revoked_at)
        values('${shared.id}',gen_random_uuid(),'${phoneOf(visitor)}',now());`);
      fails(approvalSql(shared), "42501", NOT_ALLOWED);
      q(`update auth.users set email='blocks.visitor@gmail.com' where id='${visitor.id}';`);
      const mail = answers(app(withoutId("blocks-mail", "blocksvisitor+shop@googlemail.com")));
      fails(approvalSql(mail), "42501", NOT_ALLOWED);
      const near = answers(app(withoutId("blocks-near", "blocksvisitor@example.invalid")));
      q(`begin; ${approvalSql(near)} rollback;`);
      // One person behind two staff accounts, by their ID reviews now or before.
      const double = reviewer("blocks-double", "governor");
      world.pastIdentity(double, admin, fingerprintOf("blocks-visitor"));
      const person = ready("double");
      answer(double, person);
      fails(approvalSql(person, { approved_by: double.id }), "42501", NOT_ALLOWED);
      // The member's own partner.
      const partner = reviewer("blocks-partner", "moderator");
      partnerOf(partner);
      answer(partner, person);
      q(`insert into private.account_acquisitions(account_id,source,partner_id)
        select '${person.id}','partner',p.id from private.partners p where p.account_id='${partner.id}';`);
      fails(approvalSql(person, { gathered_by: partner.id }), "42501", /staff_referred_customer/);
    });
    await check("a person who was once one of the two staff members is refused", () => {
      const person = ready("staff-print");
      const old = fingerprintOf("blocks-visitor-old");
      world.pastIdentity(visitor, admin, old);
      person.permission = q(approvalSql(person));
      fails(identitySql(person, old), "42501", NOT_ALLOWED);
      held(person);
    });
    await check("the owner needs an authenticator app, a company its own email domain", () => {
      const person = answers(withoutId("blocks-app"));
      fails(approvalSql(person), "PT409", /posting_route_second_step/);
      app(person);
      person.permission = q(approvalSql(person));
      // The app counts for every command, and removing it stops them all.
      fails(member(person, "select api.get_my_profile();"), "42501", /second_step_required/);
      q(`delete from auth.mfa_factors where user_id='${person.id}';`);
      fails(member(person, "select api.get_my_profile();"), "42501", /second_step_setup_required/);
      fails(member(person, "select api.get_my_billing();"), "42501", /second_step_setup_required/);
      end(person);
      assert.match(outcome(member(person, "select api.get_my_profile();")), /^\{/);
      const office = answers(app(withoutId("blocks-office", "shop@gmail.com")));
      fails(
        approvalSql(office, companyInput(office, "2021/000001/07")),
        "PT409",
        /posting_route_company_email/
      );
      for (const [domain, open] of [
        ["yahoo.co.za", "t"],
        ["mail.mweb.co.za", "t"],
        ["notgmail.com", "f"],
        ["gmail.com.example.invalid", "f"],
      ])
        assert.equal(q(`select internal.public_email_domain('${domain}');`), open, domain);
    });
    await check("an approval keeps its account and route, and an ended one stays ended", () => {
      const person = shop("fixed");
      const change = (what) =>
        `update private.posting_route_permissions set ${what} where id='${person.permission}';`;
      for (const what of [
        `owner_id='${admin2.id}'`,
        "route='company'",
        "route_key=route_key||'x'",
        "approved_name='Another Store'",
        `phone='${nextPhone()}'`,
        "city_id='wc_cape_town'",
        "address_text='9 Another Street'",
        `gathered_by='${admin2.id}'`,
        `approved_by='${admin2.id}'`,
        "granted_at=granted_at-interval '1 day'",
        "expires_at=expires_at+interval '1 day'",
      ])
        fails(change(what), "23514", /not changed/);
      q(change("paused_at=now(),pause_reason='Synthetic pause'"));
      held(person);
      q(change("paused_at=null,pause_reason=null"));
      running(person);
      const stopped = shop("stopped");
      const stop = (what) =>
        `update private.posting_route_permissions set ${what} where id='${stopped.permission}';`;
      q(stop("stopped_at=now(),stop_reason='Synthetic stop'"));
      held(stopped);
      for (const what of ["stopped_at=null,stop_reason=null", "stop_reason='Another reason'"]) {
        fails(stop(what), "23514", /not undone/);
      }
      end(stopped);
      fails(stop("stopped_at=null,stop_reason=null"), "23514", /stays ended/);
      q(change("expires_at=now()+interval '6 months'"));
      end(person);
      fails(change("ended_at=null,end_reason=null"), "23514", /stays ended/);
      fails(change("expires_at=now()+interval '5 months'"), "23514", /stays ended/);
    });

    // ------------------------------------------------------ one person, once
    /** An ID acceptance of this fingerprint, without its submission. */
    const accept = (
      person,
      print
    ) => `insert into private.accepted_identity_facts(owner_id,submission_id,identity_hmac,reviewed_by)
        values('${person.id}',gen_random_uuid(),'${print}','${admin.id}');`;
    await check("a person confirmed for a shop is not accepted for another account", () => {
      const first = shop("person");
      running(first);
      const second = ready("person-again");
      second.permission = q(approvalSql(second));
      fails(identitySql(second, first.print), "PT409", NOT_CLEAR);
      const reviewed = world.reviewedId("blocks-has-id", admin);
      fails(identitySql(second, reviewed.fingerprint), "PT409", NOT_CLEAR);
      // The other way round: an ID check with the shop's fingerprint.
      const plain = withoutId("blocks-later-id");
      const seen = json(assessSql(plain, first.print));
      assert.deepEqual(seen, { blocked: true, risk_score: 75 });
      fails(accept(plain, first.print), "42501", /identity cannot be accepted/);
      // A correction is only recorded by the release of its block.
      fails(
        `update private.posting_route_identities set corrected_at=now() where owner_id='${first.id}';`,
        "23514"
      );
      // The same account may pass the ID check, but only as the same person.
      assert.deepEqual(json(assessSql(first, first.print)), { blocked: false, risk_score: 0 });
      assert.equal(json(assessSql(first, fingerprintOf("somebody else"))).blocked, true);
      fails(accept(first, fingerprintOf("somebody else")), "42501", /identity cannot be accepted/);
      // The existing holder is never touched, and an ended approval frees the person.
      running(first);
      end(first);
      q(identitySql(second, first.print));
      running(second);
      fails(
        `update private.posting_route_identities set confirmed_name='Other Name' where owner_id='${second.id}';`,
        "23514"
      );
    });
    await check("an account never returns to its approval after an accepted ID review", () => {
      const person = shop("group");
      q(`set session_replication_role=replica; ${accept(person, person.print)}`);
      held(person);
      q(
        `set session_replication_role=replica; update private.accepted_identity_facts set revoked_at=now() where owner_id='${person.id}';`
      );
      held(person);
      // For slots and packages an ordinary member with an ended ID review.
      assert.equal(q(`select internal.slot_approval_ends('${person.id}') is null;`), "t");
      const limit = () =>
        q(`select internal.individual_slot_limit(internal.slot_limit_key('${person.id}'));`);
      assert.equal(limit(), "4");
      // Staff may give a new approval afterwards, but not beside an accepted ID.
      end(person);
      person.permission = q(approvalSql(person));
      q(identitySql(person, person.print));
      running(person);
      assert.equal(limit(), "1");
      const reviewed = answers(app(world.reviewedId("blocks-id-member", admin)));
      reviewed.phone = q(
        `select phone from private.verification_phone_proofs where owner_id='${reviewed.id}' and revoked_at is null;`
      );
      fails(approvalSql(reviewed), "PT409", NOT_CLEAR);
    });
    await check("two approvals of one person at the same moment: one is refused", async () => {
      const { session } = psqlSessions(database);
      const pair = [ready("race"), ready("race")];
      for (const person of pair) person.permission = q(approvalSql(person));
      const print = fingerprintOf("blocks-race");
      const results = await Promise.all(
        pair.map((person) =>
          session(`begin; ${identitySql(person, print)} select pg_sleep(1); commit;`)
        )
      );
      assert.deepEqual(results.map((r) => r.status === 0).sort(), [false, true]);
      assert.match(results.find((r) => r.status !== 0).stderr, NOT_CLEAR);
      assert.equal(kit.count(`private.posting_route_identities where identity_hmac='${print}'`), 1);
      assert.deepEqual(pair.map((person) => key(person) === "none").sort(), [false, true]);
    });
    await check("only an open shop approval of the same account gets a confirmed person", () => {
      const office = company("2021/000002/07", "synthetic-two.example.invalid");
      fails(
        `insert into private.posting_route_identities(permission_id,owner_id,identity_hmac,confirmed_name)
          values('${office.permission}','${office.id}','${fingerprintOf("x")}','Synthetic Person');`,
        "23514"
      );
      const person = shop("wrong-owner");
      fails(
        `insert into private.posting_route_identities(permission_id,owner_id,identity_hmac,confirmed_name)
          values('${person.permission}','${office.id}','${fingerprintOf("x")}','Synthetic Person');`,
        "23514"
      );
    });

    // ---------------------------------------------------------------- bans
    /** A decided ban or suspension, as the two commands record it. */
    const restrict = (person, kind = "ban") =>
      q(`set session_replication_role=replica;
        with c as (insert into private.evidence_cases(subject_id,kind,status) values('${person.id}','restriction','decided') returning id),
        d as (insert into private.decisions(case_id,action,payload,case_version,reviewed_snapshot,proposed_by,approved_by,approved_at,status,scope_kind,suspension_days)
          select id,'restrict_account','{}',1,'[]','${admin.id}','${admin2.id}',now(),'approved',
            '${kind === "ban" ? "report_ban" : "report_suspension"}',${kind === "ban" ? "null" : 5} from c returning id)
        select id from d;`);
    const ban = (person, kind = "ban", emergency = false) =>
      q(`insert into private.frontend_account_restrictions(decision_id,account_id,kind,reason,emergency,starts_at,ends_at)
        values('${restrict(person, kind)}','${person.id}','${kind}','Synthetic restriction',${emergency},now(),
          ${kind === "ban" ? "null" : "now()+interval '5 days'"}) returning id;`);
    const liftSql = (id, who = admin2) =>
      staff(who, `select api.lift_frontend_account_restriction('${id}',1,'${REASON}');`);
    const blocks = (person) =>
      q(`select coalesce(string_agg(kind,',' order by kind),'') from private.posting_route_blocks
        where owner_id='${person.id}' and lifted_at is null and released_at is null;`);
    const allocated = (kind, value) =>
      q(`select internal.posting_route_blocked('${kind}','${value}');`);

    /** The command that confirms a phone number by its code. */
    const verifyPhoneSql = (person, phone) =>
      `set session_replication_role=replica;
      insert into private.verification_phone_challenges(id,owner_id,phone,otp_hash,attempts,expires_at)
        values('${person.id}','${person.id}','${phone}',repeat('a',64),1,now()+interval '10 minutes')
        on conflict(id) do nothing;
      set session_replication_role=origin;
      select internal.finalize_verification_phone('${person.id}','${person.id}',repeat('a',64));`;
    await check("a ban blocks what was checked for the approval; the address only flags", () => {
      const person = shop("banned");
      const old = nextPhone();
      q(`set session_replication_role=replica; insert into private.verification_phone_proofs(owner_id,challenge_id,phone,revoked_at)
        values('${person.id}',gen_random_uuid(),'${old}',now());`);
      ban(person);
      assert.equal(blocks(person), "address,identity,phone,phone");
      assert.equal(allocated("identity", person.print), "t");
      for (const phone of [person.phone, old]) assert.equal(banned(phone), "t");
      assert.equal(kit.count(`private.banned_identities where identity_hmac='${person.print}'`), 0);
      // The person, in every order: a new ID check and a new shop.
      const again = withoutId("blocks-again");
      assert.equal(json(assessSql(again, person.print)).blocked, true);
      fails(
        `insert into private.accepted_identity_facts(owner_id,submission_id,identity_hmac,reviewed_by)
          values('${again.id}',gen_random_uuid(),'${person.print}','${admin.id}');`,
        "42501"
      );
      const next = ready("banned-next");
      // A number the applicant does not prove is never recorded, so never blocked.
      fails(approvalSql(next, { phone: nextPhone() }), "PT409", NOT_CLEAR);
      const late = ready("banned-late");
      q(
        `set session_replication_role=replica; update private.verification_phone_proofs set phone='${old}' where owner_id='${late.id}';`
      );
      fails(approvalSql(late, { phone: old }), "PT409", NOT_CLEAR);
      // The same address: allowed, staff see the flag.
      const address = q(
        `select address_text from private.posting_route_permissions where id='${person.permission}';`
      );
      end(person);
      next.permission = q(approvalSql(next, { address_text: address }));
      fails(identitySql(next, person.print), "PT409", NOT_CLEAR);
      held(next);
      q(identitySql(next, fingerprintOf(next.id)));
      running(next);
    });
    await check("a company ban blocks its number; its domain only flags", () => {
      const office = company("2021/000003/07", "synthetic-three.example.invalid");
      running(office);
      ban(office);
      assert.equal(blocks(office), "email_domain,phone,registration_number");
      end(office);
      const same = answers(app(withoutId("blocks-c-same", "other@synthetic-four.example.invalid")));
      fails(approvalSql(same, companyInput(same, "2021/000003/07")), "PT409", NOT_CLEAR);
      // Another company on the same domain: staff see the flag, nobody is blocked.
      assert.equal(allocated("email_domain", "synthetic-three.example.invalid"), "f");
      running(company("2021/000004/07", "synthetic-three.example.invalid"));
      // Only the mailbox the owner signs in with.
      const wrong = answers(
        app(withoutId("blocks-c-wrong", "office@synthetic-six.example.invalid"))
      );
      fails(
        approvalSql(
          wrong,
          companyInput(wrong, "2021/000006/07", "office@synthetic-seven.example.invalid")
        ),
        "PT409",
        NOT_CLEAR
      );
      const free = company("2021/000005/07", "synthetic-five.example.invalid");
      running(free);
    });
    await check(
      "a suspension, an emergency stop and accounts without an approval block nothing",
      () => {
        const person = shop("suspended");
        ban(person, "suspension");
        ban(person, "suspension", true);
        assert.equal(blocks(person), "");
        const plain = withoutId("blocks-plain-ban");
        ban(plain);
        assert.equal(blocks(plain), "");
      }
    );
    await check("a banned or suspended account gets no approval and no confirmed person", () => {
      const lifter = reviewer("blocks-lifter", "admin");
      for (const kind of ["ban", "suspension"]) {
        const person = ready("already-stopped");
        const id = ban(person, kind);
        fails(approvalSql(person), "PT409", NOT_CLEAR);
        json(liftSql(id, lifter));
        person.permission = q(approvalSql(person));
        ban(person, kind);
        fails(identitySql(person, fingerprintOf(person.id)), "PT409", NOT_CLEAR);
      }
    });
    await check("a number another person proves now stays free", () => {
      const person = shop("reused");
      const holder = withoutId("blocks-holder");
      q(`set session_replication_role=replica; insert into private.verification_phone_proofs(owner_id,challenge_id,phone,revoked_at)
        values('${person.id}',gen_random_uuid(),'${holder.phone}',now());`);
      ban(person);
      assert.equal(banned(holder.phone), "f");
      assert.equal(banned(person.phone), "t");
    });
    await check("a ban and another person's phone check at the same moment agree", async () => {
      const { session } = psqlSessions(database);
      const person = shop("phone-race");
      const old = nextPhone();
      q(`set session_replication_role=replica; insert into private.verification_phone_proofs(owner_id,challenge_id,phone,revoked_at)
        values('${person.id}',gen_random_uuid(),'${old}',now());`);
      const holder = withoutId("blocks-race-holder");
      q(
        `set session_replication_role=replica; delete from private.verification_phone_proofs where owner_id='${holder.id}';`
      );
      const decision = restrict(person);
      const results = await Promise.all([
        session(`begin; insert into private.frontend_account_restrictions(decision_id,account_id,kind,reason,emergency,starts_at)
          values('${decision}','${person.id}','ban','Synthetic restriction',false,now()); select pg_sleep(1.5); commit;`),
        new Promise((done) => setTimeout(done, 500)).then(() =>
          session(verifyPhoneSql(holder, old))
        ),
      ]);
      assert.equal(results[0].status, 0, results[0].stderr);
      const proved = results[1].status === 0;
      if (!proved) assert.match(results[1].stderr, /phone_banned/);
      // Never both: a proof that stands and a block on the same number.
      assert.equal(banned(old), proved ? "f" : "t");
    });
    await check(
      "two bans of accounts with crossed ID histories do not stop each other",
      async () => {
        const { session } = psqlSessions(database);
        const pair = [shop("crossed"), shop("crossed")];
        for (const person of pair) end(person);
        const locks = (person, other) => world.pastIdentity(person, admin, other.print);
        locks(pair[0], pair[1]);
        locks(pair[1], pair[0]);
        const decisions = pair.map((person) => restrict(person));
        const results = await Promise.all(
          pair.map((person, n) =>
            session(`begin; insert into private.frontend_account_restrictions(decision_id,account_id,kind,reason,emergency,starts_at)
            values('${decisions[n]}','${person.id}','ban','Synthetic restriction',false,now()); select pg_sleep(1);
            select internal.record_identity_ban('${decisions[n]}','${pair[1 - n].print}','fraud'); commit;`)
          )
        );
        for (const result of results) assert.equal(result.status, 0, result.stderr);
      }
    );
    await check("a closed account gets no approval", () => {
      const person = ready("closed");
      q(`begin; set local session_replication_role=replica;
        insert into private.account_closures(user_id,closed_at,evidence_delete_after) values('${person.id}',now(),now()+interval '90 days'); commit;`);
      fails(approvalSql(person), "PT409", NOT_CLEAR);
    });
    await check("a ban after the approval ended still blocks", () => {
      const person = shop("ended-first");
      end(person);
      ban(person);
      assert.equal(blocks(person), "address,identity,phone");
    });
    await check("lifting a ban lifts its blocks, not those of another ban", () => {
      const person = shop("lifted");
      const first = ban(person);
      const second = ban(person);
      assert.equal(blocks(person), "address,address,identity,identity,phone,phone");
      const governor = reviewer("blocks-governor", "admin");
      // Who could not release a block cannot lift the ban of this account either.
      fails(liftSql(first, governor), "42501", NOT_ALLOWED);
      answer(governor, person);
      json(liftSql(first, governor));
      assert.equal(blocks(person), "address,identity,phone");
      assert.equal(allocated("identity", person.print), "t");
      json(liftSql(second, governor));
      assert.equal(blocks(person), "");
      assert.equal(banned(person.phone), "f");
      // Banned again: blocked again.
      ban(person);
      assert.equal(allocated("identity", person.print), "t");
    });
    await check("a block runs 5 years and then stops", () => {
      const person = shop("expired");
      ban(person);
      q(`update private.posting_route_blocks set blocked_at=now()-interval '5 years 1 minute',
        retain_until=now()-interval '5 years 1 minute'+interval '5 years' where owner_id='${person.id}';`);
      assert.equal(allocated("identity", person.print), "f");
      assert.equal(banned(person.phone), "f");
    });
    await check("two staff members release one block; the banned account stays blocked", () => {
      const person = shop("released");
      ban(person);
      const id = q(
        `select id from private.posting_route_blocks where owner_id='${person.id}' and kind='phone';`
      );
      const proposeSql = (who) =>
        inside(who, `select internal.propose_posting_route_block_release('${id}','${REASON}');`);
      const reviewSql = (who, at, approve) =>
        inside(
          who,
          `select internal.review_posting_route_block_release('${id}','${at}',${approve});`
        );
      fails(proposeSql(visitor), "42501", /capability not granted/);
      fails(proposeSql(admin2), "42501", NOT_ALLOWED); // no answer yet
      answer(admin2, person);
      let at = json(proposeSql(admin)).proposed_at;
      fails(proposeSql(admin2), "PT409");
      fails(reviewSql(admin, at, true), "42501", NOT_ALLOWED);
      fails(reviewSql(admin2, "2026-01-01", true), "PT409");
      const near = reviewer("blocks-near-admin", "admin");
      answer(near, person);
      q(`set session_replication_role=replica; insert into private.verification_phone_proofs(owner_id,challenge_id,phone,revoked_at)
        select '${near.id}',gen_random_uuid(),phone,now() from private.verification_phone_proofs where owner_id='${admin.id}' and revoked_at is null;`);
      fails(reviewSql(near, at, true), "42501", NOT_ALLOWED);
      assert.equal(json(reviewSql(admin2, at, false)).status, "rejected");
      assert.equal(banned(person.phone), "t");
      at = json(proposeSql(admin)).proposed_at;
      const follower = withoutId("blocks-follower");
      q(
        `set session_replication_role=replica; delete from private.verification_phone_proofs where owner_id='${follower.id}';`
      );
      fails(verifyPhoneSql(follower, person.phone), "PT409", /phone_banned/);
      const released = json(reviewSql(admin2, at, true));
      assert.deepEqual([released.status, released.still_blocked], ["released", false]);
      assert.equal(json(verifyPhoneSql(follower, person.phone)).verified, true);
      assert.equal(banned(person.phone), "f");
      assert.equal(banned(person.phone, person), "t");
      assert.equal(allocated("identity", person.print), "t", "only that block");
      fails(proposeSql(admin), "PT409");
      // A wrongly confirmed person: only once that approval has ended.
      const wrong = q(
        `select id from private.posting_route_blocks where owner_id='${person.id}' and kind='identity';`
      );
      const wrongSql = inside(
        admin,
        `select internal.propose_posting_route_block_release('${wrong}','${REASON}');`
      );
      fails(wrongSql, "PT409", /end the approval first/);
      end(person);
      const wrongAt = json(wrongSql).proposed_at;
      const corrected = json(
        inside(
          admin2,
          `select internal.review_posting_route_block_release('${wrong}','${wrongAt}',true);`
        )
      );
      assert.deepEqual([corrected.status, corrected.still_blocked], ["released", false]);
      // That release covers only what was confirmed before it, at its own moment.
      fails(
        `begin; set local session_replication_role=replica;
        update private.posting_route_identities set corrected_at=null where owner_id='${person.id}';
        set local session_replication_role=origin;
        update private.posting_route_identities set corrected_at=clock_timestamp() where owner_id='${person.id}'; commit;`,
        "23514",
        /cannot be changed/
      );
      // Nor does the release of a block whose ban was lifted, at its exact moment.
      fails(
        `begin; set local session_replication_role=replica;
        update private.posting_route_identities set corrected_at=null where owner_id='${person.id}';
        update private.posting_route_blocks set lifted_at=clock_timestamp() where id='${wrong}';
        set local session_replication_role=origin;
        update private.posting_route_identities i set corrected_at=b.released_at from private.posting_route_blocks b
          where i.owner_id='${person.id}' and b.id='${wrong}'; commit;`,
        "23514",
        /cannot be changed/
      );
      // The right holder is free, also after another ban of the first account.
      const holder = ready("right-person");
      holder.permission = q(approvalSql(holder));
      q(identitySql(holder, person.print));
      running(holder);
      assert.equal(q(`select internal.same_identity('${holder.id}','${person.id}');`), "f");
      ban(person);
      assert.equal(allocated("identity", person.print), "f");
      running(holder);
      const flag = q(
        `select id from private.posting_route_blocks where owner_id='${person.id}' and kind='address' limit 1;`
      );
      fails(
        inside(
          admin,
          `select internal.propose_posting_route_block_release('${flag}','${REASON}');`
        ),
        "PT409"
      );
    });
    await check(
      "a number released under one ban is free once the other ban is lifted",
      async () => {
        const person = shop("two-bans");
        for (const who of [admin, admin2]) answer(who, person);
        ban(person);
        const second = ban(person);
        const id = q(
          `select b.id from private.posting_route_blocks b where b.owner_id='${person.id}' and b.kind='phone' and b.restriction_id<>'${second}';`
        );
        const at = json(
          inside(admin, `select internal.propose_posting_route_block_release('${id}','${REASON}');`)
        ).proposed_at;
        const released = json(
          inside(
            admin2,
            `select internal.review_posting_route_block_release('${id}','${at}',true);`
          )
        );
        assert.equal(released.still_blocked, true);
        const next = withoutId("blocks-two-bans-next");
        q(
          `set session_replication_role=replica; delete from private.verification_phone_proofs where owner_id='${next.id}';`
        );
        fails(verifyPhoneSql(next, person.phone), "PT409", /phone_banned/);
        const other = reviewer("blocks-two-bans-lifter", "admin");
        answer(other, person);
        json(liftSql(second, other));
        assert.equal(json(verifyPhoneSql(next, person.phone)).verified, true);
        // The other ban also covers the number through an ID ban.
        const mixed = shop("mixed-bans");
        for (const who of [admin, admin2, other]) answer(who, mixed);
        ban(mixed);
        const withId = ban(mixed);
        const print = fingerprintOf("blocks-mixed");
        q(`set session_replication_role=replica;
        with d as (select decision_id as id,starts_at as at from private.frontend_account_restrictions where id='${withId}'),
          b as (insert into private.identity_ban_bindings(decision_id,fact_id,identity_hmac,category,approved_at,retain_until)
            select id,gen_random_uuid(),'${print}','fraud',at,at+interval '5 years' from d)
        insert into private.banned_identities(identity_hmac,decision_id,category,banned_at,retain_until)
          select '${print}',id,'fraud',at,at+interval '5 years' from d;
        insert into private.banned_phone_numbers(identity_hmac,phone) values('${print}','${mixed.phone}');`);
        const mixedId = q(
          `select b.id from private.posting_route_blocks b where b.owner_id='${mixed.id}' and b.kind='phone' and b.restriction_id<>'${withId}';`
        );
        const mixedAt = json(
          inside(
            admin,
            `select internal.propose_posting_route_block_release('${mixedId}','${REASON}');`
          )
        ).proposed_at;
        json(
          inside(
            admin2,
            `select internal.review_posting_route_block_release('${mixedId}','${mixedAt}',true);`
          )
        );
        // Who lifts it loses the independence while the lift waits for the number.
        const { session } = psqlSessions(database);
        const whileLocked = async (then) => {
          const lock = `select pg_advisory_xact_lock(hashtextextended('phone-release:${mixed.phone}',2702));`;
          return Promise.all([
            session(`begin; ${lock} select pg_sleep(1.5); ${then} commit;`),
            new Promise((done) => setTimeout(done, 500)).then(() =>
              session(liftSql(withId, other))
            ),
          ]);
        };
        let [held, lift] = await whileLocked(
          `insert into private.posting_route_staff_answers(staff_id,owner_id,independent) values('${other.id}','${mixed.id}',false);`
        );
        assert.equal(held.status, 0, held.stderr);
        assert.match(lift.stderr, /posting_route_staff_not_allowed/);
        answer(other, mixed);
        // The release of the same number under the ID ban at the same moment.
        [held, lift] = await whileLocked(
          `select 1 from private.banned_phone_numbers where phone='${mixed.phone}' for update;`
        );
        assert.equal(held.status, 0, held.stderr);
        assert.equal(lift.status, 0, lift.stderr);
        assert.equal(
          q(
            `select lifted_at is not null from private.frontend_account_restrictions where id='${withId}';`
          ),
          "t"
        );
        const last = withoutId("blocks-mixed-next");
        q(
          `set session_replication_role=replica; delete from private.verification_phone_proofs where owner_id='${last.id}';`
        );
        assert.equal(json(verifyPhoneSql(last, mixed.phone)).verified, true);
      }
    );
    await check("a partner code or a new name at the same moment as the approval", async () => {
      const { session } = psqlSessions(database);
      const later = (sql) => new Promise((done) => setTimeout(done, 500)).then(() => session(sql));
      const staffPartner = reviewer("blocks-race-partner", "moderator");
      const code = partnerOf(staffPartner);
      const first = answers(app(withoutId("blocks-race-code")), [staffPartner, admin]);
      q(`update auth.sessions set aal='aal2' where user_id='${first.id}';`);
      const both = [
        approvalSql(first, { gathered_by: staffPartner.id }),
        staff(first, `select api.enter_partner_code('${code}');`),
      ];
      let [one, two] = await Promise.all([
        session(`begin; ${both[0]} select pg_sleep(1.5); commit;`),
        later(both[1]),
      ]);
      assert.equal(one.status, 0, one.stderr);
      assert.match(two.stderr, /partner_code_own/);
      const second = answers(app(withoutId("blocks-race-code-two")), [staffPartner, admin]);
      q(`update auth.sessions set aal='aal2' where user_id='${second.id}';`);
      [one, two] = await Promise.all([
        session(
          `begin; ${staff(second, `select api.enter_partner_code('${code}');`)} select pg_sleep(1.5); commit;`
        ),
        later(approvalSql(second, { gathered_by: staffPartner.id })),
      ]);
      assert.equal(one.status, 0, one.stderr);
      assert.match(two.stderr, /staff_referred_customer|posting_route_staff_not_allowed/);
      const named = ready("race-name");
      q(
        `update private.profiles set display_name='Synthetic Name' where account_id='${named.id}';`
      );
      [one, two] = await Promise.all([
        session(`begin; ${approvalSql(named)} select pg_sleep(1.5); commit;`),
        later(
          `update private.profiles set display_name='Another Name' where account_id='${named.id}';`
        ),
      ]);
      assert.equal(one.status, 0, one.stderr);
      assert.match(two.stderr, /legal_name_locked/);
    });
    await check("an ID ban recorded later stops a running approval of that person", () => {
      const person = shop("id-ban");
      running(person);
      const decision = restrict(withoutId("blocks-other-account"));
      q(`insert into private.banned_identities(identity_hmac,decision_id,category,banned_at,retain_until)
        values('${person.print}','${decision}','fraud',now(),now()+interval '5 years');`);
      held(person);
      q(`delete from private.banned_identities where identity_hmac='${person.print}';`);
      running(person);
    });

    // ---------------------------------------------------- refused ID checks
    const kycCase = (person) =>
      q(
        `set session_replication_role=replica; insert into private.evidence_cases(subject_id,kind) values('${person.id}','kyc') returning id;`
      );
    const checkId = (person, caseId) =>
      q(`insert into private.identity_checks(owner_id,case_id,status,expires_at,created_at,start_first_name,start_last_name,provider_only,consent_version,consented_at)
        values('${person.id}','${caseId}','started',now()+interval '24 hours',now(),'Synthetic','Person',true,
          internal.identity_check_consent_version(),now()) returning id;`);
    const decline = (id) =>
      q(`update private.identity_checks set status='declined',declined_at=now(),finished_at=now(),
        start_first_name=null,start_last_name=null,reasons=array['provider_declined'] where id='${id}';`);
    const clearSql = (who, person) =>
      inside(who, `select internal.clear_posting_route_id_holds('${person.id}','${REASON}');`);
    await check("a refused ID check stops a running approval until staff clear it", () => {
      const person = shop("refused");
      const id = checkId(person, kycCase(person));
      running(person);
      decline(id);
      held(person);
      // Also once the check itself is deleted.
      q(`delete from private.identity_checks where id='${id}';`);
      held(person);
      fails(clearSql(visitor, person), "42501");
      assert.equal(json(clearSql(admin, person)).cleared, 1);
      running(person);
    });
    await check("a refused ID check first: no approval until staff clear it", () => {
      const person = ready("refused-first");
      decline(checkId(person, kycCase(person)));
      assert.equal(kit.count(`private.posting_route_id_holds where owner_id='${person.id}'`), 0);
      fails(approvalSql(person), "PT409", NOT_CLEAR);
      assert.equal(json(clearSql(admin, person)).cleared, 1);
      person.permission = q(approvalSql(person));
      q(identitySql(person, fingerprintOf(person.id)));
      running(person);
    });
    await check(
      "an ID check that staff returned holds it too; a banned ID cannot be cleared",
      () => {
        const person = shop("returned");
        const caseId = kycCase(person);
        q(`insert into private.verification_return_requests(case_id,case_version,reason,reviewer_id)
        values('${caseId}',1,'Synthetic return','${admin2.id}');`);
        held(person);
        const other = shop("returned-ban");
        ban(other);
        q(`set session_replication_role=replica;
        insert into private.verification_identity_submissions(case_id,owner_id,case_version,id_artifact_id,selfie_artifact_id,
          identity_hmac,identity_key_id,number_ciphertext,number_iv,number_tag,encryption_key_id,receipt_id,recipe,risk_score)
        values('${caseId}','${person.id}',1,gen_random_uuid(),gen_random_uuid(),'${other.print}','identity-match-v1',
          repeat('a',26),repeat('b',24),repeat('c',32),'identity-number-v1',gen_random_uuid(),'manual-id-selfie-v1',10);`);
        fails(clearSql(admin, person), "PT409", NOT_CLEAR);
        held(person);
      }
    );

    // ------------------------------------------------------ name and partner
    const asOwner = (person, sql) => staff(person, sql); // the owner's session with the authenticator step
    await check("the name stays as it was while an approval is open", () => {
      const person = ready("name");
      q(
        `update private.profiles set display_name='Synthetic Name' where account_id='${person.id}';`
      );
      person.permission = q(approvalSql(person));
      q(`update auth.sessions set aal='aal2' where user_id='${person.id}';`);
      const strip = (sql) => sql.slice(sql.indexOf("select api."));
      const mine = (sql) => asOwner(person, strip(sql));
      fails(mine(nameSql(person, "Another Name")), "PT409", /legal_name_locked/);
      // A legal name not given yet may be added once, for an ID check.
      json(mine(legalSql(person, "Synthetic", "Person")));
      fails(mine(legalSql(person, "Another", "Person")), "PT409", /legal_name_locked/);
      const revision = q(`select revision from private.profiles where account_id='${person.id}';`);
      const name = q(`select display_name from private.profiles where account_id='${person.id}';`);
      json(
        asOwner(
          person,
          `select api.save_my_profile(${revision},${sqlLiteral(name)},'A synthetic text about the shop.');`
        )
      );
      end(person);
      json(mine(nameSql(person, "Another Name")));
    });
    await check("partner rules for an account with an approval", () => {
      const partner = world.reviewedId("blocks-partner-member", admin);
      const code = partnerOf(partner);
      const person = shop("partner");
      q(`update auth.sessions set aal='aal2' where user_id='${person.id}';`);
      q(`set session_replication_role=replica; insert into private.verification_phone_proofs(owner_id,challenge_id,phone,revoked_at)
        select '${person.id}',gen_random_uuid(),phone,now() from private.verification_phone_proofs where owner_id='${partner.id}';`);
      fails(
        asOwner(person, `select api.enter_partner_code('${code}');`),
        "PT409",
        /partner_code_own/
      );
      // Nor the code of a staff member who worked on the approval.
      const staffPartner = reviewer("blocks-staff-partner", "moderator");
      const shopOwner = answers(app(withoutId("blocks-staff-partner-shop")), [staffPartner, admin]);
      q(approvalSql(shopOwner, { gathered_by: staffPartner.id }));
      q(`update auth.sessions set aal='aal2' where user_id='${shopOwner.id}';`);
      const staffCode = partnerOf(staffPartner);
      fails(
        asOwner(shopOwner, `select api.enter_partner_code('${staffCode}');`),
        "PT409",
        /partner_code_own/
      );
      // Commission: none without an accepted ID review; as before with one.
      const joins = (buyer, who) =>
        q(`insert into private.account_acquisitions(account_id,source,partner_id)
          select '${buyer.id}','partner',id from private.partners where account_id='${who.id}';`);
      const commissions = (payment) =>
        kit.count(`private.partner_commissions where payment_id='${payment}'`);
      const ordinary = world.reviewedId("blocks-buyer", admin);
      joins(ordinary, partner);
      assert.equal(commissions(ozowPurchase(kit, ordinary, P30, 1)), 1);
      const other = shop("commission");
      q(`update auth.sessions set aal='aal2' where user_id='${other.id}';`);
      joins(other, partner);
      const bought = ozowPurchase({ ...kit, member: staff }, other, P30, 1);
      assert.equal(commissions(bought), 0);
      end(other);
      assert.equal(q(`select internal.payment_delivery_commission('${bought}');`), "0");
    });

    await check("the rollback refuses while records exist and works without them", () => {
      fails(kit.rollbackSql, "55000", /records exist/);
      q(`set session_replication_role=replica;
        ${TABLES.map((table) => `delete from private.${table};`).join(" ")}
        delete from private.posting_route_permissions;
        update private.posting_route_settings set mode='off';`);
      q(kit.rollbackSql);
      for (const table of TABLES)
        assert.equal(q(`select to_regclass('private.${table}') is null;`), "t");
      q(kit.step.sql);
    });
  }
);
