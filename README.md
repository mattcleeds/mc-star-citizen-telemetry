# SC Telemetry MFD (Android 8.1.0+ / Galaxy Tab A 2016)

An ultra-lightweight native Android Multi-Function Display (MFD) and Touch Action Deck for **Star Citizen's official Telemetry API** (`sc.game.telemetry.v1`, Alpha 5.0.0+).

Built specifically to run smoothly on older tablets such as the **Samsung Galaxy Tab A 2016 (Android 8.1.0 / API 27, 2 GB RAM)** without Compose, Flutter, React Native, or WebView bloat.

## Highlights

- **Android 8.1.0+ Native (`minSdk = 27`)**: Classic XML layouts + zero-allocation custom `Canvas` gauges (`ShieldHullView`, `CompassHeadingView`, `GaugeBarView`).
- **Direct gRPC Connection**: Uses pure-Java `grpc-okhttp` + `protobuf-javalite` directly against Star Citizen's built-in gRPC server (`port 2942`) — no PC bridge software required.
- **5 Cockpit MFD Tabs** (adaptive Landscape 3-column & Portrait layouts, fullscreen immersive, screen kept awake):
  - **MFD (Overview)**: Compass tape, Speed/Alt/G-Force, H2/QT/Boost gauges, Shields & Hull canvas, 10-indicator flashing Annunciator panel, Quantum summary, Pilot Vitals, Location, Contract & FPS/Ping.
  - **FLIGHT**: Detailed speed, VSI, ASL & Radar altitude, G-meter, atmospheric density, landing/door state, Quantum Drive spool/calibration/ETA/distance, and full IFCS toggles.
  - **COMBAT**: Large 1/2/4-face Shield & Hull visualizer, 9-bus Power grid, Weapon preset & per-weapon readiness, Decoy/Noise countermeasures, and full Annunciator matrix.
  - **VITALS**: Health, O2, Hydration, Nutrition, Heart Rate BPM, Body/External Temp, Gravity, Pressure, Radiation, Breathable atmosphere, Location hierarchy, Jurisdiction/Armistice/CrimeStat, aUEC, Contract tracker, Events, and Game Debug performance stats.
  - **DECK**: Dynamic touch buttons populated from `ListTriggerableActions` (tap to trigger, long-press `[HOLD]` actions to send `hold_ms`).
- **Auto Mode Toggle (`AUTO: ON / OFF`)**:
  - **OFF**: Bottom tab selection stays locked on the page you pick.
  - **ON**: Automatically adapts on situation changes — **Pilot + NAV** → `FLIGHT`, **Pilot + SCM/Stealth** → `COMBAT`, **Co-Pilot / Bridge / Cockpit Crew seat** → `MFD`, **On Foot / EVA** → `VITALS`. You can still manually tap any tab at any time, and it will stay there until your mode or seat actually changes.
- **Built-in Demo Mode**: Tap **DEMO** to test every instrument, shield quadrant, annunciator flash, quantum cycle, Auto Mode seat/mode transitions, and touch button before launching Star Citizen.
- **Tablet-Friendly Frame Coalescing**: Lock-free frame coalescing with configurable UI refresh cap (default **15 FPS**) and per-tab lazy rendering so older CPUs stay cool and stutter-free.

## Star Citizen Setup

1. Launch Star Citizen and go to **Options > Comms, FOIP, VR & Head Tracking** (bottom of the list):
   - Set **Game Telemetry** = **Yes**
   - Set **Game Telemetry Actions** = **Yes** *(optional, required for the DECK tab)*
   - Set **Game Telemetry Debug Info** = **Yes** *(optional, adds FPS/Server FPS/Ping/VRAM)*
   - Click **Game Telemetry Passphrase** to copy your passphrase.
2. Choose how to connect your tablet:
   - **Option A — Over Wi-Fi (LAN)**:
     - In Star Citizen options, set **Local Services Access** = **External** *(only on your trusted home network; telemetry gRPC is unencrypted)*.
     - Allow TCP port `2942` through Windows Firewall if prompted.
     - In the tablet app, tap **CONNECT**, enter your PC's LAN IP (e.g. `192.168.1.50`), port `2942`, and paste the passphrase.
   - **Option B — Over USB Cable (Recommended for security + charging)**:
     - Keep Star Citizen's **Local Services Access** = **Local Only**.
     - Plug the Galaxy Tab A into your gaming PC with USB Debugging enabled and run:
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

Or copy `app\build\outputs\apk\debug\app-debug.apk` directly to your Galaxy Tab A and tap it in **My Files** (with *Install unknown apps* enabled).

## Attribution & License Notes

Protocol Buffer definitions in `app/src/main/proto/sc/game/telemetry/v1/` are sourced from Cloud Imperium Games' official [`cig-oss/starcitizen-sdk`](https://github.com/cig-oss/starcitizen-sdk) (Star Citizen Alpha 5.0.0, schema `sc.game.telemetry.v1`). See `THIRD_PARTY_SC_SDK_LICENSE.txt` and `THIRD_PARTY_SC_SDK_NOTICE.txt`.
