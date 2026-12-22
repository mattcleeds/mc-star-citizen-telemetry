# SC Telemetry MFD (Android 8.1+ / API 27+)

An ultra-lightweight native Android **Situational Multi-Function Display (MFD)** and **Touch Controls Deck** for **Star Citizen's official Telemetry API** (`sc.game.telemetry.v1`, Alpha 5.0.0+).

Built with backwards compatibility for older Android 8.1+ tablets and phones (`minSdk = 27`, 2 GB RAM devices included) without Compose, Flutter, React Native, or WebView bloat.

## Highlights

- **Backwards-Compatible Android 8.1+ Native (`minSdk = 27`), Landscape-Locked (`sensorLandscape`)**: Classic XML layouts + zero-allocation custom `Canvas` gauges (`ShieldHullView`, `CompassHeadingView`, `GaugeBarView`) and crisp vector icons.
- **Direct gRPC Connection**: Uses pure-Java `grpc-okhttp` + `protobuf-javalite` directly against Star Citizen's built-in gRPC server (`port 2942`) — no PC bridge software required.
- **Single Top Function Toggle (`MFD | CONTROLS`) — Zero Bottom Tab Switching**:
  - **MFD Mode (Fully Situationally Aware)**:
    - **Fixed Single-Line Top Player Strip**: Vector icons + figures for Health %, O2 %, Hydration %, Nutrition %, Body Temp, Heart Rate BPM, aUEC balance, CrimeStat, plus Law/Armistice, Gravity, and FPS/Ping (or Player Handle).
    - **Top-Left 1/4**: **Bio-Vitals** when On Foot / EVA / Unknown, or **Core Vehicle MFD** (Compass, Speed, VSI, ASL/Radar Alt, G-Force, H2/QT/Boost gauges, Gear/VTOL/IFCS/Lights/Doors) when seated in a Ship, Ground, or GravLev vehicle.
    - **Top-Right 1/4**: Adapts to your active **Operator Mode** (SCM Shields & Weapons/Countermeasures/Annunciators, Missile Ops, Turret Ops, NAV Quantum Drive state/destination/Spool %/Calibration %/ETA/Distance, Scanning, Mining, Salvage, Refuel) or shows **Expanded Player & Suit Telemetry** when On Foot / EVA.
    - **Bottom Full-Width Fixed Panel**: Active Mission / Tracked Contract (title, objective, progress, countdown timer), Location & Jurisdiction/Events, and Atmosphere & Environment (`IN ATMO` / `VACUUM`, `BREATHABLE` / `NO O2`, External Temp, Radiation, Performance).
  - **CONTROLS Mode (Replacing the Deck Tab)**:
    - **Top Navigation Bar**: **`MAIN`** (default, situationally aware) | **`EMOTES`** (all character emotes) | **`ALL`** (complete unfiltered `ListTriggerableActions` fallback) + **`REFRESH`**.
    - **Always-Pinned Utility Bar**: **WIPE VISOR** (`visor_wipe`) is always pinned on every Control screen alongside high-value contextual quick actions (Flashlight/Lights, Helmet, Medpen/Ping, Gear/Doors, mobiGlas).
    - **On-Foot Team Combat Mode**: Includes a 1-tap **`COMBAT`** toggle pill on foot (and auto-arms when gunfire haptics fire) to display team combat actions and tactical hand-signal emotes.
- **Interactive Demo Mode**: Tap **DEMO** and use the Demo Scenario Bar in Controls to test Ship SCM, NAV/Quantum, Missile, Scanning, Mining, Salvage, Ground Rover, GravLev, On-Foot, EVA, and Gunfire Team Combat before launching Star Citizen.
- **Tablet-Friendly Frame Coalescing**: Lock-free frame coalescing with configurable UI refresh cap (default **15 FPS**).

## Star Citizen Setup

1. Launch Star Citizen and go to **Options > Comms, FOIP, VR & Head Tracking** (bottom of the list):
   - Set **Game Telemetry** = **Yes**
   - Set **Game Telemetry Actions** = **Yes** *(optional, required for CONTROLS mode)*
   - Set **Game Telemetry Debug Info** = **Yes** *(optional, adds FPS/Server FPS/Ping/Shard)*
   - Click **Game Telemetry Passphrase** to copy your passphrase.
2. Choose how to connect your tablet:
   - **Option A — Over Wi-Fi (LAN)**:
     - In Star Citizen options, set **Local Services Access** = **External** *(only on your trusted home network; telemetry gRPC is unencrypted)*.
     - Allow TCP port `2942` through Windows Firewall if prompted.
     - In the tablet app, tap **CONNECT**, enter your PC's LAN IP (e.g. `192.168.1.50`), port `2942`, and paste the passphrase.
   - **Option B — Over USB Cable (Recommended for security + charging)**:
     - Keep Star Citizen's **Local Services Access** = **Local Only**.
     - Plug your Android tablet into your gaming PC with USB Debugging enabled and run:
       ```powershell
       .\scripts\sideload-and-connect.ps1
       ```
     - In the tablet app, tap **CONNECT**, tap **USB (127.0.0.1)**, paste the passphrase, and connect.

## Building & Sideloading

```powershell
# Run unit tests and build debug APK
.\scripts\build-apk.ps1

# Sideload APK via USB and map port 2942
.\scripts\sideload-and-connect.ps1
```

Or copy `app\build\outputs\apk\debug\app-debug.apk` directly to your Android device and tap it in **My Files** (with *Install unknown apps* enabled).

## Attribution & License Notes

- Protocol Buffer definitions in `app/src/main/proto/sc/game/telemetry/v1/` are sourced from Cloud Imperium Games' official [`cig-oss/starcitizen-sdk`](https://github.com/cig-oss/starcitizen-sdk) (Star Citizen Alpha 5.0.0, schema `sc.game.telemetry.v1`). See `THIRD_PARTY_SC_SDK_LICENSE.txt` and `THIRD_PARTY_SC_SDK_NOTICE.txt`.
- Offline top-down ship silhouettes in `app/src/main/assets/` (243 models) are sourced from [`Smiffleblurf/sc-fleet-atlas`](https://github.com/Smiffleblurf/sc-fleet-atlas), derived from public RSI Holoviewer 3D models for non-commercial fan use under Cloud Imperium Games' Fan Site Guidelines. Run `.\scripts\update-silhouettes.ps1` to refresh silhouettes when new ships are added.
