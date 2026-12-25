// Nachgebauter YouTube-Player für die Tests (ohne Netz). Verhalten je Seite über window.__yt einstellbar:
//   { buffer: ms bis das erste Bild da ist, ad: Sekunden Werbung davor (Status -1, Zeit läuft trotzdem weiter) }
function fakePlayerScript() {
  window.YT = { Player: class {
    constructor(id, o) {
      this.ev = o.events; this.st = -1; this.t = 0; this.at = 0; this.v = 80; this.m = false; this.run = 0;
      this.el = document.createElement("iframe");
      (typeof id === "string" ? document.getElementById(id) : id).replaceWith(this.el);
      setTimeout(() => this.ev.onReady(), 100);
    }
    set(st) { this.t = this.getCurrentTime(); this.at = Date.now(); this.st = st; this.ev.onStateChange({ data: st }); }
    playVideo() {
      if (this.st === 1 || this.st === 3 || this.inAd) return;
      if (this.loaded) return this.set(1);
      const { buffer = 200, ad = 0 } = window.__yt || {}, run = ++this.run;
      this.set(3);
      setTimeout(() => {
        if (run !== this.run) return;
        const start = () => { if (run !== this.run) return; this.inAd = false; this.loaded = true; this.t = 0; this.st = 3; this.set(1); };
        if (!ad) return start();
        this.t = 0; this.at = Date.now(); this.st = -1; this.inAd = true; setTimeout(start, ad * 1000);
      }, buffer);
    }
    pauseVideo() { if (this.st === 1) this.set(2); }
    seekTo(t) { if (!this.inAd) { this.t = t; this.at = Date.now(); } }
    loadVideoById(o) { this.loaded = this.inAd = false; this.st = -1; this.t = o.startSeconds || 0; this.playVideo(); }
    cueVideoById(o) { this.run++; this.loaded = this.inAd = false; this.st = 5; this.t = o.startSeconds || 0; }
    getCurrentTime() { return this.st === 1 || this.inAd ? this.t + (Date.now() - this.at) / 1000 : this.t; }
    getPlayerState() { return this.st; }
    getDuration() { return 600; }
    getPlaybackRate() { return 1; } setPlaybackRate() {}
    getVideoLoadedFraction() { return 0.5; }
    setVolume(v) { this.v = v; } getVolume() { return this.v; }
    mute() { this.m = true; } unMute() { this.m = false; } isMuted() { return this.m; }
    unloadModule() {}
    destroy() { this.run++; this.el.remove(); }
  } };
  window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady();
}

// Nachrichten zwischen den Tabs beeinflussen: __drop(m) → true verwirft eine eingehende Nachricht,
// __lag verzögert eingehende um x ms, __sent sammelt die gesendeten Ops.
function netShim() {
  window.__drop = () => false; window.__lag = 0; window.__sent = [];
  const Real = window.BroadcastChannel;
  window.BroadcastChannel = class extends Real {
    set onmessage(fn) {
      super.onmessage = e => {
        if (window.__drop(e.data)) return;
        if (window.__lag && e.data.t !== "_pres") setTimeout(() => fn({ data: e.data }), window.__lag); else fn({ data: e.data });
      };
    }
    postMessage(m) { if (m.t === "op") window.__sent.push({ k: m.d.k, start: !!m.d.start, at: Date.now() }); super.postMessage(m); }
  };
}

async function useFakeYouTube(env) {
  await env.ctx.addInitScript(netShim);
  await env.ctx.route("https://www.youtube.com/iframe_api", r => r.fulfill({ contentType: "text/javascript", body: `(${fakePlayerScript})()` }));
  await env.ctx.route("https://noembed.com/**", r => r.fulfill({ json: { title: decodeURIComponent(r.request().url()).slice(-11) } }));
  await env.ctx.route("https://i.ytimg.com/**", r => r.abort());
}
const addVideo = (page, id) => page.evaluate(id => { document.querySelector("#qAddInput").value = "https://youtu.be/" + id; document.querySelector("#qAdd").requestSubmit(); }, id);
const click = (page, sel) => page.evaluate(sel => document.querySelector(sel).click(), sel);

module.exports = { useFakeYouTube, addVideo, click };
