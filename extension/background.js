// Reports only the hostname of the active tab (or null) to connected Latent session pages. Stores nothing.
const ports = new Set();

async function report() {
  let host = null;
  try {
    const win = await chrome.windows.getLastFocused({ populate: true });
    const tab = win.focused && win.tabs.find((t) => t.active);
    if (tab && tab.url) {
      const u = new URL(tab.url);
      if (u.protocol === "http:" || u.protocol === "https:") host = u.hostname.toLowerCase();
    }
  } catch { /* no focused window */ }
  for (const p of ports) p.postMessage({ host });
}

chrome.runtime.onConnect.addListener((p) => {
  if (p.name !== "latent") return;
  ports.add(p);
  p.onMessage.addListener(() => {});            // keep-alive pings from the relay
  p.onDisconnect.addListener(() => ports.delete(p));
  report();
});
chrome.tabs.onActivated.addListener(report);
chrome.tabs.onUpdated.addListener((id, info) => { if (info.url || info.status === "complete") report(); });
chrome.windows.onFocusChanged.addListener(report);
