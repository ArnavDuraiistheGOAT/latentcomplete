// Runs only on the Latent session site. Passes the background script's messages to the page.
let port = null, wanted = false, timer = null;
const toPage = (msg) => window.postMessage({ source: "latent-ext", ...msg }, location.origin);

function connect() {
  if (port || !wanted) return;
  port = chrome.runtime.connect({ name: "latent" });
  port.onMessage.addListener((m) => toPage({ type: "site", host: m.host }));
  port.onDisconnect.addListener(() => { port = null; if (wanted) setTimeout(connect, 500); });
  clearInterval(timer);
  timer = setInterval(() => { try { port && port.postMessage({ ping: 1 }); } catch {} }, 20000);
}

window.addEventListener("message", (e) => {
  const m = e.data;
  if (e.source !== window || !m || m.target !== "latent-ext") return;
  if (m.type === "ping") toPage({ type: "ready" });
  if (m.type === "subscribe") { wanted = true; connect(); }
  if (m.type === "unsubscribe") { wanted = false; clearInterval(timer); if (port) port.disconnect(); port = null; }
});
toPage({ type: "ready" });
