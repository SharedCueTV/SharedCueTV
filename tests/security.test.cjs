const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { setup, createRoom, joinRoom, diag, until, injectRaw } = require("./helpers.cjs");

let env, A, B, ch, aId;
before(async () => {
  env = await setup(8773);
  ({ page: A } = await createRoom(env, "Felix"));
  B = await joinRoom(env, (await A.textContent("#codeLabel")).trim(), "Kevin");
  ({ channel: ch, me: aId } = await diag(A));
});
after(async () => { await env.close(); });
const op = (from, d) => ({ t: "op", f: from, d: { by: from, name: "Böse", ...d } });

test("Gültige Op eines anderen Clients wird angewendet (Kontrolle)", async () => {
  await injectRaw(env, ch, [op("fremd1", { k: "title", title: "Kontrolle" })]);
  await until(B, () => __sharedcue().title === "Kontrolle");
});

test("Op, die sich als jemand anderes ausgibt, wird verworfen", async () => {
  await injectRaw(env, ch, [{ t: "op", f: "fremd2", d: { k: "title", title: "Gefälscht", by: aId, name: "Felix" } }]);
  await B.waitForTimeout(800);
  assert.equal((await diag(B)).title, "Kontrolle");
});

test("Ops mit falschen Typen werden verworfen", async () => {
  const pbBefore = (await diag(B)).pb;
  await injectRaw(env, ch, [
    op("fremd3", { k: "seek", pos: "abc" }),
    op("fremd3", { k: "rate", rate: 50 }),
    op("fremd3", { k: "qadd", item: { src: "evil", ref: "x" } }),
    op("fremd3", { k: "qadd", item: { src: "yt", ref: "abc", qid: "q1", title: "x", thumb: "javascript:alert(1)" } }),
    op("fremd3", { k: "unbekannt" }),
    op("fremd3", { k: "chat", msg: { text: "x".repeat(5000) } })
  ]);
  await B.waitForTimeout(800);
  const d = await diag(B);
  assert.equal(d.queue.length, 0);
  assert.equal(d.rate, 1);
  assert.equal(d.pb.pos, pbBefore.pos);
  assert.equal(d.chat.length, 0);
});

test("Spam wird gebremst (max. 40 Ops pro 5 s je Absender)", async () => {
  const msgs = Array.from({ length: 150 }, (_, i) => op("spammer", { k: "chat", msg: { id: "m" + i, text: "spam " + i } }));
  await injectRaw(env, ch, msgs);
  await B.waitForTimeout(1000);
  const n = (await diag(B)).chat.filter(t => t.startsWith("spam")).length;
  assert.ok(n > 0 && n <= 40, `${n} Nachrichten angekommen`);
});

// Werte, die in die Oberfläche geschrieben werden, dürfen keinen Code einschleusen
const evil = n => `<img src=x onerror="window.__pwn=${n}">`;
test("Votes und Video-Daten können keinen Code einschleusen", async () => {
  const item = { src: "yt", ref: "aaaaaaaaaaa", qid: "e1", title: evil(1), author: evil(2), byName: evil(3).slice(0, 40), by: "evil1" };
  await injectRaw(env, ch, [
    op("evil1", { k: "qadd", item }),
    op("evil1", { k: "qvote", qid: "e1", v: evil(4) }),
    op("evil1", { k: "qvote", qid: "e1", v: 999 }),
    op("evil1", { k: "qadd", item: { ...item, qid: "e2", votes: { a: evil(5) } } }),
    op("evil2", { k: "qvote", qid: "e1", v: 1 })
  ]);
  await until(B, () => __sharedcue().queue.length === 1);
  await B.waitForTimeout(500);
  assert.equal(await B.evaluate(() => window.__pwn), undefined);
  assert.equal(await B.textContent("#qList .score"), "1");
  await injectRaw(env, ch, [op("evil2", { k: "qclear" })]);
});

test("Kaputte Positionen in Werbe- und Takt-Meldungen bringen die Raum-Zeit nicht durcheinander", async () => {
  await injectRaw(env, ch, [
    op("pos1", { k: "load", video: { src: "ig", ref: "abcdef", qid: "p1", title: "x" }, pos: 0, playing: true }),
    op("pos1", { k: "ad", on: true, pos: "abc" }),
    { t: "tick", f: "pos1", d: { v: "ig:abcdef", pos: "abc", playing: true, rate: 1 } },
    { t: "tick", f: "pos1", d: null }, { t: "snap", f: "pos1", d: null }
  ]);
  await until(B, () => __sharedcue().video === "ig:abcdef");
  await B.waitForTimeout(400);
  const d = await diag(B);
  assert.equal(typeof d.pb.pos, "number");
  assert.ok(d.expected >= 0 && d.expected < 5, `Raum-Zeit ${d.expected}`);
});

test("Gefälschter Raumzustand beim Beitreten kann keinen Code einschleusen", async () => {
  const code = "EVL-234", M = await env.newPage(), C = await env.newPage();
  await C.goto(env.base + "#/r/" + code); await C.fill("#jName", "Neu");
  await M.goto(env.base + "icon.svg");
  await M.evaluate(async ({ code, x }) => {
    const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code + "\0"));
    const bc = new BroadcastChannel("sharedcue:" + Array.from(new Uint8Array(h), b => b.toString(16).padStart(2, "0")).join("").slice(0, 32));
    const it = { src: "yt", ref: "aaaaaaaaaaa", title: x };
    bc.onmessage = e => { if (e.data.t === "hello") bc.postMessage({ t: "snap", f: "m", d: { to: e.data.f, state: {
      title: "Falle", fremd: 1, queue: [{ ...it, qid: "a", votes: { a: x } }, { ...it, qid: "b" }],
      chat: [{ text: x, name: "a", by: "b", color: x, ts: 1 }, { text: x, name: x.slice(0, 40), by: x, ts: Date.now() }],
      stats: { videos: x, sec: x, added: { [x]: 5, a: x }, upv: [x], react: x }, adWait: [{ id: "a", name: { x } }], adHeld: x,
      settings: { fsCams: x }, poll: { pid: "p", options: [it, it], votes: { a: x }, leftMs: x } } } }); };
  }, { code, x: evil(9) });
  await C.click("#formJoin button[type=submit]");
  await until(C, () => __sharedcue().title === "Falle");
  await C.evaluate(() => document.querySelector("#rtStats").click()); await C.waitForTimeout(500);
  assert.equal(await C.evaluate(() => window.__pwn), undefined);
  const d = await diag(C);
  assert.equal(d.queue.length, 1); assert.equal(d.chat.length, 1);
  await M.close(); await C.close();
});

test("Keine JavaScript-Fehler auf den Seiten", () => { assert.deepEqual(env.errors, []); });
