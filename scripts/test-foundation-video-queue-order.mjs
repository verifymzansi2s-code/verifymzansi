#!/usr/bin/env node
// Behaviour checks for 20261228015000_video_queue_order.sql: the video queue takes
// held videos first and, within each group, the longest waiting; a video given
// back because the copier was busy waits 5 minutes; a video that waited an hour
// gets a turn after three held ones; held videos count as late after 15 minutes;
// one named video can be tried again; every other claim rule is unchanged.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks.
//
//   node --import tsx scripts/test-foundation-video-queue-order.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  checkBodiesPreflightAndApply,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const LABEL = "video queue order";
const BODIES = {
  "internal.claim_video_copy_jobs(integer)": [
    "1af9ab3c4d7b1b67405373d9a9ad5804",
    "9e0af87f9e5db99ee01f6c5912fdf925",
  ],
  "internal.record_video_copies(uuid,uuid,boolean,boolean,text)": [
    "a4c2edfb32fb5a44157add899a271503",
    "c13d3bb0a024e2cc45dedfe0da9a16d4",
  ],
  "internal.video_copies_health()": [
    "ba875bdfcffae8bf4863ab2af48a1bd0",
    "3ccc90c97e73605d2db3dbd79c4a9231",
  ],
  "internal.requeue_video_copies()": [
    "62c628244ce29562d37969fe18026185",
    "08d0b56d18e50e92af972b9b5140979d",
  ],
};
const COUNTS = "videos waiting: \\d+; held: \\d+; given back before: \\d+$";
const SETUP = {
  update: "20261228015000_video_queue_order.sql",
  label: "vqo",
  title: "Video queue order",
};

await runTwoAdminUpdateCheck(SETUP, async ({ database, check, kit, world, admin }) => {
  const { q, json, service } = kit;
  // Posted videos written directly as the database owner.
  q(`create function vmtest.waiting(p_owner uuid,p_minutes int,p_held boolean) returns uuid language plpgsql as $$
    declare id uuid:=gen_random_uuid(); pid uuid:=gen_random_uuid(); begin
      insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,state,created_at,video_facts)
        values(id,p_owner,'video','media/'||id,4096,4096,encode(sha256(convert_to(id::text,'UTF8')),'hex'),
          'video/mp4','ready',statement_timestamp()-make_interval(mins=>p_minutes),
          case when p_held then '{"problem":"bitrate","held":true}'::jsonb end);
      insert into private.posts(id,owner_id,kind,area,category_key,title,description,province_id,city_id)
        values(pid,p_owner,'listing','market','other_items','Video post '||left(pid::text,8),
          'A synthetic description long enough for every rule.','gp','gp_johannesburg');
      insert into private.listing_details(post_id,price_mode,price_cents) values(pid,'amount',12000);
      insert into private.post_contacts(post_id,post_kind,channels) values(pid,'listing',array['form']);
      insert into private.post_media(post_id,object_id,purpose,position) values(pid,id,'video',0);
      if exists (select 1 from pg_attribute a where a.attrelid='private.media_objects'::regclass and a.attname='copy_waiting_since') then
        execute 'update private.media_objects set copy_waiting_since=created_at where id=$1' using id;
      end if;
      return id;
    end$$;`);
  const seller = world.verified("vqo-seller", admin);
  const video = (minutes, held = false) =>
    q(`select vmtest.waiting('${seller.id}',${minutes},${held});`);
  const claim = (limit = 1) => json(service(`select api.claim_video_copy_jobs(${limit});`));
  const record = (job, outcome, light = false) =>
    json(
      service(
        `select api.record_video_copies('${job.object_id}','${job.claim_token}',${light},false,'${outcome}');`
      )
    ).status;
  const row = (id) =>
    json(`select jsonb_build_object('attempt',copy_attempt,'returned',copy_given_back,
      'wait_seconds',round(extract(epoch from copy_lease_until-statement_timestamp())))
      from private.media_objects where id='${id}';`);
  const later = (id) =>
    q(
      `update private.media_objects set copy_lease_until=statement_timestamp()-interval '1 second' where id='${id}';`
    );
  const clear = () =>
    q(
      "update private.media_objects set copied_at=statement_timestamp(),copy_token=null,copy_lease_until=null where kind='video';"
    );
  /** Works the queue as the Worker does: one at a time, each finished before the next. */
  const work = () => {
    const order = [];
    for (let [job] = claim(); job; [job] = claim()) {
      assert.equal(record(job, "done", true), "recorded");
      order.push(job.object_id);
    }
    return order;
  };

  await check("before the update an old held video waits behind every newer one", () => {
    clear();
    const held = video(600, true);
    const newer = [video(30), video(20), video(10)];
    assert.deepEqual(work(), [...newer.reverse(), held]);
  });

  clear();
  await checkBodiesPreflightAndApply(kit, database, check, {
    label: LABEL,
    bodies: BODIES,
    notApplied: new RegExp(`^${LABEL}: update not applied; ${COUNTS}`),
    applied: new RegExp(`^${LABEL}: already applied; ${COUNTS}`),
    rows: 2,
  });

  await check("held videos first, then the others; the longest waiting first in each", () => {
    clear();
    const others = [video(900), video(45), video(1)];
    const held = [video(300, true), video(5, true), video(2, true)];
    assert.deepEqual(work(), [...held, ...others]);
  });

  await check("an earlier video is reached while newer ones keep arriving", () => {
    clear();
    const early = video(60);
    const taken = [];
    for (let run = 0; run < 3; run++) {
      video(0);
      const [job] = claim();
      record(job, "done", true);
      taken.push(job.object_id);
    }
    assert.equal(taken[0], early);
  });

  await check("one live claim at a time still blocks every other claim", () => {
    clear();
    video(10, true);
    video(5);
    assert.equal(claim(1).length, 1);
    assert.deepEqual(claim(4), []);
  });

  await check("a returned video waits 5 minutes and lets the next one go", () => {
    clear();
    const first = video(60, true);
    const second = video(30);
    const [job] = claim();
    assert.equal(job.object_id, first);
    assert.equal(record(job, "busy"), "released");
    const state = row(first);
    assert.deepEqual([state.attempt, state.returned], [0, 1]);
    assert.ok(state.wait_seconds > 290 && state.wait_seconds <= 300, JSON.stringify(state));
    assert.equal(claim()[0].object_id, second);
  });

  await check("12 returns, then a return counts as a failed try", () => {
    clear();
    const id = video(60);
    for (let n = 0; n < 12; n++) {
      const [job] = claim();
      assert.equal(record(job, "busy"), "released");
      assert.deepEqual(claim(), [], "not tried again before its wait ends");
      later(id);
    }
    assert.equal(record(claim()[0], "busy"), "failed");
    const state = row(id);
    assert.deepEqual([state.attempt, state.returned], [1, 12]);
    assert.ok(state.wait_seconds > 1790 && state.wait_seconds <= 1800, JSON.stringify(state));
  });

  await check("a failed video still waits 30 minutes, then 2 hours, then gives up", () => {
    clear();
    const id = video(60, true);
    for (const [status, wait] of [
      ["failed", 1800],
      ["failed", 7200],
      ["gave_up", null],
    ]) {
      assert.equal(record(claim()[0], "failed"), status);
      const state = row(id);
      if (wait) assert.ok(Math.abs(state.wait_seconds - wait) <= 10, JSON.stringify(state));
      else assert.ok(Math.abs(state.wait_seconds) <= 10, "keeps when it gave up");
      later(id);
    }
    assert.deepEqual(claim(), []);
  });

  await check("videos in no post, withheld or being moved are not claimed", () => {
    clear();
    const unposted = video(60, true);
    q(`delete from private.post_media where object_id='${unposted}';`);
    const withheld = video(50, true);
    q(`update private.media_objects set withheld_at=now() where id='${withheld}';`);
    const moving = video(40, true);
    q(
      `update private.media_objects set withheld_move_until=now()+interval '5 minutes' where id='${moving}';`
    );
    const open = video(1);
    assert.deepEqual(work(), [open]);
  });

  await check("held videos that keep arriving cannot hold back a video that waited an hour", () => {
    clear();
    q("update private.media_objects set copy_claimed_at=null where kind='video';");
    const waiting = [video(120), video(90)];
    const young = video(30);
    const taken = [];
    for (let run = 0; run < 12; run++) {
      video(0, true);
      video(0, true);
      const [job] = claim();
      record(job, "done", true);
      taken.push(job.object_id);
    }
    // Every fourth turn, longest waiting first; one waiting under an hour gets none.
    const turn = (id) => taken.indexOf(id);
    assert.deepEqual(
      waiting.map(turn).sort((a, b) => a - b),
      waiting.map(turn)
    );
    assert.ok(turn(waiting[0]) <= 3, `first at ${turn(waiting[0])}`);
    assert.equal(turn(waiting[1]) - turn(waiting[0]), 4);
    assert.equal(turn(young), -1);
    assert.equal(taken.filter((id) => !waiting.includes(id)).length, 10, "held keep the rest");
  });

  await check("held videos that keep failing or being given back use their turns too", () => {
    for (const outcome of ["failed", "busy"]) {
      clear();
      q("update private.media_objects set copy_claimed_at=null where kind='video';");
      const ordinary = video(120);
      const held = Array.from({ length: 6 }, (_, n) => video(50 - n, true));
      const taken = [];
      for (let run = 0; run < 5; run++) {
        const [job] = claim();
        record(job, job.object_id === ordinary ? "done" : outcome, job.object_id === ordinary);
        taken.push(job.object_id);
      }
      assert.deepEqual(taken, [...held.slice(0, 3), ordinary, held[3]], outcome);
    }
  });

  await check("ordinary videos that keep failing never hold back a held one", () => {
    clear();
    q("update private.media_objects set copy_claimed_at=null where kind='video';");
    for (let n = 0; n < 5; n++) video(300 - n);
    for (let run = 0; run < 3; run++) record(claim()[0], "failed");
    const held = video(0, true);
    assert.equal(claim()[0].object_id, held);
  });

  await check("waiting starts when the video joins a post, is queued again or is restored", () => {
    clear();
    const since = (id) =>
      json(`select jsonb_build_object('m',round(extract(epoch from statement_timestamp()
        -copy_waiting_since)/60)) from private.media_objects where id='${id}';`).m;
    const id = video(600);
    const post = q(`select post_id from private.post_media where object_id='${id}';`);
    const join = () =>
      q(`delete from private.post_media where object_id='${id}';
        insert into private.post_media(post_id,object_id,purpose,position) values('${post}','${id}','video',0);`);
    q(`update private.media_objects set copy_waiting_since=null where id='${id}';`);
    join();
    assert.equal(since(id), 0, "uploaded 10 hours ago, posted now");
    q(
      `update private.media_objects set copy_waiting_since=now()-interval '40 minutes' where id='${id}';`
    );
    join();
    assert.equal(since(id), 40, "saving the post again keeps its place");
    q(`update private.media_objects set withheld_at=now() where id='${id}';`);
    assert.equal(since(id), 40);
    q(`update private.media_objects set withheld_at=null where id='${id}';`);
    assert.equal(since(id), 0, "restored");
    q(`update private.media_objects set copy_waiting_since=null where id='${id}';`);
    assert.equal(
      json(service("select api.video_copies_health();")).waiting,
      1,
      "older rows: upload"
    );
    q(`update private.media_objects set copy_attempt=3 where id='${id}';`);
    q(service("select api.requeue_video_copies();"));
    assert.equal(since(id), 0, "queued again");
  });

  await check("the queue tells waiting, active, delayed, failed and given-up videos apart", () => {
    clear();
    const queue = () => json(service("select api.video_copies_queue();"));
    const none = {
      late: 0,
      waiting: 0,
      active: 0,
      delayed: 0,
      failed: 0,
      exhausted: 0,
      exhausted_today: 0,
      oldest_waiting_minutes: 0,
    };
    assert.deepEqual(queue(), none);
    const first = video(16, true);
    assert.deepEqual(queue(), { ...none, waiting: 1, late: 1, oldest_waiting_minutes: 16 });
    let [job] = claim();
    assert.equal(job.object_id, first);
    assert.deepEqual(queue(), { ...none, active: 1, oldest_waiting_minutes: 16 });
    record(job, "busy");
    assert.deepEqual(queue(), { ...none, delayed: 1, late: 1, oldest_waiting_minutes: 16 });
    for (let n = 0; n < 3; n++) {
      later(first);
      [job] = claim();
      record(job, "failed");
      if (n === 0)
        assert.deepEqual(queue(), { ...none, failed: 1, late: 1, oldest_waiting_minutes: 16 });
    }
    assert.deepEqual(queue(), { ...none, exhausted: 1, exhausted_today: 1 });
    q(
      `update private.media_objects set copy_lease_until=now()-interval '25 hours' where id='${first}';`
    );
    assert.deepEqual(queue(), { ...none, exhausted: 1 });
    // A run cut off during its last try: gave up when its claim ended.
    const second = video(5);
    q(`update private.media_objects set copy_attempt=2 where id='${second}';`);
    claim();
    later(second);
    assert.deepEqual(queue(), { ...none, exhausted: 2, exhausted_today: 1 });
    for (const role of ["anon", "authenticated"])
      assert.equal(
        q(`select has_function_privilege('${role}','api.video_copies_queue()','execute');`),
        "f"
      );
  });

  await check("a turn for the others never lets a withheld or unposted video through", () => {
    clear();
    const withheld = video(600);
    q(`update private.media_objects set withheld_at=now() where id='${withheld}';`);
    const unposted = video(600);
    q(`delete from private.post_media where object_id='${unposted}';`);
    const held = Array.from({ length: 5 }, (_, n) => video(20 - n, true));
    assert.deepEqual(work(), held);
  });

  await check("a held video counts as late after 15 minutes, any other after an hour", () => {
    clear();
    const late = () => json(service("select api.video_copies_health();")).waiting;
    video(14, true);
    video(59);
    assert.equal(late(), 0);
    video(16, true);
    assert.equal(late(), 1);
    video(61);
    assert.equal(late(), 2);
  });

  await check("one failed video is tried again, and nothing else changes", () => {
    clear();
    const again = (id) => json(service(`select api.requeue_video_copy('${id}');`)).requeued;
    const all = (except) =>
      q(
        `select md5(string_agg(m::text,'|' order by m.id)) from private.media_objects m where m.id<>'${except}';`
      );
    const gaveUp = (minutes) => {
      const id = video(minutes, true);
      q(`update private.media_objects set copy_attempt=3,copy_given_back=4 where id='${id}';`);
      return id;
    };
    const [chosen, other, withheld, unposted] = [gaveUp(50), gaveUp(40), gaveUp(30), gaveUp(20)];
    q(`update private.media_objects set withheld_at=now() where id='${withheld}';`);
    q(`delete from private.post_media where object_id='${unposted}';`);
    const waiting = video(10);
    const before = all(chosen);
    assert.equal(again(chosen), true);
    assert.equal(again(chosen), false, "a second time changes nothing");
    assert.deepEqual([row(chosen).attempt, row(chosen).returned], [0, 0]);
    for (const id of [withheld, unposted, waiting]) assert.equal(again(id), false);
    assert.equal(all(chosen), before);
    assert.equal(row(other).attempt, 3);
    assert.deepEqual(work(), [chosen, waiting]);
    for (const role of ["anon", "authenticated"])
      assert.equal(
        q(`select has_function_privilege('${role}','api.requeue_video_copy(uuid)','execute');`),
        "f"
      );
  });

  await check("an answer after its 30 minutes changes nothing, unless the video is gone", () => {
    clear();
    const id = video(30, true);
    for (const attempt of [0, 2]) {
      q(`update private.media_objects set copy_attempt=${attempt} where id='${id}';`);
      const [job] = claim();
      later(id);
      const before = q(`select md5(m::text) from private.media_objects m where m.id='${id}';`);
      for (const outcome of ["done", "busy", "failed"])
        kit.fails(
          service(
            `select api.record_video_copies('${id}','${job.claim_token}',false,false,'${outcome}');`
          ),
          "PT409",
          /copy claim not found/
        );
      assert.equal(
        q(`select md5(m::text) from private.media_objects m where m.id='${id}';`),
        before
      );
    }
    // Removed meanwhile: the late answer still says so, so its files are deleted.
    q(`update private.media_objects set copy_attempt=0 where id='${id}';`);
    const [job] = claim();
    later(id);
    q(`delete from private.post_media where object_id='${id}';
      update private.media_objects set state='cleanup_required' where id='${id}';`);
    assert.equal(record(job, "done"), "removed");
  });

  await check("a video in progress survives a rollback and a second release", () => {
    clear();
    const counts = () => q("select count(*) from private.media_objects where kind='video';");
    const all = counts();
    const refused = (stale) =>
      kit.fails(
        service(
          `select api.record_video_copies('${stale.object_id}','${stale.claim_token}',true,false,'done');`
        ),
        "PT409",
        /copy claim not found/
      );
    const undo = () => applySteps(database, [{ label: "rollback", sql: kit.rollbackSql }]);
    const first = video(30, true);
    const second = video(20);
    // Claimed under the update, rolled back, finished by the earlier functions.
    let [job] = claim();
    assert.equal(job.object_id, first);
    undo();
    assert.deepEqual(claim(), [], "the live claim still blocks every other one");
    refused({ ...job, claim_token: job.object_id });
    assert.equal(record(job, "done", true), "recorded");
    // Claimed by the earlier functions, finished under the update.
    [job] = claim();
    assert.equal(job.object_id, second);
    applySteps(database, [kit.step]);
    assert.deepEqual(claim(), []);
    assert.equal(record(job, "done", true), "recorded");
    // A claim whose Worker was replaced ends by itself; its late answer changes nothing.
    const third = video(5);
    [job] = claim();
    undo();
    later(third);
    const [again] = claim();
    assert.equal(again.object_id, third);
    assert.notEqual(again.claim_token, job.claim_token);
    refused(job);
    assert.equal(record(again, "done", true), "recorded");
    applySteps(database, [kit.step]);
    assert.deepEqual(claim(), []);
    assert.equal(counts(), String(Number(all) + 3));
  });
});
