# Latent Focus extension (optional)

A web page cannot see which sites you visit in other tabs. This small extension reports the
**domain of your active tab** to the Latent study session page so your block list can work.

- Works in Chrome, Edge and Brave. Not packaged for the Chrome Web Store.
- It asks for the "tabs" permission, which Chrome describes as "read your browsing history".
  It only reads the active tab's domain, sends it to the session page on this site, and stores nothing.
  The page checks it against your block list and discards domains that aren't on it.

## Install

1. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
2. Click **Load unpacked** and choose this `extension` folder.
3. Reload the session page. It should say "Site tracking: connected".

## If your site isn't on github.io

Edit `matches` in `manifest.json` to your site's address (for example `https://yourdomain.com/*`),
then click the reload icon for the extension on `chrome://extensions`.
