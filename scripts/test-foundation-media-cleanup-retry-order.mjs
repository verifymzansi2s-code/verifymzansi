#!/usr/bin/env node
// Behaviour checks for 20261231170000_media_cleanup_retry_order.sql: a removed
// file that keeps failing goes behind the others in the media clean-up, but is
// never dropped.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Before the update files that were tried before are taken first again. It
// checks the read-only preflight, a drifted body and a premature rollback,
// applies the update and proves apply -> rollback -> apply, then checks the new
// order, the lease, the token and the grants.
//
//   node --import tsx scripts/test-foundation-media-cleanup-retry-order.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261231170000_media_cleanup_retry_order.sql";
const CLAIM = "internal.claim_media_cleanup(integer)";
const REVIEWED = "dd45ba4c07c79461448f6663a5a16b1b";
const UPDATED = "726bd3440a33ac834466fce64b38fea1";
const LABEL = "media cleanup retry order";
const COUNTS = "removals waiting: \\d+; tried more than once: \\d+$";
const NOT_APPLIED = new RegExp(`^${LABEL}: update not applied; ${COUNTS}`);
const APPLIED = new RegExp(`^${LABEL}: already applied; ${COUNTS}`);

const SETUP = { update: UPDATE, label: "mcr", title: "Media cleanup retry order" };
await runTwoAdminUpdateCheck(SETUP, async (run) => {
  const { database, check, kit, world, admin } = run;
  const { q, json, service } = kit;
  const seller = world.verified("mcr-seller", admin);

  /**
   * A removed file uploaded `age` ago. `tries` and `free` (how long ago its last
   * lease ended) describe one the clean-up took before and could not finish.
   */
  const removed = (age, { tries = 0, free } = {}) =>
    q(`insert into private.media_objects(owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,
        width,height,state,created_at,cleanup_attempt,cleanup_lease_until)
      select '${seller.id}','image','media/'||gen_random_uuid(),2048,2048,repeat('a',64),'image/jpeg',800,600,
        'cleanup_required',now()-interval '${age}',${tries},${free ? `now()-interval '${free}'` : "null"}
      returning id;`)
      .split("\n")[0]
      .trim();
  const claim = (limit) => json(service(`select api.claim_media_cleanup(${limit});`));
  const claimed = (limit) => claim(limit).map((item) => item.object_id);
  const clear = () => {
    for (const item of claim(500))
      service(`select api.mark_media_deleted('${item.object_id}','${item.claim_token}');`);
    q(
      "delete from private.media_objects where state='deleted' or (state='cleanup_required' and cleanup_lease_until>now());"
    );
  };

  await check("before the update: files that keep failing are taken first again", () => {
    assert.equal(functionBodyMd5(kit, CLAIM), REVIEWED);
    clear();
    const stuck = [1, 2].map(() => removed("30 days", { tries: 5, free: "55 minutes" }));
    removed("2 days");
    assert.deepEqual(claimed(2).sort(), stuck.sort());
    clear();
  });
  await checkPreflightBeforeApply(kit, database, check, {
    label: LABEL,
    signatures: [CLAIM],
    notApplied: NOT_APPLIED,
    rows: 2,
  });
  await applyAndProveRollback(kit, database, check, {
    label: LABEL,
    applied: APPLIED,
    notApplied: NOT_APPLIED,
  });

  await check("the claim has the update's body and keeps its grants", () => {
    assert.equal(functionBodyMd5(kit, CLAIM), UPDATED);
    for (const role of ["anon", "authenticated"])
      assert.equal(q(`select has_function_privilege('${role}','${CLAIM}','execute');`), "f", role);
    assert.equal(q(`select has_function_privilege('service_role','${CLAIM}','execute');`), "t");
  });

  await check("files never tried go first, the oldest upload first", () => {
    clear();
    const stuck = removed("30 days", { tries: 1, free: "55 minutes" });
    const newer = removed("1 hour");
    const older = removed("2 days");
    assert.deepEqual(claimed(1), [older]);
    assert.deepEqual(claimed(1), [newer]);
    assert.deepEqual(claimed(1), [stuck]);
    clear();
  });

  await check("one stuck file among many never takes the place of a healthy one", () => {
    clear();
    const stuck = removed("30 days", { tries: 9, free: "55 minutes" });
    const healthy = Array.from({ length: 5 }, (_, i) => removed(`${i + 1} hours`));
    assert.deepEqual(claimed(5).sort(), healthy.sort());
    assert.deepEqual(claimed(5), [stuck]);
    clear();
  });

  await check("fewer tries go before more, and a long wait outweighs them", () => {
    clear();
    const many = removed("30 days", { tries: 6, free: "1 hour" });
    const few = removed("20 days", { tries: 2, free: "1 hour" });
    const waited = removed("40 days", { tries: 500, free: "3 days" });
    assert.deepEqual(claimed(1), [waited]);
    assert.deepEqual(claimed(1), [few]);
    assert.deepEqual(claimed(1), [many]);
    clear();
  });

  await check("a steady stream of new files cannot keep a tried one waiting for ever", () => {
    clear();
    const stuck = removed("30 days", { tries: 24, free: "25 hours" });
    removed("30 minutes");
    assert.deepEqual(claimed(1), [stuck]);
    clear();
  });

  await check("a running lease still keeps a file from being taken twice; tries count up", () => {
    clear();
    const id = removed("2 days");
    const [first] = claim(5);
    assert.deepEqual(Object.keys(first).sort(), [
      "claim_token",
      "lease_until",
      "object_id",
      "object_key",
    ]);
    assert.deepEqual(claimed(5), []);
    q(
      `update private.media_objects set cleanup_lease_until=now()-interval '1 second' where id='${id}';`
    );
    const [second] = claim(5);
    assert.equal(second.object_id, id);
    assert.notEqual(second.claim_token, first.claim_token);
    assert.equal(q(`select cleanup_attempt from private.media_objects where id='${id}';`), "2");
    assert.equal(
      q(service(`select api.mark_media_deleted('${id}','${second.claim_token}');`)),
      "t"
    );
    assert.deepEqual(claimed(5), []);
  });
});
