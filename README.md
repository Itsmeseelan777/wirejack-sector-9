# WIREJACK: SECTOR 9

Playable 100% procedural WebXR cyberpunk action vertical slice set in **The Sump**, built with Vite, TypeScript, Three.js, and Web Audio API.

- **GitHub Pages HTTPS URL:** `https://itsmeseelan777.github.io/wirejack-sector-9/`

## Controls

### Meta Quest WebXR
- **Left Thumbstick:** Smooth locomotion
- **Right Thumbstick:** 45° snap-turn (`B` / stick click to Jump)
- **Left Trigger:** Aim & hold Mag-Grapple tether
- **Left Grip:** Project Scrap Holo-Buckler (parries plasma bolts back at attackers)
- **Right Trigger:** Fire Rail-Pistol
- **Swing Right Hand:** Momentum-scaled Plasma Cleaver slash
- **Right `A` or Wrist Flick:** Toggle Rail-Pistol / Plasma Cleaver
- **Left `X` / `Y` (or Shoot/Slash Holo Panel):** Launch Blackout Protocol / Reboot Sector 9

### Desktop Fallback
- **`WASD` / `Space`:** Move / Jump
- **`Mouse`:** Look (PointerLock or drag fallback)
- **`LMB`:** Fire Rail-Pistol / Swing Plasma Cleaver
- **`RMB`:** Hold Mag-Grapple
- **`Q`:** Toggle Tool · **`F`:** Hold Holo-Shield · **`R`:** Restart / Blackout Protocol

## Cloudflare Pages Deployment (`*.pages.dev`)

This repository includes `public/_headers` (for WebXR `xr-spatial-tracking` policy and cache control) and `base: './'` in `vite.config.ts` so it deploys cleanly on **Cloudflare Pages**:

1. In Cloudflare Dashboard, open **Workers & Pages → Create → Pages → Connect to Git**.
2. Select `Itsmeseelan777/wirejack-sector-9` (production branch `main`).
3. Set **Build command** to `npm run build` and **Build output directory** to `dist`.
4. To reroute a path (or root) on your `.pages.dev` domain to another HTTPS link, add `public/_redirects`, e.g.:
   ```text
   /play  https://itsmeseelan777.github.io/wirejack-sector-9/  302
   ```

## Updating & Local Development

Every commit pushed to `main` automatically runs `npm test`, `npm run build`, and updates GitHub Pages (and Cloudflare Pages once connected).

```bash
# Local desktop / USB ADB reverse dev server (http://localhost:5173)
npm run dev

# Local HTTPS dev server for Wi-Fi Meta Quest testing
npm run dev:quest

# Validate unit tests & strict TypeScript production build
npm test && npm run build
```
