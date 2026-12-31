#!/usr/bin/env node
// Behaviour checks for 20261231170000_media_cleanup_retry_order.sql: a removed
// file that keeps failing goes behind the others in the media clean-up, but is
// never dropped, and a video removed while it is copied stays queued until the
// copy's claim is over.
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
const MARK = "internal.mark_media_deleted(uuid,uuid)";
const GUARD = "internal.media_object_transition_guard()";
const REVIEWED = {
  [CLAIM]: "dd45ba4c07c79461448f6663a5a16b1b",
  [MARK]: "c34a29cb6652b4242891a07056ed574c",
  [GUARD]: "b8d3afafd620d3f303ef7054bf70176b",
};
const UPDATED = {
  [CLAIM]: "af3d55b6b5aa55af12cdb9a616232567",
  [MARK]: "096b9fbfcd4a8d16400ba8a448309228",
  [GUARD]: "a79ba8a6930e64c1add224a0c85287e1",
};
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
   * A file removed `age` ago (uploaded `uploaded` ago). `tries` and `free` (how long ago its last
   * lease ended) describe one the clean-up took before and could not finish.
   */
  const removed = (age, { tries = 0, free, uploaded = age, kind = "image" } = {}) =>
    q(`insert into private.media_objects(owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,
        width,height,state,created_at,state_changed_at,cleanup_attempt,cleanup_lease_until)
      select '${seller.id}','${kind}','media/'||gen_random_uuid(),2048,2048,repeat('a',64),'image/jpeg',800,600,
        'cleanup_required',now()-interval '${uploaded}',now()-interval '${age}',${tries},${free ? `now()-interval '${free}'` : "null"}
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
    for (const [signature, md5] of Object.entries(REVIEWED))
      assert.equal(functionBodyMd5(kit, signature), md5, signature);
    clear();
    const stuck = [1, 2].map(() => removed("30 days", { tries: 5, free: "55 minutes" }));
    removed("2 days");
    assert.deepEqual(claimed(2).sort(), stuck.sort());
    clear();
  });
  await checkPreflightBeforeApply(kit, database, check, {
    label: LABEL,
    signatures: [CLAIM, MARK, GUARD],
    notApplied: NOT_APPLIED,
    rows: 2,
  });
  await applyAndProveRollback(kit, database, check, {
    label: LABEL,
    applied: APPLIED,
    notApplied: NOT_APPLIED,
  });

  await check("the functions have the update's bodies and keep their grants", () => {
    for (const [signature, md5] of Object.entries(UPDATED)) {
      assert.equal(functionBodyMd5(kit, signature), md5, signature);
      for (const role of ["anon", "authenticated"])
        assert.equal(q(`select has_function_privilege('${role}','${signature}','execute');`), "f");
      if (signature !== GUARD)
        assert.equal(
          q(`select has_function_privilege('service_role','${signature}','execute');`),
          "t"
        );
    }
  });

  await check("files go by the time they were removed, whatever their upload date", () => {
    clear();
    const stuck = removed("30 days", { tries: 1, free: "55 minutes" });
    const newer = removed("1 hour", { uploaded: "300 days" });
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
    // Also when the new removals are of posts uploaded long ago.
    for (let i = 0; i < 5; i++) removed("30 minutes", { uploaded: "300 days" });
    assert.deepEqual(claimed(1), [stuck]);
    clear();
  });

  await check("a video removed while it is copied stays queued until the copy's claim ends", () => {
    clear();
    const id = removed("1 minute", { kind: "video" });
    const mark = (item) =>
      q(service(`select api.mark_media_deleted('${id}','${item.claim_token}');`));
    q(`update private.media_objects set copy_token=gen_random_uuid(),
      copy_lease_until=now()+interval '20 minutes' where id='${id}';`);
    const [first] = claim(5);
    assert.equal(first.object_id, id);
    assert.equal(mark(first), "f");
    assert.equal(
      q(`select state from private.media_objects where id='${id}';`),
      "cleanup_required"
    );
    // The copier ended (or its 30 minutes are over): the next run finishes it.
    q(`update private.media_objects set copy_lease_until=now()-interval '1 second',
      cleanup_lease_until=now()-interval '1 second' where id='${id}';`);
    const [second] = claim(5);
    assert.equal(second.object_id, id);
    assert.equal(mark(second), "t");
    assert.equal(q(`select state from private.media_objects where id='${id}';`), "deleted");
  });

  await check("a clean-up under way when the copy or the move ends cannot finish the video", () => {
    for (const [begin, end] of [
      [
        "copy_token='11111111-1111-4111-8111-111111111111',copy_lease_until=now()+interval '20 minutes'",
        (id) =>
          service(
            `select api.record_video_copies('${id}','11111111-1111-4111-8111-111111111111',false,false,'done');`
          ),
      ],
      [
        "withheld_at=now(),withheld_move_until=now()+interval '10 minutes'",
        (id) => service(`select api.record_withheld_video_move('${id}','restore',true);`),
      ],
    ]) {
      clear();
      const id = removed("1 minute", { kind: "video" });
      q(`update private.media_objects set ${begin} where id='${id}';`);
      // The clean-up deletes the files; the copy or move then stores one and ends.
      const [first] = claim(5);
      q(end(id));
      kit.fails(
        service(`select api.mark_media_deleted('${id}','${first.claim_token}');`),
        "22023",
        /not awaiting deletion/
      );
      q(
        `update private.media_objects set cleanup_lease_until=now()-interval '1 second' where id='${id}';`
      );
      const [second] = claim(5);
      assert.equal(second.object_id, id);
      assert.equal(
        q(service(`select api.mark_media_deleted('${id}','${second.claim_token}');`)),
        "t"
      );
    }
  });

  await check("a video removed during a move after a takedown waits for that move", () => {
    clear();
    const id = removed("1 minute", { kind: "video" });
    q(`update private.media_objects set withheld_at=now(),
      withheld_move_until=now()+interval '10 minutes' where id='${id}';`);
    const [first] = claim(5);
    assert.equal(q(service(`select api.mark_media_deleted('${id}','${first.claim_token}');`)), "f");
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
