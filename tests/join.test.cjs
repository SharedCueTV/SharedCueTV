// Beitreten über den echten Supabase-Transport (Server nachgebaut): Auch wenn die Verbindung anfangs hakt,
// kommt jeder in den Raum und alle haben denselben Stand.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { setup, createRoom, joinRoom, diag, until } = require("./helpers.cjs");
const { useFakeSupabase } = require("./fake-supabase.cjs");
const { useFakeYouTube, addVideo } = require("./fake-youtube.cjs");

let env, srv, first;
before(async () => { env = await setup(8779); await useFakeYouTube(env); srv = await useFakeSupabase(env); });
after(async () => { await env.close(); });
beforeEach(() => { srv.onJoin = () => undefined; srv.drop = () => false; first = srv.pages; });   // first = Nummer der nächsten Seite

const X = "aaaaaaaaaaa", Y = "bbbbbbbbbbb";
const nth = (k, how) => (n, i) => i === first + k && n === 1 ? how : undefined;
async function join(code, name = "Kevin") {
  const p = await env.newPage();
  await p.goto(env.base + "#/r/" + code); await p.fill("#jName", name); await p.click("#formJoin button[type=submit]");
  return p;
}
const live = p => p.textContent("#liveTxt");
const inRoom = (p, title, ms) => until(p, t => __sharedcue().synced && __sharedcue().people.length >= 2 && __sharedcue().title === t, title, ms);
const close = pages => Promise.all(pages.map(p => p.close()));

test("Normaler Beitritt: Stand, Video und Chat kommen an", async () => {
  const { page: A, code } = await createRoom(env, "Felix");
  await addVideo(A, X);
  const B = await joinRoom(env, code, "Kevin");
  await until(B, () => __sharedcue().playing && __sharedcue().title === "Raum von Felix");
  await B.evaluate(() => { document.querySelector("#chatInput").value = "hallo"; document.querySelector("#chatForm").requestSubmit(); });
  await until(A, () => __sharedcue().chat.includes("hallo"), null, 3000);
  assert.equal(await live(B), "2 Freunde synchron");
  await close([A, B]);
});

test("Erster Verbindungsversuch wird abgelehnt: nach wenigen Sekunden trotzdem drin", async () => {
  srv.onJoin = nth(1, "error");
  const { page: A, code } = await createRoom(env, "Felix");
  const B = await join(code);
  await until(B, () => document.querySelector("#liveTxt").textContent.startsWith("getrennt"), null, 5000);
  await inRoom(B, "Raum von Felix", 6000);
  await close([A, B]);
});

test("Erster Versuch scheitert und noch niemand da: bleibt nicht hängen, spätere Freunde kommen dazu", async () => {
  srv.onJoin = nth(0, "error");
  const A = await join("ABC-234", "Felix");
  await until(A, () => document.querySelector("#liveTxt").textContent.startsWith("getrennt"), null, 5000);
  await until(A, () => __sharedcue().synced, null, 10000);
  await addVideo(A, X);
  const B = await join("ABC-234");
  await until(B, x => __sharedcue().synced && __sharedcue().video === "yt:" + x, X, 5000);
  await close([A, B]);
});

test("Ersteller kommt erst spät durch: der Gast übernimmt dessen Raum", async () => {
  srv.onJoin = nth(0, 8000);
  const { page: A, code } = await createRoom(env, "Felix");
  assert.equal(await live(A), "verbinde …");   // nicht „synchron“ behaupten, solange nichts verbunden ist
  await addVideo(A, X);
  const B = await join(code);
  await until(B, () => __sharedcue().synced && __sharedcue().people.length === 1, null, 7000);
  await inRoom(B, "Raum von Felix", 10000);
  assert.equal((await diag(B)).video, "yt:" + X);
  assert.equal((await diag(A)).video, "yt:" + X);
  await close([A, B]);
});

test("Ersteller kommt spät durch, der Gast hat schon ein Video an: beide haben danach dasselbe", async () => {
  srv.onJoin = nth(0, 9000);
  const { page: A, code } = await createRoom(env, "Felix");
  const B = await join(code);
  await until(B, () => __sharedcue().synced, null, 7000);
  await addVideo(B, Y);
  await inRoom(B, "Raum von Felix", 12000);
  for (const p of [A, B]) { const d = await diag(p); assert.deepEqual([d.title, d.video], ["Raum von Felix", "yt:" + Y]); }
  await close([A, B]);
});

test("Wer am längsten da ist, antwortet nicht mehr: der Nächste springt ein", async () => {
  const { page: A, code } = await createRoom(env, "Weg");
  const C = await joinRoom(env, code, "Felix");
  srv.drop = (m, i) => i === first;
  const B = await join(code);
  await inRoom(B, "Raum von Weg", 4000);
  assert.equal((await diag(B)).people.length, 3);
  // Ein neues Video startet auch ohne den Ausgefallenen
  await addVideo(C, X);
  for (const p of [B, C]) await until(p, () => __sharedcue().playing && __sharedcue().startHold === null && __sharedcue().playerTime > 0.5, null, 20000);
  await close([A, B, C]);
});

test("Verbindung reißt mitten im Raum ab: kommt zurück und holt Verpasstes nach", async () => {
  const { page: A, code } = await createRoom(env, "Felix");
  const B = await joinRoom(env, code, "Kevin");
  const i = first + 1; srv.onJoin = (n, k) => k === i && n === 2 ? "error" : undefined;
  srv.cut(i);
  await until(A, () => __sharedcue().people.length === 1, null, 5000);
  await addVideo(A, X);
  await until(B, x => __sharedcue().people.length === 2 && __sharedcue().video === "yt:" + x, X, 12000);
  await close([A, B]);
});

test("Keine JavaScript-Fehler auf den Seiten", () => { assert.deepEqual(env.errors, []); });
