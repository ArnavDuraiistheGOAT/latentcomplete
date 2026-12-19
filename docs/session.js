import { CFG, motionEnergy, headAngle, emission } from "./math.js";

const TASKS = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.20";
const MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
const HZ = 10, DT = 1 / HZ, GW = 160, LAPSE_EVERY = 3, LAPSE_FPS = 12, MIN_RUN = 5, MAX_CLIP = 30, MAX_CLIPS = 8;
const el = Object.fromEntries(["start", "stop", "status", "stage", "live", "clock", "badge", "livechart", "report", "pct", "stats", "chart", "clips", "lapse", "lapselabel", "replay", "again"].map((i) => [i, document.getElementById(i)]));
const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
let landmarker, sess = null, urls = [], lapseRun = 0;

// The HMM matrix in config is "per second". Rescale it to any step length dt (2-state closed form),
// and temper each observation by dt so 10 samples/second don't count as 10x the evidence.
const A = CFG.T[0][1], B = CFG.T[1][0], LAM = 1 - A - B, PI = [B / (A + B), A / (A + B)];
function step(b, raw, dt) {
  const l = Math.pow(LAM, dt);
  const p0 = b[0] * (PI[0] + l * PI[1]) + b[1] * (PI[0] - l * PI[0]);
  const p1 = b[0] * (PI[1] - l * PI[1]) + b[1] * (PI[1] + l * PI[0]);
  const q0 = p0 * Math.pow(raw, dt), q1 = p1 * Math.pow(1 - raw, dt), s = q0 + q1;
  return [q0 / s, q1 / s];
}

async function getLandmarker() {
  if (landmarker) return landmarker;
  const { PoseLandmarker, FilesetResolver } = await import(`${TASKS}/+esm`);
  const fileset = await FilesetResolver.forVisionTasks(`${TASKS}/wasm`);
  const make = (delegate) => PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: "VIDEO", numPoses: 1 });
  try { landmarker = await make("GPU"); } catch { landmarker = await make("CPU"); }
  return landmarker;
}

function drawChart(c, recs, t0, t1) {
  const x = c.getContext("2d"), w = c.width, h = c.height, L = 40, P = 12, bh = h - 2 * P - 16, span = Math.max(1, t1 - t0);
  const css = getComputedStyle(document.documentElement), muted = css.getPropertyValue("--muted").trim(), line = css.getPropertyValue("--line").trim();
  const X = (t) => L + ((t - t0) / span) * (w - L - P), Y = (p) => P + (1 - p) * bh;
  const vis = recs.filter((r) => r.t >= t0), k = Math.max(1, Math.floor(vis.length / w));
  x.clearRect(0, 0, w, h); x.setLineDash([]);
  x.fillStyle = "rgba(192,57,43,.16)";           // shade stretches classified as not focused
  let s = null;
  vis.forEach((r, i) => {
    const bad = r.smooth < CFG.THRESH;
    if (bad && s === null) s = r.t;
    if ((!bad || i === vis.length - 1) && s !== null) { x.fillRect(X(s), P, Math.max(1, X(r.t) - X(s)), bh); s = null; }
  });
  x.strokeStyle = line; x.lineWidth = 1; x.strokeRect(L, P, w - L - P, bh);
  x.beginPath(); x.moveTo(L, Y(.5)); x.lineTo(w - P, Y(.5)); x.stroke();
  const poly = (key, color, dash, lw) => {
    x.beginPath(); x.setLineDash(dash); x.strokeStyle = color; x.lineWidth = lw;
    vis.forEach((r, i) => { if (i % k === 0) (i ? x.lineTo : x.moveTo).call(x, X(r.t), Y(r[key])); }); x.stroke();
  };
  poly("raw", "#8a96a2", [6, 4], 1.5); poly("smooth", "#2e9e4f", [], 3);
  x.setLineDash([]); x.fillStyle = muted; x.font = "14px system-ui";
  x.fillText("100%", 2, P + 10); x.fillText("0%", 12, P + bh); x.fillText(fmt(t0), L, h - 2); x.fillText(fmt(t1), w - 48, h - 2);
}

function clearReport() {
  lapseRun++; urls.forEach(URL.revokeObjectURL); urls = [];
  el.report.hidden = true; el.clips.replaceChildren(); el.status.textContent = "";
}

async function start() {
  if (sess) return;
  el.start.disabled = true; clearReport();
  let stream;
  try {
    if (typeof MediaRecorder === "undefined") throw Object.assign(new Error("This browser can't record video."), { name: "Unsupported" });
    el.status.textContent = "Loading pose model (first run downloads about 6 MB)...";
    const lm = await getLandmarker();
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 960 }, frameRate: { ideal: 30 } }, audio: false });
    el.live.srcObject = stream; await el.live.play();
    const vw = el.live.videoWidth, vh = el.live.videoHeight, gh = Math.round(GW * vh / vw);
    const gc = Object.assign(document.createElement("canvas"), { width: GW, height: gh }).getContext("2d", { willReadFrequently: true });
    const sc = Object.assign(document.createElement("canvas"), { width: 640, height: Math.round(640 * vh / vw) }).getContext("2d");
    const mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"].find((m) => MediaRecorder.isTypeSupported(m));
    const chunks = [], rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_200_000 });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const now = performance.now();
    sess = { lm, stream, rec, chunks, mime, gc, sc, gh, recs: [], stills: [], ring: [], belief: [.5, .5], t0: now, lastT: 0, hiddenAt: null, nextLapse: 0, n: 0 };
    rec.start(2000);
    el.stage.hidden = false; el.livechart.hidden = false; el.stop.hidden = false; el.status.textContent = "Session running. Nothing is uploaded.";
    document.addEventListener("visibilitychange", onVis);
    sess.raf = requestAnimationFrame(loop);
  } catch (e) {
    stream?.getTracks().forEach((t) => t.stop());
    el.status.textContent = e.name === "NotAllowedError" ? "Camera access was blocked. Allow it in your browser's address bar and try again."
      : e.name === "NotFoundError" ? "No camera found." : `Something went wrong: ${e.message}`;
    el.start.disabled = false;
  }
}

function loop(ts) {
  if (!sess) return;
  sess.raf = requestAnimationFrame(loop);
  const t = (ts - sess.t0) / 1000;
  if (document.hidden || t - sess.lastT < DT - 0.005) return;
  sample(t, !document.hasFocus());
}

function sample(t, away) {
  const S = sess; let raw = CFG.ABSENT;
  if (away) S.ring.length = 0;                     // switched windows: counts as idle, same as "no person"
  else {
    S.gc.drawImage(el.live, 0, 0, GW, S.gh);
    const px = S.gc.getImageData(0, 0, GW, S.gh).data, gray = new Uint8Array(GW * S.gh);
    for (let i = 0; i < gray.length; i++) gray[i] = (px[4 * i] * 77 + px[4 * i + 1] * 150 + px[4 * i + 2] * 29) >> 8;
    S.ring.push(gray); if (S.ring.length > HZ + 1) S.ring.shift();
    const motion = S.ring.length > HZ ? motionEnergy(S.ring[0], gray, GW, S.gh) : 0; // vs. ~1 s ago, like the 1 fps version
    const lms = S.lm.detectForVideo(el.live, Math.round(t * 1000)).landmarks[0];
    raw = lms ? emission([motion, Math.abs(headAngle(lms[0], lms[11], lms[12]))]) : CFG.ABSENT;
  }
  const dt = Math.max(0.001, t - S.lastT); S.lastT = t;
  S.belief = step(S.belief, raw, dt);
  const r = { t, dt, raw, smooth: S.belief[0], away }; S.recs.push(r);
  const ok = r.smooth >= CFG.THRESH;
  el.badge.textContent = ok ? "FOCUS" : "IDLE"; el.badge.classList.toggle("on", ok); el.clock.textContent = fmt(t);
  if (++S.n % 5 === 0) drawChart(el.livechart, S.recs, Math.max(0, t - 60), Math.max(60, t));
  if (t >= S.nextLapse) {                          // one still every few seconds for the time lapse
    S.nextLapse += LAPSE_EVERY; S.sc.drawImage(el.live, 0, 0, S.sc.canvas.width, S.sc.canvas.height);
    S.sc.canvas.toBlob((b) => b && S.stills.push({ t, b }), "image/jpeg", 0.8);
  }
}

function onVis() {                                  // background tabs don't run animation frames: fill the gap as "away"
  if (!sess) return;
  if (document.hidden) { sess.hiddenAt = sess.lastT; return; }
  if (sess.hiddenAt === null) return;
  const to = (performance.now() - sess.t0) / 1000;
  for (let u = sess.hiddenAt + DT; u <= to; u += DT) {
    sess.lastT = u; sess.belief = step(sess.belief, CFG.ABSENT, DT);
    sess.recs.push({ t: u, dt: DT, raw: CFG.ABSENT, smooth: sess.belief[0], away: true });
  }
  sess.ring.length = 0; sess.hiddenAt = null;
}

async function stop() {
  const S = sess; if (!S) return;
  sess = null; cancelAnimationFrame(S.raf); document.removeEventListener("visibilitychange", onVis);
  el.stop.hidden = true; el.status.textContent = "Wrapping up...";
  const stopped = new Promise((res) => (S.rec.onstop = res)); S.rec.stop(); await stopped;
  S.stream.getTracks().forEach((t) => t.stop()); el.live.srcObject = null;
  el.stage.hidden = true; el.livechart.hidden = true; el.start.disabled = false;
  if (S.recs.length < 30) { el.status.textContent = "That session was too short to analyze. Try at least ten seconds."; return; }
  const url = URL.createObjectURL(new Blob(S.chunks, { type: S.mime.split(";")[0] })); urls.push(url);
  el.status.textContent = ""; report(S, url);
}

function episodes(recs, total) {
  const runs = []; let s = null;
  for (const r of recs) {
    const bad = r.smooth < CFG.THRESH;
    if (bad && s === null) s = r.t - r.dt;
    if (!bad && s !== null) { runs.push([s, r.t - r.dt]); s = null; }
  }
  if (s !== null) runs.push([s, total]);
  const merged = [];
  for (const r of runs) { const l = merged[merged.length - 1]; if (l && r[0] - l[1] < 3) l[1] = r[1]; else merged.push([...r]); }
  return merged.filter((r) => r[1] - r[0] >= MIN_RUN);
}

function addClip(url, a, b) {
  const fig = document.createElement("figure"), v = document.createElement("video");
  v.controls = true; v.playsInline = true; v.preload = "metadata"; v.src = url;
  v.addEventListener("loadedmetadata", () => {     // MediaRecorder files often report an infinite duration until forced to seek
    if (v.duration === Infinity) { v.currentTime = 1e101; v.addEventListener("timeupdate", () => (v.currentTime = a), { once: true }); }
    else v.currentTime = a;
  }, { once: true });
  v.addEventListener("timeupdate", () => { if (v.currentTime >= b) { v.pause(); v.currentTime = a; } });
  const cap = document.createElement("figcaption"); cap.textContent = `${fmt(a)} to ${fmt(b)} (${Math.round(b - a)} s)`;
  fig.append(v, cap); el.clips.append(fig);
}

function report(S, url) {
  const recs = S.recs, sum = (f) => recs.reduce((a, r) => a + (f(r) ? r.dt : 0), 0);
  const total = sum(() => true), focused = sum((r) => r.smooth >= CFG.THRESH), away = sum((r) => r.away);
  el.pct.textContent = `${Math.round(100 * focused / total)}%`;
  el.stats.innerHTML = `<div><strong>${fmt(total)}</strong><br><span class="muted">session length</span></div>` +
    `<div><strong>${fmt(focused)}</strong><br><span class="muted">focused</span></div>` +
    `<div><strong>${fmt(away)}</strong><br><span class="muted">away from this tab or window</span></div>`;
  el.report.hidden = false; drawChart(el.chart, recs, 0, total);

  const all = episodes(recs, total).map(([s, e]) => [Math.max(0, s - 2), Math.min(total, e + 2, s + MAX_CLIP)]);
  const top = all.map((c, i) => [c, i]).sort((p, q) => (q[0][1] - q[0][0]) - (p[0][1] - p[0][0])).slice(0, MAX_CLIPS).map(([c]) => c).sort((p, q) => p[0] - q[0]);
  if (!top.length) el.clips.textContent = "No stretch of 5 seconds or more was classified as unfocused.";
  else {
    if (all.length > top.length) el.clips.insertAdjacentHTML("beforebegin", `<p class="muted">Showing the ${top.length} longest of ${all.length} moments.</p>`);
    top.forEach(([a, b]) => addClip(url, a, b));
  }
  const stills = S.stills.sort((p, q) => p.t - q.t);
  if (stills.length) playLapse(stills, recs, total); else el.lapselabel.textContent = "Session too short for a time lapse.";
  el.replay.onclick = () => playLapse(stills, recs, total);
  el.report.scrollIntoView({ behavior: "smooth" });
}

async function playLapse(stills, recs, total) {
  const run = ++lapseRun, c = el.lapse.getContext("2d"); let k = 0;
  for (const { t, b } of stills) {
    if (run !== lapseRun) return;
    const bmp = await createImageBitmap(b);
    if (el.lapse.width !== bmp.width) { el.lapse.width = bmp.width; el.lapse.height = bmp.height; }
    c.drawImage(bmp, 0, 0); bmp.close();
    while (k < recs.length - 1 && recs[k].t < t) k++;
    c.fillStyle = recs[k].smooth >= CFG.THRESH ? "#2e9e4f" : "#c0392b"; c.fillRect(0, 0, el.lapse.width, 8);
    el.lapselabel.textContent = `${fmt(t)} of ${fmt(total)}`;
    await new Promise((r) => setTimeout(r, 1000 / LAPSE_FPS));
  }
}

el.start.addEventListener("click", start);
el.stop.addEventListener("click", stop);
el.again.addEventListener("click", () => { clearReport(); window.scrollTo({ top: 0, behavior: "smooth" }); });
