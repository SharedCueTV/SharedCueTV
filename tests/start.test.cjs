// Gemeinsamer Start: Ein neues Video läuft bei allen gleichzeitig ab der Startposition los,
// statt bei langsamen Playern mitten im Video (z. B. bei Sekunde 17) einzusteigen.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { setup, createRoom, joinRoom, diag, until, addGeneratedVideos } = require("./helpers.cjs");

let env, A, B;
before(async () => { env = await setup(8777); ({ page: A } = await createRoom(env, "Felix")); B = await joinRoom(env, (await A.textContent("#codeLabel")).trim(), "Kevin"); });
after(async () => { await env.close(); });

const vt = p => p.evaluate(() => { const v = document.querySelector("#playerHost video"); return v ? { t: v.currentTime, paused: v.paused } : null; });

test("Neues Video: alle warten aufeinander und starten gemeinsam bei 0 s", async () => {
  // Mitschreiben, wie lange der Raum wartet und wo die Raum-Position dabei steht
  await A.evaluate(() => { window.__holds = []; setInterval(() => { const d = __sharedcue(); if (d.startHold != null) __holds.push({ ready: d.startHold, exp: d.expected }); }, 100); });
  await addGeneratedVideos(A, [{ name: "Start", secs: 10, w: 640, h: 360 }]);
  await until(A, () => __sharedcue().video.startsWith("file:p2p:"), null, 30000);
  // Losgehen: der Halt ist aufgehoben und beide spielen
  await until(A, () => __sharedcue().startHold === null && __sharedcue().playing, null, 20000);
  await until(B, () => __sharedcue().startHold === null && __sharedcue().playing, null, 20000);
  const [a, b] = [await vt(A), await vt(B)];
  assert.ok(a.t < 3 && b.t < 3, `Video startet nicht vorn: A ${a.t}, B ${b.t}`);
  assert.ok(Math.abs(a.t - b.t) < 0.8, `nicht gleichzeitig: A ${a.t}, B ${b.t}`);
  const holds = await A.evaluate(() => __holds);
  assert.ok(holds.length > 0, "es wurde nicht auf alle gewartet");
  assert.ok(holds.every(x => x.exp < 0.5), "Raum-Position lief während des Wartens weiter");
  // Spätestens nach 3 s geht es los, auch wenn noch nicht alle bereit sind
  assert.ok(holds.length * 100 < 4500, `zu lange gewartet: ${holds.length * 100} ms`);
});

test("Keine JavaScript-Fehler auf den Seiten", () => { assert.deepEqual(env.errors, []); });
