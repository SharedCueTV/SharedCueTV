// ---------------------------------------------------------------- Verbindung halten
function requestRefresh() {
  if (!transport || !room || people.length < 2) return;
  refreshWanted = true;
  transport.send("hello", {});
  setTimeout(() => { refreshWanted = false; }, 4000);
}
function onStatus(s) {
  if (!room) return;
  if (s === "online") {
    const again = !!offlineSince, first = !everOnline;
    offlineSince = 0; backoff = 0; everOnline = true;
    clearTimeout(reconnectT);
    setLive(true);
    if (!synced) requestSnapshot(0);   // auch, wenn erst ein späterer Versuch geklappt hat
    // Wer den Raum erstellt hat, aber erst spät hineinkam: nur nachfragen, wenn hier noch nichts drin ist
    else if (first ? now() - me.joinedAt > 2000 && !hasContent() : again) setTimeout(requestRefresh, 800);
  } else {
    setLive(false, "getrennt – verbinde neu …");
    if (!offlineSince) offlineSince = now();
    scheduleReconnect();
  }
}
const RETRY_MS = [3000, 4000, 8000, 15000, 30000, 30000];
function scheduleReconnect(delay) {
  clearTimeout(reconnectT);
  reconnectT = setTimeout(async () => {
    if (!room || !offlineSince || !transport) return;
    try { transport.leave(); await transport.connect(room.channel, me); }
    catch { backoff = Math.min(backoff + 1, 5); scheduleReconnect(); }
  }, delay ?? RETRY_MS[backoff]);
}
document.addEventListener("visibilitychange", () => {
  if (!room) return;
  if (document.hidden) { hiddenAt = now(); return; }
  if (offlineSince) scheduleReconnect(0);
  else if (hiddenAt && now() - hiddenAt > 20000) requestRefresh();
  hiddenAt = 0;
});
window.addEventListener("online", () => { if (room && offlineSince) scheduleReconnect(0); });
window.addEventListener("offline", () => { if (room) { setLive(false, "offline"); if (!offlineSince) offlineSince = now(); } });
