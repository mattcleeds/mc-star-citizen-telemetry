# SC Telemetry MFD (Android 8.1+ Native + Full-Screen Web App / iPad PWA)

An ultra-lightweight **Situational Multi-Function Display (MFD)** and **Touch Controls Deck** for **Star Citizen's official Telemetry API** (`sc.game.telemetry.v1`, Alpha 5.0.0+).

Supports **both** workflows simultaneously:
1. **Native Android App (`app/`)** — Backwards-compatible Android 8.1+ (`minSdk = 27`, 2 GB RAM devices included) connecting directly to Star Citizen over **USB (`adb reverse`)** or **Wi-Fi** with zero PC bridge required.
2. **Full-Screen Browser / iPad PWA + Local PC Bridge (`web-bridge/`)** — Lightweight Node.js gRPC-to-WebSocket bridge that connects locally to Star Citizen (`127.0.0.1:2942`) and serves the exact same MFD + Controls interface over Wi-Fi to iPads, phones, tablets, or secondary monitors.

Both can run at the same time — Star Citizen's gRPC telemetry server accepts multiple simultaneous clients, so your older Android tablets can stay on USB while iPads or browsers connect to the Web Bridge over Wi-Fi.

## Highlights

- **Single Top Function Toggle (`MFD | CONTROLS`) — Zero Bottom Tab Switching**:
  - **MFD Mode (Fully Situationally Aware)**:
    - **Fixed Single-Line Top Player Strip**: Vector icons + figures for Health %, O2 %, Hydration %, Nutrition % (burger), Body Temp, Heart Rate BPM, aUEC balance, CrimeStat, plus Law/Armistice, Gravity, and FPS/Ping.
    - **Top-Left (40%)**: **Bio-Vitals** when On Foot / EVA / Unknown, **Core Vehicle MFD** for Pilots (Compass with top digital readout & center pointer, Speed, VSI, ASL/Radar Alt, G-Force, H2/QT/Boost gauges, Mode/Gear/VTOL/Coupled/Cruise/Speed Limiter/Lights/LAMP), **Copilot Systems & Nav MFD** for Copilot/Crew seats (Flight summary, H2/QT fuel, Quantum Drive status, full 9-bus power matrix, gear/doors/locks/lights), or **Turret Weapons & Optics MFD** for Gunner seats (Turret readiness, firing state, hardpoints list, canopy LAMP & pip/targeting settings).
    - **Top-Right (60%)**: For **Pilots**, adapts to your active **Operator Mode** (SCM Shields & Weapons/Countermeasures/Annunciators, Missile Ops, Turret Ops, NAV Quantum Drive state/destination/Spool %/Calibration %/ETA/Distance, Scanning, Mining, Salvage, Refuel). For **Copilot** (`Shields, Systems & 10-Indicator Annunciators`) and **Gunner** (`Shields, Live Threat Callouts & Host Motion`), the dedicated seat MFD remains consistent across all operator modes. Shows **Expanded Player & Suit Telemetry** when On Foot / EVA. Includes 243 offline top-down ship silhouettes.
    - **Bottom Full-Width Fixed Panel**: Active Mission / Tracked Contract (title, objective, progress, countdown timer), Location & Jurisdiction + bottom-justified 6-line Event Log, and Atmosphere & Environment (`ATMO`/`VACUUM`, `BREATHABLE`/`NO O2`, External Temp, Radiation, Performance).
  - **CONTROLS Mode**:
    - **Top Navigation Bar**: **`MAIN`** (default, situationally aware with per-mode filtering) | **`EMOTES`** (all character emotes) | **`ALL`** (complete unfiltered `ListTriggerableActions` fallback) + **`REFRESH`**.
    - **Always-Pinned Utility Bar**: **WIPE VISOR** (`visor_wipe`) is always pinned first alongside contextual quick actions (Lights/Flashlight, Ping/Helmet, Gear/Medpen, Doors, Door Locks, mobiGlas, Camera) with zero duplicates in `MAIN`.
    - **On-Foot Team Combat Mode**: Includes a 1-tap **`COMBAT`** toggle pill on foot (and auto-arms when gunfire haptics fire).
- **Interactive Demo Mode & Cycle Modes**: Tap **DEMO** and toggle **CYCLE MODES** (default 8s, configurable in settings) or use the 13-scenario Demo bar in Controls (including Copilot & Gunner seats) to preview every mode without launching Star Citizen.
- **Multi-Device Split**: Each Android tablet and each iPad/browser chooses **MFD** or **CONTROLS** independently.

## Star Citizen Setup

Launch Star Citizen and go to **Options > Comms, FOIP, VR & Head Tracking** (bottom of the list):
- Set **Game Telemetry** = **Yes**
- Set **Game Telemetry Actions** = **Yes** *(optional, required for CONTROLS mode)*
- Set **Game Telemetry Debug Info** = **Yes** *(optional, adds FPS/Server FPS/Ping/Shard)*
- Click **Game Telemetry Passphrase** to copy your passphrase.

---

## Mode 1: Native Android Tablets (USB or Wi-Fi)

- **Option A — Over USB Cable (Recommended for older Android tablets + charging)**:
  1. Keep Star Citizen's **Local Services Access** = **Local Only**.
  2. Plug your Android tablet(s) into your gaming PC with USB Debugging enabled and run:
     ```powershell
     .\scripts\sideload-and-connect.ps1
     ```
  3. On each tablet, open **SC Telemetry MFD**, tap **CONNECT**, tap **USB (127.0.0.1)**, paste the passphrase, and connect.
- **Option B — Over Wi-Fi (LAN, zero PC software required)**:
  1. In Star Citizen options, set **Local Services Access** = **External** *(trusted home network only)* and allow TCP port `2942` in Windows Firewall.
  2. In the tablet app, tap **CONNECT**, enter your PC's LAN IP (e.g. `192.168.1.50`), port `2942`, and paste the passphrase.

---

## Mode 2: iPad / Full-Screen Browser (Web App + Local PC Bridge)

Requires **Node.js** on the gaming PC (no Mac, Xcode, or Apple Developer account needed). Star Citizen can remain on **Local Services Access = Local Only**.

1. Start the **Bridge Control Center GUI** on your gaming PC (double-click `scripts\start-bridge-gui.bat` or run `.\scripts\start-bridge-gui.ps1`, which opens a frameless desktop window with connection setup, a scannable iPad QR code, a visual **Controls Screen Editor**, and a 1-click **SYNC USB** button) — or run the headless console bridge via `scripts\start-web-bridge.bat` / `.\scripts\start-web-bridge.ps1`.
   *(Pass `-AlsoConnectUsb` to also update any connected USB Android tablets if outdated, sync `controls-layout.json`, and map `adb reverse tcp:2942` in the same command, or `-Demo` to launch straight into Demo Mode. To build a standalone per-user Windows installer with Inno Setup 7 or 6, run `.\scripts\build-installer.ps1`.)*
2. Allow TCP port `8080` through Windows Firewall if prompted (Private/Home network).
3. The terminal prints your PC's LAN URL (e.g. `http://192.168.1.50:8080`).
4. **On your iPad (or phone / other tablet)**:
   - Open that URL in **Safari**.
   - Tap the **Share** button → **Add to Home Screen** → launch **SC MFD** from your Home Screen for true full-screen mode without browser bars.
   - Tap **CONNECT**, leave host as `127.0.0.1` / port `2942`, paste your Star Citizen passphrase, and tap **CONNECT** (saved automatically on the PC bridge in `web-bridge/config.json` for auto-connect on future launches).

---

## Building & Testing

```powershell
# Android: run unit tests and build debug APK
.\scripts\build-apk.ps1

# Android: sideload APK via USB and map port 2942
.\scripts\sideload-and-connect.ps1

# Web Bridge: run unit + end-to-end tests
npm --prefix web-bridge test
```

## Attribution & License Notes

- Protocol Buffer definitions in `app/src/main/proto/sc/game/telemetry/v1/` are sourced from Cloud Imperium Games' official [`cig-oss/starcitizen-sdk`](https://github.com/cig-oss/starcitizen-sdk) (Star Citizen Alpha 5.0.0, schema `sc.game.telemetry.v1`). See `THIRD_PARTY_SC_SDK_LICENSE.txt` and `THIRD_PARTY_SC_SDK_NOTICE.txt`.
- Offline top-down ship silhouettes in `app/src/main/assets/` (243 models) are sourced from [`Smiffleblurf/sc-fleet-atlas`](https://github.com/Smiffleblurf/sc-fleet-atlas), derived from public RSI Holoviewer 3D models for non-commercial fan use under Cloud Imperium Games' Fan Site Guidelines. Run `.\scripts\update-silhouettes.ps1` to refresh silhouettes when new ships are added.
