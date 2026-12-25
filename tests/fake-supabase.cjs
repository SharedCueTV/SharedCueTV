// Nachgebauter Supabase-Realtime-Server für die Tests (ohne Netz): Beitreten, Anwesenheit, Broadcast.
// So lässt sich der echte SupabaseTransport prüfen – auch mit langsamer, abgelehnter oder abgerissener Verbindung.
// Seiten sind nach Reihenfolge des Öffnens nummeriert (0 = erste).
//   srv.onJoin = (n, i) => undefined | "error" | "ignore" | ms    n-ter Beitrittsversuch von Seite i
//   srv.drop   = (m, i) => true                                   Broadcast von Seite i verwerfen
//   srv.cut(i)                                                    Verbindung von Seite i hart trennen
async function useFakeSupabase(env) {
  const srv = { socks: new Set(), onJoin: () => undefined, drop: () => false, joins: new Map(), pages: 0, ref: 0 };
  const out = (s, topic, event, payload, ref = null) => { if (srv.socks.has(s)) s.ws.send(JSON.stringify({ topic, event, payload, ref })); };
  const room = topic => [...srv.socks].filter(s => s.topic === topic);
  const gone = s => {
    if (!s.meta) return;
    const { key, topic, meta } = s; s.meta = null; s.topic = null;
    for (const o of room(topic)) out(o, topic, "presence_diff", { joins: {}, leaves: { [key]: { metas: [meta] } } });
  };
  srv.cut = i => { for (const s of [...srv.socks]) if (s.i === i) { srv.socks.delete(s); gone(s); s.ws.close({ code: 1011 }); } };
  srv.attach = (page, i) => page.routeWebSocket(/\/realtime\/v1\/websocket/, ws => {
    const s = { ws, i, topic: null, key: "", meta: null }; srv.socks.add(s);
    ws.onClose(() => { srv.socks.delete(s); gone(s); });
    ws.onMessage(raw => {
      const { topic, event, payload: p, ref } = JSON.parse(raw);
      const ok = () => out(s, topic, "phx_reply", { status: "ok", response: {} }, ref);
      if (event === "heartbeat") return ok();
      if (event === "phx_leave") { gone(s); s.topic = null; return ok(); }
      if (event === "phx_join") {
        const n = (srv.joins.get(i) || 0) + 1; srv.joins.set(i, n);
        const how = srv.onJoin(n, i);
        if (how === "ignore") return;
        if (how === "error") return out(s, topic, "phx_reply", { status: "error", response: { reason: "Test" } }, ref);
        const go = () => { s.topic = topic; s.key = p.config.presence.key; out(s, topic, "phx_reply", { status: "ok", response: { postgres_changes: [] } }, ref);
          out(s, topic, "presence_state", Object.fromEntries(room(topic).filter(o => o.meta).map(o => [o.key, { metas: [o.meta] }]))); };
        return how ? setTimeout(go, how) : go();
      }
      if (event === "presence" && p.event === "track") {
        s.meta = { phx_ref: "r" + ++srv.ref, ...p.payload };
        for (const o of room(topic)) out(o, topic, "presence_diff", { joins: { [s.key]: { metas: [s.meta] } }, leaves: {} });
        return ok();
      }
      if (event === "presence") { gone(s); s.topic = topic; return ok(); }
      if (event === "broadcast") { if (!srv.drop(p.payload, i)) for (const o of room(topic)) if (o !== s) out(o, topic, "broadcast", p); }
    });
  });
  await env.ctx.route("**/config.js*", r => r.fulfill({ contentType: "text/javascript", body: 'window.SHAREDCUE_CONFIG = { supabaseUrl: "https://fake.supabase.test", supabaseKey: "test" };' }));
  await env.ctx.route("https://fake.supabase.test/**", r => r.abort());   // Ausweichweg über HTTP gibt es im Test nicht
  const newPage = env.newPage;
  env.newPage = async (...a) => { const p = await newPage(...a); await srv.attach(p, srv.pages++); return p; };
  return srv;
}
module.exports = { useFakeSupabase };
