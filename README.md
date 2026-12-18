# WIREJACK: SECTOR 9

Playable 100% procedural WebXR cyberpunk action vertical slice set in **The Sump**, built with Vite, TypeScript, Three.js, and Web Audio API.

- **Live HTTPS URL (Meta Quest & Desktop):** `https://itsmeseelan777.github.io/wirejack-sector-9/`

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

## Updating & Deploying

Every commit pushed to `main` automatically runs `npm test`, `npm run build`, and deploys `dist/` to GitHub Pages via `.github/workflows/deploy.yml`.

```bash
# Local desktop / USB ADB reverse dev server (http://localhost:5173)
npm run dev

# Local HTTPS dev server for Wi-Fi Meta Quest testing
npm run dev:quest

# Validate unit tests & strict TypeScript production build
npm test && npm run build
```
