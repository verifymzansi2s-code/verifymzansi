import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readAccess } from "./check-database-access";

const answer = (v4: unknown, v6: unknown, status = "applied") => ({
  status,
  config: { dbAllowedCidrs: v4, dbAllowedCidrsV6: v6 },
});
const [none4, none6] = [["192.0.2.1/32"], ["2001:db8::1/128"]];

test("closed: only the two addresses no computer can have", () => {
  assert.deepEqual(readAccess(answer(none4, none6)), { state: "closed", addresses: 0 });
  // The backup job writes exactly these two.
  const job = readFileSync(".github/backup/database-access.sh", "utf8");
  for (const address of [...none4, ...none6]) assert.ok(job.includes(`"${address}"`));
});

test("limited: a computer's own address is counted, not named", () => {
  assert.deepEqual(readAccess(answer([...none4, "198.51.100.7/32"], none6)), {
    state: "limited",
    addresses: 1,
  });
});

test("open: every address in either list, an empty list, or a list not in force", () => {
  for (const open of [
    answer(["0.0.0.0/0"], ["::/0"]),
    answer(none4, ["::/0"]),
    answer([], none6),
    answer(none4, []),
    answer(none4, none6, "stored"),
  ])
    assert.equal(readAccess(open).state, "open");
});

test("unknown: anything that is not a list is never called closed", () => {
  for (const odd of [null, {}, { config: {} }, answer("0.0.0.0/0", none6), answer(none4, [1])])
    assert.equal(readAccess(odd).state, "unknown");
});
