#!/usr/bin/env node
// Behaviour checks for 20261229030000_privacy_export_and_lookup_retention.sql:
// the access export holds the member's ID checks, ID submissions, business
// checks with their messages and verified companies, only their own, and never
// staff ids, staff phone numbers, file keys, the ID number or its fingerprint,
// the partner's session or an automatic check's internal reasons; staff
// account searches go after 2 years; the rollback restores the previous bodies.
//
// Replays database/foundation into the throwaway, network-less Postgres 17
// container of the SQL lint gate. Any later updates are applied at the end.
//
//   node --import tsx scripts/test-foundation-privacy-export-complete.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  applyStepsBefore,
  applyWithRollbackCheck,
  assertDriftRefused,
  assertReadOnlyPreflight,
  executeGrants,
  installStaffPaymentWorld,
  openUpdateCheck,
} from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";

const UPDATE = "20261229030000_privacy_export_and_lookup_retention.sql";
const read = (folder, suffix) =>
  readFileSync(`database/foundation/${folder}/${UPDATE.replace(/\.sql$/, suffix)}`, "utf8");
const PREFLIGHT = read("preflight", ".check.sql");
const ROLLBACK = read("rollback", ".down.sql");
const EXPORT = "internal.frontend_privacy_export_data(uuid)";
const RETENTION = "internal.retention_staff_records(integer)";
const SIGNATURES = [EXPORT, RETENTION];
const NEW_DATASETS = [
  "identity_checks",
  "identity_submissions",
  "business_checks",
  "business_check_messages",
  "verified_companies",
];

const ctx = await openUpdateCheck(PREFLIGHT);
const { started, database, check, current, passed: checks, q, json, fails, member } = ctx;
const { service, fingerprint, preflightRows: preflight } = ctx;
try {
  const { steps, index, step } = applyStepsBefore(database, UPDATE);
  const { user, staffUser } = installStaffPaymentWorld(q, json);
  const admin = staffUser("admin", "admin");
  /** Runs `sql` as the database owner with triggers off (side effects are not under test). */
  const asOwner = (sql) =>
    q(`set session_replication_role=replica;\n${sql}\nset session_replication_role=origin;`);
  const exported = (who) => json(`select internal.frontend_privacy_export_data('${who.id}');`);
  const lookup = (interval) => {
    const id = randomUUID();
    q(`insert into private.staff_account_lookups(id,staff_id,looked_up_at)
      values('${id}','${admin.id}',now()-interval '${interval}');`);
    return id;
  };
  const kept = (id) =>
    q(`select count(*) from private.staff_account_lookups where id='${id}';`) === "1";
  const sweep = () => json(service("select api.run_retention(500);"));

  await check("preflight before the update: read only, summary only", () => {
    assert.deepEqual(preflight(), [
      [
        "summary",
        "privacy export and lookup retention: update not applied; searches older than 2 years: 0",
      ],
    ]);
    assertReadOnlyPreflight(database, PREFLIGHT);
  });
  await check("before the update: old searches stay and the export leaves the checks out", () => {
    const old = lookup("3 years");
    sweep();
    assert.ok(kept(old));
    assert.match(preflight()[0][1], /older than 2 years: 1$/);
    asOwner(`delete from private.staff_account_lookups where id='${old}';`);
    const datasets = exported(user("before"));
    for (const name of NEW_DATASETS) assert.ok(!(name in datasets), name);
  });
  await check("drift and a premature rollback are refused", () =>
    assertDriftRefused(ctx, {
      rollback: ROLLBACK,
      updateSql: step.sql,
      signatures: SIGNATURES,
      drift: /privacy export and lookup retention precondition/,
    })
  );

  const before = Object.keys(exported(user("names")));
  const definitions = () =>
    SIGNATURES.map((s) => q(`select pg_get_functiondef('${s}'::regprocedure);`));
  const previous = definitions();
  const grants = executeGrants(json, SIGNATURES);
  applyWithRollbackCheck(database, {
    step,
    rollback: ROLLBACK,
    label: "privacy export and lookup retention",
    fingerprint,
    preflightRows: preflight,
    appliedSummary: /: already applied; searches older than 2 years: 0$/,
  });
  await check("the rollback restores both bodies exactly; grants unchanged", () => {
    applySteps(database, [{ label: "rollback", sql: ROLLBACK }]);
    assert.deepEqual(definitions(), previous);
    applySteps(database, [step]);
    assert.deepEqual(executeGrants(json, SIGNATURES), grants);
  });

  const rules = async (label) => {
    await check(`${label}: staff account searches go after 2 years`, () => {
      const old = lookup("2 years 1 day");
      const recent = lookup("1 year 11 months");
      assert.equal(sweep().staff_records.account_lookups, 1);
      assert.deepEqual([kept(old), kept(recent)], [false, true]);
      // Outside the sweep the log stays append only.
      fails(
        `delete from private.staff_account_lookups where id='${recent}';`,
        "23514",
        /append-only/
      );
    });

    /** One of everything for `who`; `tag` marks the member's own words. */
    const seed = (who, tag) => {
      const ids = Object.fromEntries(
        ["kyc", "seen", "cipc", "submission", "check", "business"].map((k) => [k, randomUUID()])
      );
      const secret = {
        session: randomUUID(),
        // Different every time: the same members are seeded again after later updates.
        hmac: `${tag}-${randomBytes(12).toString("hex")}`.padEnd(42, "x") + "A",
        cipher: randomBytes(13).toString("hex"),
        reason: "high_risk",
        staffPhone: "+27820000999",
        callback: `${tag}-callback-notes`,
      };
      asOwner(`
        insert into private.evidence_cases(id,subject_id,kind,status) values('${ids.kyc}','${who.id}','kyc','decided'),
          ('${ids.seen}','${who.id}','business','decided'),('${ids.cipc}','${who.id}','business','decided');
        insert into private.verification_identity_submissions(id,case_id,owner_id,case_version,id_artifact_id,selfie_artifact_id,identity_hmac,identity_key_id,
            number_ciphertext,number_iv,number_tag,encryption_key_id,receipt_id,recipe,risk_score,consent_version,consented_at)
          values('${ids.submission}','${ids.kyc}','${who.id}',1,gen_random_uuid(),gen_random_uuid(),
            '${secret.hmac}','identity-match-v1','${secret.cipher}','${"ab".repeat(12)}','${"cd".repeat(16)}','identity-number-v1',
            gen_random_uuid(),'manual-id-selfie-v1',0,'staff-consent-v1',now());
        insert into private.identity_submission_names values('${ids.submission}','${who.id}','Thando','${tag}');
        insert into private.accepted_identity_facts(owner_id,submission_id,identity_hmac,reviewed_by)
          values('${who.id}','${ids.submission}','${secret.hmac}','${admin.id}');
        insert into private.identity_checks(id,owner_id,case_id,status,session_id,session_url,reasons,created_at,expires_at,finished_at,
            consent_version,consented_at)
          select '${ids.check}','${who.id}','${ids.kyc}','not_finished','${secret.session}','https://verify.didit.me/fixture',array['${secret.reason}'],
            t,t+interval '24 hours',t,'automatic-v1',t from (select now() t) x;
        insert into private.frontend_business_checks(id,business_id,owner_id,kind,status,seen_method,visit_address,available_slots,
            screenshots_consent_at,assigned_to,reviewed_by,review_note,caller_phone,decided_at,expires_at)
          values('${ids.seen}','${ids.business}','${who.id}','seen','approved','visit','${tag} Main Road',array['Monday morning'],
            now(),'${admin.id}','${admin.id}','Checked in person.','${secret.staffPhone}',now(),now()+interval '365 days'),
          ('${ids.cipc}','${ids.business}','${who.id}','cipc','approved',null,null,null,null,null,'${admin.id}','Record matches.',
            null,now(),now()+interval '365 days');
        insert into private.frontend_cipc_reviews(check_id,registration_number,route,submitted_at,registered_name,
            representative_email,callback_record)
          values('${ids.cipc}','2020/123456/07','representative',now(),'${tag} (Pty) Ltd','${tag}@example.invalid',
            jsonb_build_object('notes','${secret.callback}'));
        insert into private.frontend_business_check_messages(check_id,author_id,author_role,body)
          values('${ids.seen}','${admin.id}','staff','Please send a photo, ${tag}.'),
            ('${ids.seen}','${who.id}','owner','Here it is, ${tag}.');
        insert into private.account_companies(owner_id,registration_number,check_id,business_id,registered_name,accepted_role,
            decided_at,expires_at)
          values('${who.id}','2020/123456/07','${ids.cipc}','${ids.business}','${tag} (Pty) Ltd','director',now(),
            now()+interval '365 days');`);
      return { ids, secret };
    };
    await check(`${label}: the export holds the member's own checks and nothing internal`, () => {
      const [one, two] = [user("export-one"), user("export-two")];
      const mine = seed(one, "Alpha");
      const theirs = seed(two, "Bravo");
      const datasets = exported(one);
      for (const name of [...before, ...NEW_DATASETS]) assert.ok(name in datasets, name);
      for (const [name, rows] of [
        ["identity_checks", 1],
        ["identity_submissions", 1],
        ["business_checks", 2],
        ["business_check_messages", 2],
        ["verified_companies", 1],
      ])
        assert.equal(datasets[name].length, rows, name);
      const [submission] = datasets.identity_submissions;
      assert.deepEqual(
        [submission.legal_last_name, submission.consent_version, submission.id_number_kept],
        ["Alpha", "staff-consent-v1", true]
      );
      assert.ok(submission.accepted_at);
      assert.deepEqual(
        [datasets.identity_checks[0].status, datasets.identity_checks[0].consent_version],
        ["not_finished", "automatic-v1"]
      );
      const seen = datasets.business_checks.find((row) => row.kind === "seen");
      const cipc = datasets.business_checks.find((row) => row.kind === "cipc");
      assert.equal(seen.visit_address, "Alpha Main Road");
      assert.equal(cipc.representative_email, "Alpha@example.invalid");
      assert.deepEqual(datasets.business_check_messages.map((row) => row.author_role).sort(), [
        "owner",
        "staff",
      ]);
      const text = JSON.stringify(datasets);
      for (const value of [
        admin.id,
        ...Object.values(mine.secret),
        "verify.didit.me",
        two.id,
        "Bravo",
        ...Object.values(theirs.ids),
      ])
        assert.ok(!text.includes(value), `the export holds ${value}`);
    });
    await check(`${label}: a member with no checks gets five empty lists`, () => {
      const datasets = exported(user("empty"));
      for (const name of NEW_DATASETS) assert.deepEqual(datasets[name], [], name);
    });
    await check(`${label}: members cannot read the export data themselves`, () => {
      const who = user("direct");
      fails(member(who, `select internal.frontend_privacy_export_data('${who.id}');`), "42501");
    });
  };
  await rules("after the update");

  const later = steps.slice(index + 1);
  if (later.length) {
    applySteps(database, later);
    await rules("after later updates");
  }
} catch (error) {
  console.error(`FAIL ${current()}`);
  throw error;
} finally {
  database.stop();
}
console.log(
  `Privacy export complete checks passed: ${checks.length} in ${Math.round((Date.now() - started) / 1000)} s.`
);
