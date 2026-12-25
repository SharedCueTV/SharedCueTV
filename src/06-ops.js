// ---------------------------------------------------------------- Ops
function send(op) {
  op.by = me.id; op.name = me.name;
  applyOp(op, true);
  transport && transport.send("op", op);
}
function applyOp(op, local) {
  const actor = local ? "Du" : (op.name || "Jemand");
  switch (op.k) {
    case "load": {
      if (op.prev && vkey(state.video) !== op.prev) return; // jemand war schneller
      // Zwei fügen gleichzeitig das erste Video hinzu: Die kleinere qid läuft, das andere kommt in die Warteschlange.
      // Jeder Browser entscheidet damit gleich, egal in welcher Reihenfolge die Nachrichten ankommen.
      if (op.fresh && op.video && state.video) {
        const cur = state.video;
        if (vkey(cur) === vkey(op.video)) return;
        const lose = state.freshAt && now() - state.freshAt < 5000 && op.video.qid < cur.qid ? cur : op.video;
        if (!state.queue.some(q => q.qid === lose.qid)) state.queue.push(lose);
        if (lose === op.video) { bump("added", op.video.byName); showNotice(`${actor} hat „${op.video.title}“ zur Warteschlange hinzugefügt`); break; }
        showNotice(`Zwei Videos gleichzeitig – „${cur.title}“ ist jetzt in der Warteschlange`);
      }
      if (op.video) {
        ST().videos++;
        if (op.video.qid && !state.queue.some(q => q.qid === op.video.qid) && !op.prev && op.video.by === op.by) bump("added", op.video.byName);
      }
      if (bc.active && !(op.video && op.video.src === "live" && op.video.ref === me.id)) stopBroadcast(true);
      state.video = op.video;
      state.freshAt = op.fresh ? now() : 0;
      setPb(op.playing !== false, op.pos || 0, 1);
      // Gemeinsamer Start: alle laden, halten an der Startposition an und laufen erst zusammen los
      state.startHold = op.video && op.playing !== false && START_HOLD_SRCS.has(op.video.src) ? { key: vkey(op.video), pos: op.pos || 0, at: now(), ready: {} } : null;
      state.adWait = []; state.adHeld = false;
      if (player) { player.inAd = false; player.inAdSent = false; player._lt = null; player._adHits = 0; player.loadAt = now(); }
      hideUpNext();
      if (op.video && op.video.qid) state.queue = state.queue.filter(q => q.qid !== op.video.qid);
      if (!local && op.video) actorToast(`${actor} startet: ${op.video.title}`);
      break;
    }
    case "play":
      // Gemeinsamer Start nur, wenn hier noch gewartet wird – sonst hätte er z. B. eine Pause von eben überschrieben
      if (op.start && !(state.startHold && (op.v == null || state.startHold.key === op.v))) return;
      state.adHeld = false; state.startHold = null; setPb(true, op.pos); if (op.start) break; if (!local) actorToast(`${actor} hat abgespielt`); flash("play_arrow"); break;
    case "ready": { const h = state.startHold; if (h && h.key === op.v) { h.ready[op.by] = 1; h.firstAt = h.firstAt || now(); } return; }
    case "pause": state.startHold = null; setPb(false, op.pos); if (!local) actorToast(`${actor} hat pausiert`); flash("pause"); break;
    case "seek": state.startHold = null; setPb(state.pb.playing, op.pos); if (!local) actorToast(`${actor} spult zu ${fmt(op.pos)}`); break;
    case "qadd":
      if (!state.queue.some(q => q.qid === op.item.qid)) { state.queue.push(op.item); bump("added", op.item.byName); }
      if (!local) showNotice(`${actor} hat „${op.item.title}“ zur Warteschlange hinzugefügt`);
      break;
    case "qdel": state.queue = state.queue.filter(q => q.qid !== op.qid); break;
    case "qaddMany":
      for (const it of op.items || []) if (!state.queue.some(q => q.qid === it.qid)) { state.queue.push(it); bump("added", it.byName); }
      if (!local) showNotice(`${actor} hat eine Playlist mit ${(op.items || []).length} Videos hinzugefügt`);
      break;
    case "rate":
      setPb(state.pb.playing, op.pos ?? expectedPos(), clamp(+op.rate || 1, 0.25, 2));
      if (!local) actorToast(`${actor}: Geschwindigkeit ${fmtRate(RATE())}`);
      break;
    case "upnext":
      if (vkey(state.video) !== op.prev) return;
      showUpNext(op.video, op.secs || 5, op.prev);
      return;
    case "upnextCancel": hideUpNext(); if (!local) actorToast(`${actor} hat das nächste Video abgebrochen`); return;
    case "qvote": {
      const it = state.queue.find(q => q.qid === op.qid);
      if (it) {
        it.votes = it.votes || {};
        const before = it.votes[op.by] || 0;
        if (op.v) it.votes[op.by] = op.v; else delete it.votes[op.by];
        if (before !== 1 && op.v === 1) bump("upv", it.byName, 1);
        if (before === 1 && op.v !== 1) bump("upv", it.byName, -1);
        resortByVotes();
      }
      break;
    }
    case "qmove": {
      const from = state.queue.findIndex(q => q.qid === op.qid);
      if (from < 0) break;
      const [it] = state.queue.splice(from, 1);
      state.queue.splice(clamp(op.to | 0, 0, state.queue.length), 0, it);
      break;
    }
    case "ad": {
      // Jemand hat Werbung → Raum wartet an der aktuellen Stelle, bis alle durch sind
      state.adWait = (state.adWait || []).filter(x => x.id !== op.by);
      if (op.on) {
        state.adWait.push({ id: op.by, name: op.name });
        if (state.pb.playing && !state.adHeld) { setPb(false, op.pos ?? expectedPos()); state.adHeld = true; adHeldSince = now(); }
      } else releaseAdHold();
      break;
    }
    case "adClear": state.adWait = []; releaseAdHold(true); break;
    case "chat":
      state.chat.push(op.msg);
      if (state.chat.length > CHAT_MAX) state.chat.splice(0, state.chat.length - CHAT_MAX);
      if (!local && !chatActive) $("#unread").hidden = false;
      break;
    case "react": spawnEmoji(op.emoji, local ? "" : op.name); bump("react", op.name); if (statsActive) renderStats(); return;
    case "poll":
      state.poll = { pid: op.pid, options: op.options, votes: {}, by: op.by, name: op.name, endsAt: now() + (op.secs || 30) * 1000 };
      if (!local) actorToast(`${actor} startet eine Abstimmung`);
      renderPoll(); return;
    case "pollVote":
      if (!state.poll || state.poll.pid !== op.pid) return;
      state.poll.votes[op.by] = op.idx | 0;
      renderPoll(); return;
    case "pollEnd": {
      if (!state.poll || state.poll.pid !== op.pid) return;
      const po = state.poll; state.poll = null; renderPoll();
      if (op.cancel) { toast("Abstimmung abgebrochen"); return; }
      const w = po.options[op.winner]; if (!w) return;
      toast(`Gewonnen: ${w.title}`, 3500);
      if (local) send({ k: "load", video: w, pos: w.start || 0, playing: true });
      return;
    }
    case "countdown": runCountdown(local ? "Du" : op.name); return;
    case "voice": voiceSignal(op, local); return;
    case "live": liveSignal(op, local); return;
    case "fx": fxSignal(op, local); return;
    case "buf": bufInfo.set(op.by, { v: op.v, end: +op.end || 0, at: now() }); return;
    case "title": state.title = String(op.title || "").slice(0, 48) || state.title; break;
    case "settings": state.settings = { voice: op.settings.voice !== false, cam: op.settings.voice !== false && op.settings.cam !== false, fsCams: FS_MODES[op.settings.fsCams] ? op.settings.fsCams : fsMode() }; renderFsCams(); if (!local) actorToast(`${actor} hat die Raum-Einstellungen geändert`); if (!roomAllows("cam") && voice.cam) camToggle(); break;
    case "qclear": state.queue = []; if (!local) actorToast(`${actor} hat die Warteschlange geleert`); break;
  }
  renderAll();
  syncPlayer(true);
}

// Raumzustand an einen Teilnehmer schicken
const snapWait = new Map();   // id → Timer: Vertretung, falls der Leader nicht antwortet
function sendSnap(to) {
  const snap = JSON.parse(JSON.stringify(state));
  if (snap.poll) snap.poll.leftMs = Math.max(0, state.poll.endsAt - now());
  const own = player && player.ready && loadedKey === vkey(state.video) && isLeader() && !player.manual && !player.live && !player.inAd && !player.isBuffering() && Math.abs(player.time() - expectedPos()) < 3;
  snap.pb = { playing: state.pb.playing, pos: own ? player.time() : expectedPos(), at: 0, rate: RATE() };
  transport.send("snap", { to, state: snap });
}
let otherVideoSince = 0;   // seit wann der Leader ein anderes Video meldet als hier läuft
function onMessage(t, d, from) {
  if (t === "op") { if (synced && validOp(d, from)) applyOp(d, false); return; }
  if (t === "hello") {
    // Der Leader (ohne den Neuen) schickt den Raumzustand. Antwortet er nicht (Tab eingefroren, Verbindung weg,
    // steht aber noch in der Liste), springt der Nächste ein.
    const rank = people.filter(p => p.id !== from).sort((a, b) => (a.joinedAt - b.joinedAt) || (a.id < b.id ? -1 : 1)).findIndex(p => p.id === me.id);
    if (synced && rank <= 0) sendSnap(from);
    else if (synced && !snapWait.has(from)) snapWait.set(from, setTimeout(() => { snapWait.delete(from); if (room && synced) sendSnap(from); }, 400 * Math.min(rank, 5)));
    if (voice.on) transport.send("op", { k: "voice", t: "here", by: me.id, name: me.name, muted: voice.muted });
    return;
  }
  if (t === "snap") {
    if (d && d.to !== me.id) { clearTimeout(snapWait.get(d.to)); snapWait.delete(d.to); }   // schon beantwortet
    if (!d || d.to !== me.id || (synced && !refreshWanted)) return;
    const clean = cleanSnapshot(d.state);
    if (!clean) return;
    const wasRefresh = synced && refreshWanted;
    synced = true; refreshWanted = false;
    const myTitle = state.title;
    state = clean;
    state.pb.at = now();
    if (state.startHold) state.startHold.at = now();
    if (state.poll) state.poll.endsAt = now() + (state.poll.leftMs || 0);
    mergeSavedStats();
    if (wasRefresh) actorToast("Stand aktualisiert");
    if (!state.title || state.title === "Raum " + room.code) state.title = myTitle || "Raum " + room.code;
    renderAll(); syncPlayer(true);
    return;
  }
  if (t === "tick") {
    if (!synced || from === me.id || !validTick(d)) return;
    if (vkey(state.video) !== d.v) {
      // Bleibt das so (Nachricht verloren, zwei haben gleichzeitig geklickt), den Stand des Leaders holen
      if (!otherVideoSince) otherVideoSince = now();
      else if (now() - otherVideoSince > 2500) { otherVideoSince = 0; requestRefresh(); }
      return;
    }
    otherVideoSince = 0;
    const missedStart = !!state.startHold;   // der Raum läuft schon → Start-Nachricht ging verloren
    if (missedStart && now() - state.startHold.at < 1500) return;   // Takt noch von vor dem Neustart desselben Videos
    state.startHold = null;
    setPb(d.playing, d.pos, d.rate || RATE());
    if (missedStart) syncPlayer(true);       // gleich genau aufschließen, nicht nur in die Toleranz
    return;
  }
}
