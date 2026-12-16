import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { puzzle } from "../../zook/game.js";

test("Zook accepts one anonymous finish per receipt and exposes only today's totals", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated;");
  await db.exec(await readFile(new URL("../../supabase/migrations/20261216000100_zook_daily_stats.sql", import.meta.url), "utf8"));
  const [{ n, now }] = (await db.query("select zook.today() as n, statement_timestamp() as now")).rows;
  assert.equal(n, puzzle(now).number);
  // Fix the day so this test also works before launch and across midnight.
  await db.exec(`
    create or replace function zook.today() returns integer language sql as $$select 100$$;
    insert into zook.daily_scores values (99, true, 2, 10);
    insert into zook.receipts values (99, gen_random_uuid());
  `);
  const record = (won, guesses, receipt = randomUUID(), day = 100) =>
    db.query("select public.record_zook_result($1, $2, $3, $4)", [day, receipt, won, guesses]);
  const stats = async () => (await db.query("select public.get_zook_stats() as data")).rows[0].data;
  for (const role of ["authenticated", "anon"]) {
    await db.exec("set role " + role);
    for (const table of ["daily_scores", "receipts"]) {
      await assert.rejects(db.query("select * from zook." + table), { code: "42501" });
      await assert.rejects(db.query("delete from zook." + table), { code: "42501" });
    }
    if (role === "authenticated") {
      await assert.rejects(record(true, 2), { code: "42501" });
      await db.exec("reset role");
    }
  }
  assert.deepEqual(await stats(), { puzzle: 100, played: 0, wins: 0, winning_guesses: 0 });
  for (const args of [[false, 2], [true, 0], [true, 7], [null, 4], [true, null], [true, 1, null],
    [true, 3, randomUUID(), 99], [true, 3, randomUUID(), 101], [true, 3, randomUUID(), null]]) {
    await assert.rejects(record(...args), { code: "22023" });
  }
  const id = randomUUID();
  await record(true, 1, id);
  await record(true, 1, id);
  await record(false, 6, id);
  await record(true, 1);
  await record(true, 6);
  await record(false, 6);
  assert.deepEqual(await stats(), { puzzle: 100, played: 4, wins: 3, winning_guesses: 8 });
  await db.exec("reset role");
  const rows = (await db.query("select * from zook.receipts")).rows;
  assert.equal(rows.length, 4);
  assert.deepEqual(Object.keys(rows[0]), ["puzzle", "receipt"]);
  assert.ok(rows.every(row => row.puzzle === 100));
  assert.equal((await db.query("select games from zook.daily_scores where puzzle=99")).rows[0].games, 10);
});
