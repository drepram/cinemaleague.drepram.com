import assert from "node:assert/strict";
import test from "node:test";
import { getPlayerBoard } from "../src/accounts.mjs";
import { readSnapshot, STATS_CONCURRENCY } from "../src/stats.mjs";

/** A pool whose connections record how many are out, and how many queries each runs at once. */
function fakePool() {
  const seen = { connections: 0, mostConnections: 0, overlapping: 0 };
  const connect = async () => {
    seen.connections += 1;
    seen.mostConnections = Math.max(seen.mostConnections, seen.connections);
    let running = 0;
    return {
      query: async (sql) => {
        if (running) seen.overlapping += 1;
        running += 1;
        await new Promise((resolve) => setTimeout(resolve, 2));
        running -= 1;
        return { rows: sql.includes("count(*)::int AS players, (SELECT") ? [{ players: 0, total: 0 }] : [] };
      },
      release: () => { seen.connections -= 1; },
    };
  };
  return { pool: { connect }, seen };
}

test("many player board requests share the statistics slots, one query at a time each", async () => {
  const { pool, seen } = fakePool();
  const options = { mode: "mixed", search: "x", toCountry: () => ({}), handleOf: () => "", toRef: () => ({}) };
  await Promise.all(Array.from({ length: 20 }, () => readSnapshot(pool, (db) => getPlayerBoard(db, options))));
  assert.equal(seen.mostConnections, STATS_CONCURRENCY);
  assert.equal(seen.overlapping, 0);
});
