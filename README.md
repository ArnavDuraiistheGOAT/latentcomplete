# Latent Active Focus Classifier (prototype)

On-device, privacy-first focus detection for a study timelapse app. Samples a
video once per second, extracts motion (optical flow) and posture (MediaPipe
Pose) features, and smooths a per-frame focus probability with a 2-state HMM.

![Demo of the focus classifier on synthetic data](docs/demo.gif)

## Quick start

```bash
python3 -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python main.py --mock
```

Run on your own video:

```bash
python main.py --video study.mp4 --output output_demo.mp4
```

## Files

| File | Purpose |
|------|---------|
| `config.py` | Constants: sampling interval, resize width, ROI, HMM matrix, dummy weights |
| `extractors.py` | Video sampling, Farneback optical flow, MediaPipe landmarks, desk ROI mask |
| `math_core.py` | The math: motion energy, head pose angle, emission probability, HMM step |
| `visualize.py` | Blurred 2-panel demo renderer (MP4, GIF fallback) |
| `main.py` | CLI + `--mock` mode with placeholder math |

## Website

The landing page (`docs/`) also runs the analysis in the visitor's browser using MediaPipe's web build, so no server is needed. To test locally: `python3 -m http.server -d docs` and open http://localhost:8000.

`docs/` is a static landing page. To publish it with GitHub Pages: repo **Settings → Pages → Build and deployment → Deploy from a branch**, choose `main` and the `/docs` folder, then save. Before publishing, replace `YOUR-USERNAME` in `docs/index.html` with your GitHub username (two links).

To regenerate the demo GIF: `python main.py --mock --output docs/demo.gif`

## Notes

- `mediapipe` is pinned to `<=0.10.21`: newer releases removed the legacy `mediapipe.solutions` API.
- The first run on a real video downloads MediaPipe's small pose model (needs internet once).
- `--mock` needs no video and no model download.

## Privacy

Raw frames are never written to disk or kept in a history. Demo output is
Gaussian-blurred before it is drawn.
