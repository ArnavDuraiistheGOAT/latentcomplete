import { CFG, motionEnergy, headAngle, emission, hmmStep } from "./math.js";

const TASKS = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.20";
const MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
const MAX_SEC = 600, W = 640, GW = 160;
const $ = (id) => document.getElementById(id);
const fileIn = $("file"), startBtn = $("start"), stopBtn = $("stop"), status = $("status"), prev = $("preview"), chart = $("chart"), summary = $("summary");
let landmarker, busy = false;

async function getLandmarker() {
  if (landmarker) return landmarker;
  const { PoseLandmarker, FilesetResolver } = await import(`${TASKS}/+esm`);
  const fileset = await FilesetResolver.forVisionTasks(`${TASKS}/wasm`);
  landmarker = await PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL }, runningMode: "IMAGE", numPoses: 1 });
  return landmarker;
}

const seek = (v, t) => new Promise((res, rej) => {
  v.onseeked = res; v.onerror = () => rej(new Error("decode")); v.currentTime = t;
});

function drawPreview(work, t, focused) {
  const tiny = drawPreview.tiny ||= document.createElement("canvas");
  tiny.width = 24; tiny.height = Math.round(24 * work.height / work.width);
  tiny.getContext("2d").drawImage(work, 0, 0, tiny.width, tiny.height); // heavy blur: 24 px wide
  prev.width = work.width; prev.height = work.height;
  const c = prev.getContext("2d"); c.imageSmoothingEnabled = true; c.imageSmoothingQuality = "high";
  c.drawImage(tiny, 0, 0, prev.width, prev.height);
  c.font = "600 18px system-ui"; c.fillStyle = "rgba(0,0,0,.6)"; c.fillRect(8, 8, 74, 28);
  c.fillStyle = "#fff"; c.fillText(`${String(Math.floor(t / 60)).padStart(2, "0")}:${String(Math.floor(t % 60)).padStart(2, "0")}`, 14, 28);
  c.fillStyle = focused ? "#2e9e4f" : "#c0392b"; c.fillRect(prev.width - 88, 8, 80, 28);
  c.fillStyle = "#fff"; c.fillText(focused ? "FOCUS" : "IDLE", prev.width - 78, 28);
}

function drawChart(recs, span) {
  const c = chart.getContext("2d"), w = chart.width, h = chart.height, m = 28;
  c.clearRect(0, 0, w, h); c.strokeStyle = "#9aa7b3"; c.lineWidth = 1; c.strokeRect(m, 8, w - m - 8, h - m - 8);
  const X = (t) => m + (t / span) * (w - m - 8), Y = (p) => 8 + (1 - p) * (h - m - 8);
  c.setLineDash([]); c.beginPath(); c.moveTo(m, Y(.5)); c.lineTo(w - 8, Y(.5)); c.globalAlpha = .3; c.stroke(); c.globalAlpha = 1;
  const line = (key, color, dash, lw) => {
    c.beginPath(); c.setLineDash(dash); c.strokeStyle = color; c.lineWidth = lw;
    recs.forEach((r, i) => i ? c.lineTo(X(r.t), Y(r[key])) : c.moveTo(X(r.t), Y(r[key]))); c.stroke();
  };
  line("raw", "#888", [6, 4], 1.5); line("smooth", "#2e9e4f", [], 2.5);
  c.setLineDash([]); c.fillStyle = "#9aa7b3"; c.font = "12px system-ui";
  c.fillText("1", 8, 16); c.fillText("0", 8, h - m); c.fillText(`${Math.round(span)} s`, w - 48, h - 8);
}

function makeStepper(lm, wd, ht) {
  const work = document.createElement("canvas"), gcan = document.createElement("canvas");
  work.width = wd; work.height = ht; gcan.width = GW; gcan.height = Math.round(GW * ht / wd);
  const wc = work.getContext("2d", { willReadFrequently: true }), gc = gcan.getContext("2d", { willReadFrequently: true });
  let belief = [.5, .5], prevGray = null;
  const push = (raw, t, away) => { belief = hmmStep(belief, [raw, 1 - raw]); return { t, raw, smooth: belief[0], away }; };
  return {
    work,
    away: (t) => { prevGray = null; return push(CFG.ABSENT, t, true); }, // same handling as "no person detected"
    frame(src, t) {
      wc.drawImage(src, 0, 0, wd, ht); gc.drawImage(src, 0, 0, gcan.width, gcan.height);
      const px = gc.getImageData(0, 0, gcan.width, gcan.height).data, gray = new Uint8Array(gcan.width * gcan.height);
      for (let i = 0; i < gray.length; i++) gray[i] = (px[4*i] * 77 + px[4*i+1] * 150 + px[4*i+2] * 29) >> 8;
      const motion = motionEnergy(prevGray, gray, gcan.width, gcan.height); prevGray = gray;
      const lms = lm.detect(work).landmarks[0];
      const raw = lms ? emission([motion, Math.abs(headAngle(lms[0], lms[11], lms[12]))]) : CFG.ABSENT;
      return push(raw, t, false);
    },
  };
}

const lock = (b) => { busy = b; fileIn.disabled = b; startBtn.disabled = b; stopBtn.hidden = !live; };
const show = (st, r, recs, span) => { if (!r.away) drawPreview(st.work, r.t, r.smooth >= CFG.THRESH); drawChart(recs, span); };
function finish(recs) {
  const f = recs.filter((r) => r.smooth >= CFG.THRESH).length, a = recs.filter((r) => r.away).length;
  summary.textContent = `${Math.round(100 * f / recs.length)}% of ${recs.length} sampled moments (one per second) were classified as focused.` +
    (a ? ` ${Math.round(100 * a / recs.length)}% of the time you were away from this tab or window.` : "");
}

async function run(file) {
  lock(true); summary.textContent = "";
  const url = URL.createObjectURL(file), v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
  try {
    status.textContent = "Loading pose model (first run downloads about 6 MB)...";
    const lm = await getLandmarker();
    await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error("decode")); });
    const dur = Math.min(v.duration, MAX_SEC);
    if (!isFinite(dur) || dur <= 0) throw new Error("decode");
    const st = makeStepper(lm, W, Math.round(W * v.videoHeight / v.videoWidth)), recs = [], span = Math.max(60, dur);
    for (let t = 0; t <= dur; t += 1) {
      await seek(v, Math.min(t, v.duration - 0.05));
      const r = st.frame(v, t); recs.push(r); show(st, r, recs, span);
      status.textContent = `Analyzing: ${Math.min(100, Math.round(100 * t / dur))}%`;
    }
    status.textContent = "Done."; finish(recs);
  } catch (e) {
    status.textContent = e.message === "decode" ? "Your browser couldn't read that video. Try an MP4 (H.264)." : `Something went wrong: ${e.message}`;
  } finally { URL.revokeObjectURL(url); lock(false); }
}

let live = null;
async function startLive() {
  if (busy) return; lock(true); summary.textContent = "";
  try {
    status.textContent = "Loading pose model (first run downloads about 6 MB)...";
    const lm = await getLandmarker();
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 } }, audio: false });
    const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.srcObject = stream; await v.play();
    const st = makeStepper(lm, W, Math.round(W * v.videoHeight / v.videoWidth)), recs = [];
    let last = performance.now(); const t0 = last;
    const tick = () => {
      const now = performance.now(), t = Math.round((now - t0) / 1000), n = Math.max(1, Math.round((now - last) / 1000)); last = now;
      const gone = document.hidden || !document.hasFocus(), missed = gone ? n : n - 1;
      // Background tabs run timers late, so fill every skipped second as "away".
      for (let i = 0; i < missed; i++) recs.push(st.away(t - missed + i));
      if (!gone) recs.push(st.frame(v, t));
      const r = recs[recs.length - 1]; show(st, r, recs, Math.max(60, t));
      status.textContent = `Live session: ${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}${gone ? " (away from this tab)" : ""}`;
    };
    live = { stream, recs, timer: setInterval(tick, 1000) };
    lock(true); status.textContent = "Live session started. Nothing is recorded or saved.";
  } catch (e) {
    status.textContent = e.name === "NotAllowedError" ? "Camera access was blocked. Allow it in your browser's address bar and try again."
      : e.name === "NotFoundError" ? "No camera found." : `Something went wrong: ${e.message}`;
    lock(false);
  }
}
function stopLive() {
  if (!live) return;
  clearInterval(live.timer); live.stream.getTracks().forEach((t) => t.stop());
  const recs = live.recs; live = null; lock(false); status.textContent = "Session ended.";
  if (recs.length) finish(recs);
}

fileIn.addEventListener("change", () => { const f = fileIn.files[0]; if (f && !busy) run(f); });
startBtn.addEventListener("click", startLive);
stopBtn.addEventListener("click", stopLive);
