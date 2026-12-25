// Gemeinsamer Start: Ein neues Video läuft bei allen gleichzeitig ab der Startposition los,
// statt bei langsamen Playern mitten im Video (z. B. bei Sekunde 17) einzusteigen.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { setup, createRoom, joinRoom, diag, until, addGeneratedVideos } = require("./helpers.cjs");
const { useFakeYouTube, addVideo, click } = require("./fake-youtube.cjs");

let env;
before(async () => { env = await setup(8777); await useFakeYouTube(env); });
after(async () => { await env.close(); });

const ID = "aaaaaaaaaaa";
async function room() {
  const { page: A, code } = await createRoom(env, "Felix");
  return [A, await joinRoom(env, code, "Kevin")];
}
const yt = (p, o) => p.evaluate(o => { window.__yt = o; }, o);
// Schreibt mit, was im Bild zu sehen ist: erste gezeigte Sekunde und größter Sprung im laufenden Bild
const watch = p => p.evaluate(() => {
  window.__w = { first: null, jump: 0, startedAt: 0 }; let last = null;
  setInterval(() => {
    const d = __sharedcue(), run = d.playing && !d.buffering && d.startHold === null ? d.playerTime : null;
    if (run != null && __w.first == null) { __w.first = run; __w.startedAt = Date.now(); }
    if (run != null && last != null) __w.jump = Math.max(__w.jump, Math.abs(run - last));
    last = run;
  }, 50);
});
const seen = p => p.evaluate(() => __w);
const running = p => until(p, () => window.__w.first != null && __sharedcue().playing, null, 25000);
const close = pages => Promise.all(pages.map(p => p.close()));

test("Eigene Datei: beide melden bereit, dann startet das Video gemeinsam bei 0 s", async () => {
  const [A, B] = await room();
  await Promise.all([watch(A), watch(B)]);
  await addGeneratedVideos(A, [{ name: "Start", secs: 6, w: 640, h: 360 }]);
  await Promise.all([running(A), running(B)]);
  const [a, b] = await Promise.all([seen(A), seen(B)]);
  assert.ok(a.first < 1 && b.first < 1, `Video startet nicht vorn: A ${a.first}, B ${b.first}`);
  assert.ok(Math.abs(a.startedAt - b.startedAt) < 1000, `nicht gleichzeitig: ${a.startedAt - b.startedAt} ms`);
  const ops = async p => (await p.evaluate(() => __sent)).filter(o => o.k === "ready" || o.start);
  const [oa, ob] = [await ops(A), await ops(B)];
  const start = oa.find(o => o.start);
  assert.ok(start, "Leader hat den Start geschickt");
  for (const [n, l] of [["A", oa], ["B", ob]]) { const r = l.find(o => o.k === "ready"); assert.ok(r && r.at <= start.at, `${n} war vor dem Start bereit`); }
  await close([A, B]);
});

test("Alle laden lange (6 s): Video beginnt trotzdem bei 0 s und springt nicht", async () => {
  const [A, B] = await room();
  await Promise.all([A, B].map(async p => { await yt(p, { buffer: 6000 }); await watch(p); }));
  await addVideo(A, ID);
  await until(A, () => document.querySelector("#startHoldTxt").textContent === "Video lädt …" && !document.querySelector("#startHold").hidden, null, 6000);
  await Promise.all([running(A), running(B)]); await A.waitForTimeout(4000);
  for (const p of [A, B]) { const w = await seen(p); assert.ok(w.first < 1 && w.jump < 0.8, `Start bei ${w.first} s, größter Sprung ${w.jump} s`); }
  await close([A, B]);
});

test("Allein im Raum und langsam: kein Sprung", async () => {
  const { page: A } = await createRoom(env, "Solo");
  await yt(A, { buffer: 6000 }); await watch(A); await addVideo(A, ID);
  await running(A); await A.waitForTimeout(4000);   // die alte Nachkorrektur sprang erst nach gut 2,5 s
  const w = await seen(A);
  assert.ok(w.first < 1 && w.jump < 0.8, `Start bei ${w.first} s, größter Sprung ${w.jump} s`);
  await A.close();
});

test("Einer lädt sehr lange: die anderen warten nur rund 3 s, der Langsame holt auf", async () => {
  const [A, B] = await room();
  await yt(B, { buffer: 8000 }); await watch(A);
  const t0 = Date.now(); await addVideo(A, ID); await running(A);
  const waited = (await seen(A)).startedAt - t0;
  assert.ok(waited > 2000 && waited < 5000, `gewartet: ${waited} ms`);
  await until(B, () => { const d = __sharedcue(); return d.playing && Math.abs(d.playerTime - d.expected) < 1; }, null, 15000);
  await close([A, B]);
});

test("Werbung beim Hinzufügenden: alle warten und starten danach gemeinsam vorn", async () => {
  const [A, B] = await room();
  await yt(A, { ad: 6, buffer: 1000 }); await addVideo(A, ID);
  await until(B, () => !document.querySelector("#adHold").hidden, null, 10000);
  await until(A, () => __sharedcue().ytState === 1 && __sharedcue().startHold === null, null, 15000);
  const [a, b] = [await diag(A), await diag(B)];
  assert.ok(a.playerTime < 2.5 && b.playerTime < 2.5, `nach der Werbung bei A ${a.playerTime}, B ${b.playerTime}`);
  await close([A, B]);
});

test("Start-Nachricht geht verloren: der Zuschauer bleibt nicht hängen", async () => {
  const [A, B] = await room();
  await B.evaluate(() => { window.__drop = m => m.t === "op" && m.d.k === "play" && m.d.start; });
  await addVideo(A, ID);
  await until(A, () => __sharedcue().playing && __sharedcue().startHold === null);
  await until(B, () => { const d = __sharedcue(); return d.playing && d.startHold === null && d.playerTime > 0.5 && Math.abs(d.playerTime - d.expected) < 1; }, null, 10000);
  await close([A, B]);
});

test("Pause genau beim Start: bleibt bei allen pausiert", async () => {
  const [A, B] = await room();
  for (const p of [A, B]) await p.evaluate(() => { window.__lag = 700; });
  await addVideo(A, ID);
  await A.waitForFunction(() => __sharedcue().video && __sharedcue().startHold === null, null, { polling: 30 });
  assert.notEqual((await diag(B)).startHold, null, "B wartet noch, der Start ist unterwegs");
  await click(B, "#playBtn"); await B.waitForTimeout(2000);
  assert.deepEqual([(await diag(A)).pb.playing, (await diag(B)).pb.playing], [false, false]);
  await close([A, B]);
});

test("Keine JavaScript-Fehler auf den Seiten", () => { assert.deepEqual(env.errors, []); });
