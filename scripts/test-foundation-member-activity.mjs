// Uses disposable Postgres only, with two synthetic members and an event.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  applyStepsBefore,
  applyWithRollbackCheck,
  assertReadOnlyPreflight,
  openUpdateCheck,
} from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import { eventFixture } from "./lib/foundation-event-fixture.mjs";
const file = "20261230183001_member_likes_and_enquiry_totals";
const preflight = readFileSync("database/foundation/preflight/" + file + ".check.sql", "utf8");
const rollback = readFileSync("database/foundation/rollback/" + file + ".down.sql", "utf8");
const { database, syntheticMember, member, q, json, fails, fingerprint, preflightRows } =
  await openUpdateCheck(preflight);
try {
  const { steps, index, step } = applyStepsBefore(database, file + ".sql");
  const viewer = syntheticMember("viewer"),
    owner = syntheticMember("owner");
  assertReadOnlyPreflight(database, preflight);
  applyWithRollbackCheck(database, {
    step,
    rollback,
    label: file,
    fingerprint,
    preflightRows,
    appliedSummary: /already applied/,
  });
  const event = eventFixture(q);
  const live = event(owner),
    draft = event(owner, false);
  const likes = "select api.list_my_liked_posts();",
    totals = "select api.get_my_enquiry_totals();";
  for (const command of [likes, totals]) {
    fails("set role anon;" + command, "42501");
    fails(member({ ...viewer, session: owner.session }, command), "42501");
  }
  q(`insert into private.post_likes(post_id,account_id) values ('${live}','${viewer.id}'),('${draft}','${viewer.id}');
 insert into private.enquiries(request_id,post_id,owner_id,buyer_email,email_confirmed,message,status,created_at,retain_until)
 select gen_random_uuid(),'${live}','${owner.id}','visitor@example.org',true,'When can we arrive?',state,stamp,stamp+interval '12 months'
 from (values ('new',now()),('read',now()-interval '5 days'),('new',now()-interval '31 days')) as f(state,stamp);`);
  assert.deepEqual(json(member(viewer, likes)), [
    { id: live, title: "Fixture event " + live.slice(0, 8), area: "tourism_events" },
  ]);
  assert.deepEqual(json(member(owner, likes)), []);
  assert.deepEqual(json(member(viewer, totals)), { received: 0, unread: 0 });
  assert.deepEqual(json(member(owner, totals)), { received: 2, unread: 1 });
  q(`delete from private.post_likes where account_id='${viewer.id}' and post_id='${live}';`);
  assert.deepEqual(json(member(viewer, likes)), []);
  // LIM-F-list_my_liked_posts-1. Give each like a distinct time.
  const ordered = json(`with added as (
    insert into private.post_likes(post_id,account_id,created_at)
    select vmtest.event('${owner.id}',true),'${viewer.id}',now()-n*interval '1 second'
    from generate_series(1,101) n returning post_id,created_at)
    select jsonb_agg(post_id order by created_at desc) from added;`);
  assert.equal(ordered.length, 101);
  assert.deepEqual(
    json(member(viewer, likes)).map((row) => row.id),
    ordered.slice(0, 100)
  );
  applySteps(database, steps.slice(index + 1));
  console.log("PASS member activity, isolation, draft visibility, date window and rollback");
} finally {
  database.stop();
}
