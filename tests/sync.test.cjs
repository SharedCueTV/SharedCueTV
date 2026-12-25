// Raumzustand bleibt bei allen gleich – auch wenn zwei gleichzeitig klicken oder Nachrichten verloren gehen.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { setup, createRoom, joinRoom, diag, until } = require("./helpers.cjs");
const { useFakeYouTube, addVideo, click } = require("./fake-youtube.cjs");

let env;
before(async () => { env = await setup(8778); await useFakeYouTube(env); });
after(async () => { await env.close(); });

const X = "aaaaaaaaaaa", Y = "bbbbbbbbbbb";
async function room() {
  const { page: A, code } = await createRoom(env, "Felix");
  return [A, await joinRoom(env, code, "Kevin")];
}
const close = pages => Promise.all(pages.map(p => p.close()));

test("Zwei fügen gleichzeitig das erste Video hinzu: gleiches Video bei beiden, das andere in der Warteschlange", async () => {
  for (let i = 0; i < 3; i++) {   // die qid ist zufällig → mehrere Durchläufe decken beide Gewinner ab
    const [A, B] = await room();
    for (const p of [A, B]) await p.evaluate(() => { window.__lag = 300; });
    await Promise.all([addVideo(A, X), addVideo(B, Y)]);
    await A.waitForTimeout(1500);
    const [a, b] = [await diag(A), await diag(B)];
    assert.equal(a.video, b.video);
    assert.deepEqual(a.queue, [a.video === "yt:" + X ? Y : X]);
    assert.deepEqual(b.queue, a.queue);
    await close([A, B]);
  }
});

test("Verpasster Videowechsel: Zuschauer holt sich den Stand des Leaders von selbst", async () => {
  const [A, B] = await room();
  await addVideo(A, X); await until(B, () => __sharedcue().playing);
  await addVideo(A, Y); await until(A, () => __sharedcue().queue.length === 1);
  await B.evaluate(() => { window.__drop = m => m.t === "op" && m.d.k === "load"; });
  await click(A, "#skipBtn");
  await B.waitForTimeout(500);
  assert.equal((await diag(B)).video, "yt:" + X, "B hat den Wechsel verpasst");
  await until(B, y => __sharedcue().video === "yt:" + y, Y, 15000);
  await close([A, B]);
});

test("Resync-Knopf holt den Stand des Leaders", async () => {
  const [A, B] = await room();
  await B.evaluate(() => { window.__drop = m => m.t === "op" && m.d.k === "title"; });
  await A.evaluate(() => { document.querySelector("#settingsBtn").click(); document.querySelector("#setName").value = "Neuer Titel"; document.querySelector("#setSave").click(); });
  await B.waitForTimeout(300);
  assert.notEqual((await diag(B)).title, "Neuer Titel");
  await click(B, "#resyncBtn");
  await until(B, () => __sharedcue().title === "Neuer Titel", null, 3000);
  await close([A, B]);
});

test("Browser-Kürzel (Strg+L, Strg+K …) steuern das Video nicht, die einfachen Tasten schon", async () => {
  const [A, B] = await room();
  await addVideo(A, X); await until(B, () => __sharedcue().playing && __sharedcue().startHold === null);
  const sent = () => B.evaluate(() => __sent.filter(o => ["seek", "pause", "play"].includes(o.k)).map(o => o.k));
  await B.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  for (const k of ["Control+l", "Control+j", "Control+k", "Control+f"]) await B.keyboard.press(k);
  await B.waitForTimeout(200);
  assert.deepEqual(await sent(), []);
  assert.equal(await B.evaluate(() => !!document.fullscreenElement), false);
  await B.keyboard.press("l"); await B.keyboard.press("k"); await B.waitForTimeout(200);
  assert.deepEqual(await sent(), ["seek", "pause"]);
  await close([A, B]);
});

test("Keine JavaScript-Fehler auf den Seiten", () => { assert.deepEqual(env.errors, []); });
