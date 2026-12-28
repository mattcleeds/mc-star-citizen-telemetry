# SC Telemetry MFD

A companion **Multi-Function Display (MFD)** and **Touch Controls Deck** for **Star Citizen** that turns iPads, Android tablets, or secondary monitors into live cockpit displays.

> **Note:** A minimum screen size of 8" is recommended.

---

## Features

- **Automatic Situational MFD** — Adapts automatically to what you are doing:
  - **Pilot Seat**: Core flight instruments (compass, speed, VSI, altitude, G-force, H2/QT/Boost gauges, mode/gear/VTOL/IFCS/lights/LAMP) paired with a live operator-mode display for **SCM Combat, Stealth, Missile Ops, Turret, NAV / Quantum Travel, Scanning, Mining, Salvage, and Refuel**, plus ground and gravlev vehicles.
  - **Copilot Seat**: Dedicated ship systems & tactical MFD (flight summary, fuel, Quantum Drive status, full 9-bus power grid, doors/locks, shields/hull, and all 10 warning annunciators) that stays consistent across all operator modes.
  - **Gunner Seat**: Dedicated manned turret MFD (turret weapon readiness, firing status, hardpoint list, canopy LAMP & pip/optics toggles, shield/hull display, live threat callouts, and host ship motion) that stays consistent across all operator modes.
  - **On Foot / EVA**: Bio-vitals, suit status, external temperature, atmosphere, radiation, aUEC, CrimeStat, and armistice/jurisdiction status.
  - **Always-Visible Telemetry**: Top player vitals strip and bottom panel with your active contract/objective & countdown timer, location/jurisdiction, event log, and environment status.
  - **Ship Silhouettes**: Built-in top-down silhouettes for 240+ ships and vehicles inside the shield/hull display.
- **Touch Controls Deck**:
  - **MAIN**, **EMOTES**, and **ALL** tabs in a clean 8-column layout with a multi-row pinned favourites bar and long-press support for holdable actions.
  - **Live Toggle Illumination & Safety Holds**: Active ON/OFF ship toggles (lights, gear, doors, power, flight assists, etc.) illuminate green automatically, important actions can be highlighted with a high-visibility amber frame, and **SELF DESTRUCT [HOLD]** requires a 1.5-second hold to prevent accidental triggers.
  - **Visual Controls Editor** (built into the PC Bridge): Manage multiple **Control Profiles** (starting from a protected **DEFAULT** profile), cherry-pick which real Star Citizen actions appear in each situation (including optional dedicated **Copilot** and **Gunner** layouts), drag and drop to organize sections, highlight important buttons, rename labels, copy individual sections between situations, and back up or restore profiles. Changes sync live to iPads/browsers and push automatically to connected USB Android tablets.
- **Multi-Device Support**: Run any mix of iPads, Android tablets, and browsers at the same time — each screen independently toggles between **MFD** and **CONTROLS**.
- **Built-in Help & Update Alerts**: The PC Bridge includes a Quick-Start Guide and automatically notifies you when a newer GitHub Release is available.

---

## Step 1: Enable Telemetry in Star Citizen

1. Launch **Star Citizen** and open **Options → Comms, FOIP, VR & Head Tracking** (near the bottom of the menu).
2. Set **Game Telemetry** to **Yes**.
3. Set **Game Telemetry Actions** to **Yes** *(required for the Touch Controls screen and Controls Editor)*.
4. Set **Game Telemetry Debug Info** to **Yes** *(optional — adds FPS, server FPS, ping, and shard name)*.
5. Leave **Local Services Access** on **Local Only** when using the PC Bridge or USB tablets.
6. Click **Game Telemetry Passphrase** to copy your passphrase.

---

## Step 2: Install & Connect

### Option A — iPad, Android Tablet, or Browser over Wi-Fi (Recommended — No App Install Needed)

> **Note:** A minimum screen size of 8" is recommended.
1. Download **`SC-Telemetry-MFD-Bridge-Setup-vX.Y.Z.exe`** from the [**Releases**](https://github.com/mattcleeds/mc-star-citizen-telemetry/releases/latest) page and run it (choose **Keep** / **Download Anyway** in your browser download screen then in Windows you may have to choose **Keep Anyway** - this is because the application is not signed).
   - Installs for your Windows user account (no administrator prompt needed).
   - If Windows SmartScreen warns about an unrecognized app, click **More info → Run anyway**.
2. Launch **SC Telemetry MFD Bridge** from the Start Menu to open the **Bridge Control Center**.
3. Paste your Star Citizen passphrase and click **CONNECT** *(leave the host and port at their defaults)*.
   - Allow the Bridge through **Windows Firewall on Private networks** if prompted so tablets on your Wi-Fi can reach it.
4. On your **iPad or Android tablet**, scan the **QR code** shown in the Bridge Control Center (or open the displayed `http://<pc-ip>:8080` address in Safari/Chrome).
   - **Full-Screen Tip**: In iPad Safari (or Android Chrome), tap **Share / Menu → Add to Home Screen**, then open **SC MFD** from your Home Screen to hide browser bars.

### Option B — Native Android App (Android 8.1+)

> **Note:** A minimum screen size of 8" is recommended.
1. **Over USB via PC Bridge (keeps tablet charged & auto-updates automatically)**:
   - Enable **USB Debugging** on the tablet, plug it into your gaming PC, and tap **Allow** on the tablet prompt.
   - Launch **SC Telemetry MFD Bridge** on your PC — it automatically installs or updates the **SC Telemetry MFD** app on every connected USB tablet (no manual APK download required) and relaunches it.
   - Open **SC Telemetry MFD** on the tablet, tap **CONNECT → USB (127.0.0.1)**, enter your Star Citizen passphrase, and tap **CONNECT**.
   - Click **SYNC USB** in the Bridge Control Center anytime to push custom Controls layouts to your USB tablets.
2. **Standalone over Wi-Fi (Optional — without running the PC Bridge)**:
   - Only needed if you want to connect an Android tablet directly to Star Citizen without the PC Bridge (for Wi-Fi with the Bridge, use **Option A** above on port `8080` instead).
   - Open the Releases page in Chrome on your tablet, scroll to Assets, and tap app-debug.apk to download it (tap Download anyway if Chrome warns about APK files).
   - Tap the downloaded file (or open it from your Downloads / My Files app) and tap Install.
   - If prompted, tap Settings → Allow from this source for Chrome/My Files, then go back and tap Install (if Google Play Protect warns about an unrecognized app, tap More details → Install anyway).
   - Open SC Telemetry MFD from your app drawer.
   - On your PC running Star Citizen allow access in Windows Firewall if prompted.
   - In the tablet app, tap **CONNECT**, enter your gaming PC's local IP address and port `2942`, enter your passphrase, and tap **CONNECT**.

---

## Customizing Your Controls Screens

1. Open the **Bridge Control Center** on your PC and connect to Star Citizen at least once so it loads and caches the game's live action list.
2. Switch to the **CONTROLS EDITOR** tab.
3. Choose a **Profile** at the top — everyone starts with the read-only **DEFAULT** profile (existing custom layouts from earlier versions are preserved as **My Controls**). Switching profiles syncs immediately to all connected tablets, and you can rename or delete custom profiles at any time.
4. Pick any situation on the left (or enable the optional **Copilot** / **Gunner** seat overrides):
   - Toggle **PIN** (top favourites bar) or **MAIN** (active section) on any action, and click **★** to highlight important buttons (such as Eject, Flight Ready, ATC, or Landing Gear).
   - Drag and drop chips to reorder actions, move them between sections, or move them to/from the favourites bar.
   - Click any label to rename it, use **Copy from…** or **Copy section from…** to reuse layouts across situations, or click **RESET TO DEFAULT** to restore a situation.
5. Click **SAVE & SYNC ALL** to save your changes (if editing **DEFAULT**, you'll be prompted for a new profile name; if editing a custom profile, you can overwrite it, save as a new profile, or cancel), live-sync all connected iPads/browsers immediately, and push to all connected USB Android tablets at once.
6. Use **BACKUP PROFILE**, **BACKUP ALL PROFILES**, and **RESTORE PROFILE** to save and restore profile backups in `Documents\My Games\SC Telemetry MFD\Backups` (single-profile and multi-profile backups are supported).

---

## License & Attribution

- This project is released under the [MIT License](LICENSE).
- Star Citizen Telemetry API schema (`sc.game.telemetry.v1`) is sourced from Cloud Imperium Games' [`cig-oss/starcitizen-sdk`](https://github.com/cig-oss/starcitizen-sdk) — see [THIRD_PARTY_SC_SDK_LICENSE.txt](THIRD_PARTY_SC_SDK_LICENSE.txt) and [THIRD_PARTY_SC_SDK_NOTICE.txt](THIRD_PARTY_SC_SDK_NOTICE.txt).
- Offline ship silhouettes are sourced from [`Smiffleblurf/sc-fleet-atlas`](https://github.com/Smiffleblurf/sc-fleet-atlas) for non-commercial fan use under Cloud Imperium Games' Fan Site Guidelines.
