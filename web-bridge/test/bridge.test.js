'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const WebSocket = require('ws');

const { createBridgeServer } = require('../server');
const { resolveAppVersion } = require('../lib/version');
const { isTabletUpdateNeeded, isSignatureMismatchError } = require('../lib/usb-sync');
const { compareSemver, createUpdateChecker } = require('../lib/update-checker');
const { generateQrSvg, encodeQrMatrix } = require('../lib/qr-svg');
const { SITUATIONS, generateControlsChecklistMarkdown } = require('../export-controls');
const logic = require('../public/controls-catalog');
const silhouettes = require('../public/silhouette-registry');
const os = require('node:os');

const ASSETS_ROOT = path.resolve(__dirname, '..', '..', 'app', 'src', 'main', 'assets');

const SAMPLE_ACTIONS = [
  { action_name: 'visor_wipe', category: 'On Foot - All', holdable: false },
  { action_name: 'pc_mobiglas', category: 'General', holdable: false },
  { action_name: 'pc_camera_toggle', category: 'Camera', holdable: false },
  { action_name: 'v_doors_toggle_all', category: 'Vehicle - Cockpit', holdable: false },
  { action_name: 'v_doors_toggle_lock_all', category: 'Vehicle - Cockpit', holdable: false },
  { action_name: 'v_lights', category: 'Vehicle - Cockpit', holdable: false },
  { action_name: 'v_toggle_night_vision', category: 'Vehicle - Cockpit', holdable: false },
  { action_name: 'v_master_mode_set_scm', category: 'Vehicle - Flight', holdable: false },
  { action_name: 'v_master_mode_set_nav', category: 'Vehicle - Flight', holdable: false },
  { action_name: 'v_quantum_drive_engage', category: 'Vehicle - Quantum', holdable: true },
  { action_name: 'v_power_toggle_weapons', category: 'Vehicle - Power', holdable: false },
  { action_name: 'v_power_toggle_shields', category: 'Vehicle - Power', holdable: false },
  { action_name: 'v_weapon_countermeasure_decoy_launch', category: 'Vehicle - Weapons', holdable: false },
  { action_name: 'v_missile_arm', category: 'Vehicle - Missiles', holdable: false },
  { action_name: 'v_mining_toggle_laser', category: 'Vehicle - Mining', holdable: false },
  { action_name: 'v_salvage_toggle_beam', category: 'Vehicle - Salvage', holdable: false },
  { action_name: 'pc_weapon_reload', category: 'On Foot - Combat', holdable: false },
  { action_name: 'emote_salute', category: 'Emotes', holdable: false },
  { action_name: 'emote_wave', category: 'Emotes', holdable: false }
];

test('SituationalContext resolves Pilot, Copilot, Gunner, Ground, GravLev, and On-Foot modes', () => {
  const cases = [
    [
      {
        actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED', crew_role: 'ACTOR_CREW_ROLE_PILOT', operator_mode: 'ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION' } },
        vehicle: { state: { type: 'VEHICLE_TYPE_SPACESHIP', master_mode: { mode: 'VEHICLE_MASTER_MODE_NAVIGATION', spooled: true } } }
      },
      'VEHICLE_MFD',
      'VEHICLE_NAV_QUANTUM'
    ],
    [
      {
        actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED', crew_role: 'ACTOR_CREW_ROLE_PILOT', operator_mode: 'ACTOR_OPERATOR_MODE_MINING' } },
        vehicle: { state: { type: 'VEHICLE_TYPE_SPACESHIP', master_mode: { mode: 'VEHICLE_MASTER_MODE_SCM', spooled: true } } }
      },
      'VEHICLE_MFD',
      'VEHICLE_MINING'
    ],
    [
      {
        actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED', crew_role: 'ACTOR_CREW_ROLE_PILOT', operator_mode: 'ACTOR_OPERATOR_MODE_SALVAGE' } },
        vehicle: { state: { type: 'VEHICLE_TYPE_SPACESHIP', master_mode: { mode: 'VEHICLE_MASTER_MODE_SCM', spooled: true } } }
      },
      'VEHICLE_MFD',
      'VEHICLE_SALVAGE'
    ],
    [
      {
        actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_ON_FOOT' } }
      },
      'VITALS',
      'ON_FOOT_EXPANDED'
    ]
  ];

  for (const [frame, expectedTopLeft, expectedTopRight] of cases) {
    const sit = logic.resolveSituational(frame, false);
    assert.equal(sit.topLeft, expectedTopLeft);
    assert.equal(sit.topRight, expectedTopRight);
  }
});

test('Copilot and Gunner seats keep dedicated MFD screens across all operator and master modes', () => {
  const opModes = [
    'ACTOR_OPERATOR_MODE_UNSPECIFIED',
    'ACTOR_OPERATOR_MODE_INACTIVE',
    'ACTOR_OPERATOR_MODE_FLIGHT',
    'ACTOR_OPERATOR_MODE_COMBAT',
    'ACTOR_OPERATOR_MODE_TURRET',
    'ACTOR_OPERATOR_MODE_MISSILE',
    'ACTOR_OPERATOR_MODE_SCANNING',
    'ACTOR_OPERATOR_MODE_MINING',
    'ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION',
    'ACTOR_OPERATOR_MODE_REFUEL',
    'ACTOR_OPERATOR_MODE_SALVAGE'
  ];
  const masterModes = [
    'VEHICLE_MASTER_MODE_UNSPECIFIED',
    'VEHICLE_MASTER_MODE_SCM',
    'VEHICLE_MASTER_MODE_NAVIGATION',
    'VEHICLE_MASTER_MODE_STEALTH'
  ];

  for (const mm of masterModes) {
    for (const op of opModes) {
      const copilotFrame = {
        actor: {
          state: {
            locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED',
            crew_role: 'ACTOR_CREW_ROLE_CREW',
            seat_name: 'Copilot Seat',
            operator_mode: op
          }
        },
        vehicle: {
          state: {
            type: 'VEHICLE_TYPE_SPACESHIP',
            master_mode: { mode: mm, spooled: true }
          }
        }
      };
      const copilotSit = logic.resolveSituational(copilotFrame, false);
      assert.equal(copilotSit.seatRole, 'COPILOT');
      assert.equal(copilotSit.topLeft, 'COPILOT_MFD');
      assert.equal(copilotSit.topRight, 'COPILOT_TACTICAL');
      assert.equal(copilotSit.situationBadge, 'SHIP • COPILOT');

      const gunnerFrame = {
        actor: {
          state: {
            locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED',
            crew_role: 'ACTOR_CREW_ROLE_GUNNER',
            seat_name: 'Top Manned Turret',
            operator_mode: op
          }
        },
        vehicle: {
          state: {
            type: 'VEHICLE_TYPE_SPACESHIP',
            master_mode: { mode: mm, spooled: true }
          }
        },
        turret: { light_amplification: true }
      };
      const gunnerSit = logic.resolveSituational(gunnerFrame, false);
      assert.equal(gunnerSit.seatRole, 'GUNNER');
      assert.equal(gunnerSit.topLeft, 'GUNNER_MFD');
      assert.equal(gunnerSit.topRight, 'GUNNER_DEFENSE');
      assert.equal(gunnerSit.situationBadge, 'SHIP • GUNNER');
    }
  }
});

test('ControlsCatalog matches Android labels, favourites deduplication, and per-mode exclusions', () => {
  const actions = SAMPLE_ACTIONS;

  assert.equal(logic.TelemetryFormatters.formatActionLabel('v_toggle_night_vision'), 'LAMP');
  assert.equal(logic.TelemetryFormatters.formatActionLabel('v_doors_toggle_all'), 'DOORS');
  assert.equal(logic.TelemetryFormatters.formatActionLabel('v_doors_toggle_lock_all'), 'DOOR LOCKS');

  const scmPinned = logic.resolvePinnedActions(actions, 'VEHICLE_SCM_COMBAT').map((p) => p.label);
  assert.equal(scmPinned[0], 'WIPE VISOR');
  assert.ok(scmPinned.includes('DOORS'));
  assert.ok(scmPinned.includes('DOOR LOCKS'));
  assert.ok(scmPinned.includes('MOBIGLAS'));
  assert.ok(scmPinned.includes('CAMERA'));

  const scmMainNames = logic.buildSections('MAIN', actions, 'VEHICLE_SCM_COMBAT')
    .flatMap((s) => s.buttons)
    .map((b) => b.actionName);

  // Zero duplicates from pinned bar
  const scmPinnedNames = new Set(logic.resolvePinnedActions(actions, 'VEHICLE_SCM_COMBAT').map((p) => p.actionName));
  for (const name of scmMainNames) {
    assert.equal(scmPinnedNames.has(name), false, `Pinned duplicate leaked into MAIN: ${name}`);
  }
  // Mode exclusions respected
  assert.equal(scmMainNames.includes('v_quantum_drive_engage'), false);
  assert.equal(scmMainNames.includes('v_missile_arm'), false);
  assert.equal(scmMainNames.includes('v_mining_toggle_laser'), false);
  assert.equal(scmMainNames.includes('v_salvage_toggle_beam'), false);
  assert.equal(scmMainNames.includes('v_master_mode_set_scm'), false);
  assert.equal(scmMainNames.includes('pc_weapon_reload'), false);

  const navMainNames = logic.buildSections('MAIN', actions, 'VEHICLE_NAV')
    .flatMap((s) => s.buttons)
    .map((b) => b.actionName);
  assert.equal(navMainNames.includes('v_master_mode_set_nav'), false);
  assert.equal(navMainNames.includes('v_power_toggle_weapons'), false);
  assert.ok(navMainNames.includes('v_quantum_drive_engage'));
});

test('export-controls generates per-situation cherry-pick markdown checklist for all situations', () => {
  const actions = SAMPLE_ACTIONS;
  const md = generateControlsChecklistMarkdown(actions, { source: 'Test' });
  assert.ok(md.includes('# Star Citizen Live Controls — Cherry-Pick Checklist'));
  assert.ok(md.includes('## 1. All Live Actions by Star Citizen Category'));
  assert.ok(md.includes('## 2. Per-Situation Controls Checklists'));
  for (const sit of SITUATIONS) {
    assert.ok(md.includes(`### ${sit.id} — `), `Missing situation section ${sit.id}`);
  }
  assert.ok(md.includes('`visor_wipe`'));
  assert.ok(md.includes('## 3. Emotes Sub-Page'));
});

test('ShipSilhouetteMatcher resolves bundled Android offline ship silhouette assets', () => {
  const indexJson = JSON.parse(fs.readFileSync(path.join(ASSETS_ROOT, 'ship_silhouette_index.json'), 'utf8').replace(/^\uFEFF/, ''));
  const entries = silhouettes.buildIndexEntries(indexJson);
  assert.ok(entries.length >= 200, `Expected >=200 bundled ship silhouettes, got ${entries.length}`);

  const hornetKey = silhouettes.findBestKey(entries, 'Anvil F7C-M Super Hornet Mk II', 'ANVL_Hornet_F7CM_Mk2');
  const prospectorKey = silhouettes.findBestKey(entries, 'MISC Prospector', 'MISC_Prospector');
  const vultureKey = silhouettes.findBestKey(entries, 'Drake Vulture', 'DRAK_Vulture');
  const emptyKey = silhouettes.findBestKey(entries, '', '');

  assert.ok(hornetKey, 'Expected match for Super Hornet Mk II');
  assert.ok(prospectorKey, 'Expected match for Prospector');
  assert.ok(vultureKey, 'Expected match for Vulture');
  assert.equal(emptyKey, null, 'Empty ship name must not match');
});

test('Custom controls layout overrides pinned, MAIN, labels, and optional COPILOT/GUNNER seats', () => {
  const actions = SAMPLE_ACTIONS;
  const customLayout = {
    schemaVersion: 1,
    updatedAt: '2026-12-26T15:00:00.000Z',
    labels: { v_lights: 'HEADLIGHTS' },
    situations: {
      VEHICLE_SCM_COMBAT: {
        enabled: true,
        pinned: ['visor_wipe', 'v_lights'],
        sections: [{ title: 'MY COMBAT', actions: ['v_weapon_countermeasure_decoy_launch', 'v_lights'] }]
      },
      VEHICLE_COPILOT: {
        enabled: true,
        pinned: ['visor_wipe', 'v_doors_toggle_lock_all'],
        sections: [{ title: 'COPILOT OPS', actions: ['v_power_toggle_shields', 'v_power_toggle_weapons'] }]
      },
      VEHICLE_GUNNER: {
        enabled: false,
        pinned: ['visor_wipe'],
        sections: []
      }
    }
  };

  // Pilot SCM uses custom SCM layout, applies label override, and deduplicates v_lights from MAIN
  const scmPinned = logic.resolvePinnedActions(actions, 'VEHICLE_SCM_COMBAT', customLayout, 'PILOT');
  assert.deepEqual(scmPinned.map((p) => p.actionName), ['visor_wipe', 'v_lights']);
  assert.equal(scmPinned[1].label, 'HEADLIGHTS');
  const scmSections = logic.buildSections('MAIN', actions, 'VEHICLE_SCM_COMBAT', customLayout, 'PILOT');
  assert.equal(scmSections.length, 1);
  assert.equal(scmSections[0].title, 'MY COMBAT');
  assert.deepEqual(scmSections[0].buttons.map((b) => b.actionName), ['v_weapon_countermeasure_decoy_launch']);

  // Copilot uses enabled VEHICLE_COPILOT override regardless of operator mode
  const cpPinned = logic.resolvePinnedActions(actions, 'VEHICLE_NAV', customLayout, 'COPILOT');
  assert.deepEqual(cpPinned.map((p) => p.actionName), ['visor_wipe', 'v_doors_toggle_lock_all']);
  const cpSections = logic.buildSections('MAIN', actions, 'VEHICLE_NAV', customLayout, 'COPILOT');
  assert.equal(cpSections[0].title, 'COPILOT OPS');
  assert.deepEqual(cpSections[0].buttons.map((b) => b.actionName), ['v_power_toggle_shields', 'v_power_toggle_weapons']);

  // Gunner override is disabled -> falls back to automatic VEHICLE_TURRET defaults
  const gnKey = logic.resolveEffectiveControlsKey('VEHICLE_TURRET', 'GUNNER', customLayout);
  assert.equal(gnKey, 'VEHICLE_TURRET');
  const gnSections = logic.buildSections('MAIN', actions, 'VEHICLE_TURRET', customLayout, 'GUNNER');
  assert.ok(gnSections.length > 0);
});

test('QR SVG generator produces valid crisp SVG for LAN URLs', () => {
  const mat = encodeQrMatrix('http://192.168.1.50:8080');
  assert.ok(mat.length >= 25);
  const svg = generateQrSvg('http://192.168.1.50:8080');
  assert.ok(svg.startsWith('<svg '));
  assert.ok(svg.includes('</svg>'));
  assert.ok(svg.includes('<path d="M'));
});

test('resolveAppVersion reads UTF-8 BOM stamped version.json in non-git installed folders (even nested inside a git repo)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-mfd-ver-test-'));
  const nestedStageDir = fs.mkdtempSync(path.join(__dirname, '.tmp-stage-ver-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'version.json'),
      '\uFEFF' + JSON.stringify({ major: 1, minor: 1, patch: 4 }),
      'utf8'
    );
    const resolved = resolveAppVersion(tmpDir);
    assert.equal(resolved.version, '1.1.4');
    assert.equal(resolved.display, 'v1.1.4');

    fs.writeFileSync(
      path.join(nestedStageDir, 'version.json'),
      JSON.stringify({ major: 1, minor: 1, patch: 1 }),
      'utf8'
    );
    const stagedResolved = resolveAppVersion(nestedStageDir);
    assert.equal(stagedResolved.version, '1.1.1');
    assert.equal(stagedResolved.display, 'v1.1.1');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(nestedStageDir, { recursive: true, force: true });
  }
});

test('GitHub Releases update checker compares semver, detects installer asset, and caches results', async () => {
  assert.ok(compareSemver('1.0.15', '1.0.9') > 0);
  assert.ok(compareSemver('1.1.0', '1.0.99') > 0);
  assert.equal(compareSemver('v1.0.14', '1.0.14'), 0);
  assert.ok(compareSemver('1.0.13', '1.0.14') < 0);

  let fetchCount = 0;
  const checker = createUpdateChecker({
    currentVersion: '1.0.14',
    fetcher: async () => {
      fetchCount++;
      return {
        notFound: false,
        release: {
          tag_name: 'v1.0.16',
          name: 'Release v1.0.16',
          html_url: 'https://github.com/mattcleeds/mc-star-citizen-telemetry/releases/tag/v1.0.16',
          body: 'New features and fixes',
          published_at: '2026-12-26T16:00:00Z',
          assets: [
            {
              name: 'SC-Telemetry-MFD-Bridge-Setup-v1.0.16.exe',
              browser_download_url: 'https://github.com/mattcleeds/mc-star-citizen-telemetry/releases/download/v1.0.16/SC-Telemetry-MFD-Bridge-Setup-v1.0.16.exe'
            }
          ]
        }
      };
    }
  });

  const first = await checker.check(false);
  assert.equal(first.status, 'update_available');
  assert.equal(first.updateAvailable, true);
  assert.equal(first.latestVersion, '1.0.16');
  assert.equal(first.installerName, 'SC-Telemetry-MFD-Bridge-Setup-v1.0.16.exe');
  assert.equal(fetchCount, 1);

  // Cached call should not hit fetcher again
  const cached = await checker.check(false);
  assert.equal(cached.latestVersion, '1.0.16');
  assert.equal(fetchCount, 1);

  // Forced call should refresh
  await checker.check(true);
  assert.equal(fetchCount, 2);

  // 404 (no releases yet) handled gracefully
  const emptyChecker = createUpdateChecker({
    currentVersion: '1.0.14',
    fetcher: async () => ({ notFound: true, release: null })
  });
  const noRel = await emptyChecker.check(true);
  assert.equal(noRel.status, 'no_releases');
  assert.equal(noRel.updateAvailable, false);
});

test('isTabletUpdateNeeded compares installed USB tablet version against bundled APK', () => {
  const target = { versionName: '1.1.5', versionCode: 10105 };
  assert.equal(isTabletUpdateNeeded({ authorized: false, installed: false }, target), false);
  assert.equal(isTabletUpdateNeeded({ authorized: true, installed: false }, target), true);
  assert.equal(isTabletUpdateNeeded({ authorized: true, installed: true, versionName: '1.1.4', versionCode: 10104 }, target), true);
  assert.equal(isTabletUpdateNeeded({ authorized: true, installed: true, versionName: '1.1.5', versionCode: 10104 }, target), true);
  assert.equal(isTabletUpdateNeeded({ authorized: true, installed: true, versionName: '1.1.5', versionCode: 10105 }, target), false);
  assert.equal(isTabletUpdateNeeded({ authorized: true, installed: true, versionName: '1.2.0', versionCode: 10200 }, target), false);
  assert.equal(isTabletUpdateNeeded({ authorized: true, installed: true, versionName: '1.0.0', versionCode: 10000 }, null), false);

  assert.equal(isSignatureMismatchError({ stdout: 'Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: signatures do not match]', stderr: '' }), true);
  assert.equal(isSignatureMismatchError({ stdout: '', stderr: 'INSTALL_PARSE_FAILED_INCONSISTENT_CERTIFICATES' }), true);
  assert.equal(isSignatureMismatchError({ stdout: 'Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]', stderr: '' }), false);
});

test('HTTP + WebSocket bridge serves PWA UI, Bridge Control Center, controls layout live sync, and frame streaming', async () => {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-mfd-bridge-test-'));
  const app = createBridgeServer({
    webPort: 0,
    noAutoConnect: true,
    disableUsbWatch: true,
    dataDir: tmpDataDir,
    updateFetcher: async () => ({
      notFound: false,
      release: {
        tag_name: 'v9.9.9',
        html_url: 'https://github.com/mattcleeds/mc-star-citizen-telemetry/releases/tag/v9.9.9',
        assets: [{ name: 'SC-Telemetry-MFD-Bridge-Setup-v9.9.9.exe', browser_download_url: 'https://example.invalid/setup.exe' }]
      }
    })
  });
  const { port } = await app.start();
  try {
    // 1. HTML + Bridge Control Center GUI + PWA manifest + shared Android silhouette assets + bridge-info + update-check
    const [htmlRes, bridgeHtmlRes, infoRes, updateRes, manifestRes, idxRes, healthRes] = await Promise.all([
      fetch(`http://127.0.0.1:${port}/`),
      fetch(`http://127.0.0.1:${port}/bridge`),
      fetch(`http://127.0.0.1:${port}/api/bridge-info`),
      fetch(`http://127.0.0.1:${port}/api/update-check`),
      fetch(`http://127.0.0.1:${port}/manifest.webmanifest`),
      fetch(`http://127.0.0.1:${port}/assets/ship_silhouette_index.json`),
      fetch(`http://127.0.0.1:${port}/api/health`)
    ]);

    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('apple-mobile-web-app-capable'));
    assert.ok(html.includes('SC Telemetry MFD'));
    assert.ok(html.includes('id="modalVersion"'));
    assert.ok(html.includes('>STATUS<'));
    assert.ok(html.includes('>SUIT &amp; EXTERNAL<'));
    assert.ok(html.includes('id="tvExpGravity"'));
    assert.ok(html.includes('id="tvExpPressure"'));
    assert.ok(html.includes('>LOCATION<'));
    assert.ok(html.includes('>JURISDICTION<'));

    const bridgeJsRes = await fetch(`http://127.0.0.1:${port}/bridge.js`);
    assert.equal(bridgeJsRes.status, 200);
    assert.equal(bridgeJsRes.headers.get('cache-control'), 'no-cache');

    assert.equal(bridgeHtmlRes.status, 200);
    const bridgeHtml = await bridgeHtmlRes.text();
    assert.ok(bridgeHtml.includes('BRIDGE CONTROL CENTER'));
    assert.ok(bridgeHtml.includes('CONTROLS EDITOR'));
    assert.ok(bridgeHtml.includes('SYNC USB'));
    assert.ok(bridgeHtml.includes('id="btnHelpGuide"'));
    assert.ok(bridgeHtml.includes('id="helpModal"'));
    assert.ok(bridgeHtml.includes('id="updateBanner"'));
    assert.ok(bridgeHtml.includes('id="btnUpdateUsbTablets"'));
    assert.ok(bridgeHtml.includes('id="btnRestartAdb"'));
    assert.ok(bridgeHtml.includes('id="btnSaveAndSync"'));
    assert.ok(!bridgeHtml.includes('id="btnSaveLive"'));
    assert.ok(!bridgeHtml.includes('id="btnSaveAndUsb"'));
    assert.ok(!bridgeHtml.includes('id="btnQuitBridge"'));
    assert.ok(bridgeHtml.includes('id="usbTargetApkBadge"'));

    // Tablet launch handshake (/api/tablet-hello) version comparison
    const [helloOldRes, helloNewRes] = await Promise.all([
      fetch(`http://127.0.0.1:${port}/api/tablet-hello`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionName: '0.1.0', versionCode: 100, transport: 'usb' })
      }),
      fetch(`http://127.0.0.1:${port}/api/tablet-hello`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionName: '99.0.0', versionCode: 990000, transport: 'usb' })
      })
    ]);
    assert.equal(helloOldRes.status, 200);
    const helloOld = await helloOldRes.json();
    assert.equal(helloOld.ok, true);
    assert.equal(helloOld.updateAvailable, true);
    assert.ok(helloOld.targetVersion);

    assert.equal(helloNewRes.status, 200);
    const helloNew = await helloNewRes.json();
    assert.equal(helloNew.ok, true);
    assert.equal(helloNew.updateAvailable, false);
    assert.equal(helloNew.updateStarted, false);

    assert.equal(updateRes.status, 200);
    const updateInfo = await updateRes.json();
    assert.equal(updateInfo.status, 'update_available');
    assert.equal(updateInfo.updateAvailable, true);
    assert.equal(updateInfo.latestVersion, '9.9.9');
    assert.equal(updateInfo.installerName, 'SC-Telemetry-MFD-Bridge-Setup-v9.9.9.exe');

    // Security checks: block cross-origin CSRF, cross-origin WebSocket hijack, and path traversal
    const [csrfRes, usbUpdateCsrfRes, restartAdbCsrfRes, helloCsrfRes, traversalRes] = await Promise.all([
      fetch(`http://127.0.0.1:${port}/api/controls-layout`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
        body: JSON.stringify({ situations: {} })
      }),
      fetch(`http://127.0.0.1:${port}/api/usb/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
        body: JSON.stringify({})
      }),
      fetch(`http://127.0.0.1:${port}/api/usb/restart-adb`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
        body: JSON.stringify({})
      }),
      fetch(`http://127.0.0.1:${port}/api/tablet-hello`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
        body: JSON.stringify({ versionName: '0.1.0', versionCode: 100 })
      }),
      fetch(`http://127.0.0.1:${port}/..%2fserver.js`)
    ]);
    assert.equal(csrfRes.status, 403);
    assert.equal(usbUpdateCsrfRes.status, 403);
    assert.equal(restartAdbCsrfRes.status, 403);
    assert.equal(helloCsrfRes.status, 403);
    assert.equal(traversalRes.status, 404);

    await new Promise((resolve, reject) => {
      const badWs = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: 'https://evil.example' } });
      badWs.on('open', () => {
        badWs.close();
        reject(new Error('Cross-origin WebSocket must be rejected'));
      });
      badWs.on('unexpected-response', (_req, res) => {
        assert.equal(res.statusCode, 401);
        resolve();
      });
      badWs.on('error', () => resolve());
    });

    assert.equal(infoRes.status, 200);
    const info = await infoRes.json();
    assert.ok(info.version && info.version.display);
    assert.ok(info.controlsLayout && info.controlsLayout.schemaVersion === 1);

    assert.equal(manifestRes.status, 200);
    const manifest = await manifestRes.json();
    assert.equal(manifest.display, 'fullscreen');

    assert.equal(idxRes.status, 200);
    const idxJson = await idxRes.json();
    assert.ok(Array.isArray(idxJson.entries) && idxJson.entries.length >= 200);

    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    const expectedVersion = resolveAppVersion();
    assert.match(expectedVersion.version, /^\d+\.\d+\.\d+$/);
    assert.equal(expectedVersion.display, `v${expectedVersion.version}`);
    assert.equal(health.version, expectedVersion.version);
    assert.equal(health.versionDisplay, expectedVersion.display);

    // 2. WebSocket handshake -> frame broadcast + live controlsLayout broadcast + disconnected triggerAction
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      let gotInit = false;
      let gotSnapshot = false;
      let gotLayoutPush = false;
      let gotActionResult = false;
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('Timed out waiting for WebSocket snapshot & live controls layout sync'));
      }, 5000);

      const maybeDone = () => {
        if (gotInit && gotSnapshot && gotLayoutPush && gotActionResult) {
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      };

      ws.on('message', async (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'init') {
          gotInit = true;
          assert.equal(msg.data.version.display, expectedVersion.display);
          // Inject a sample telemetry frame directly into the bridge to verify WebSocket broadcast
          app.bridge._ingestFrame({
            header: { sequence: 1, game_time_unix_ms: Date.now() },
            actor: {
              state: {
                player_name: 'PLAYER',
                tracked_contract: { revision: 1, details: { title: 'Test Contract', objectives_completed: 0, objectives_total: 1 } }
              }
            }
          });
        } else if (msg.type === 'snapshot' && msg.data && msg.data.frame) {
          if (!gotSnapshot) {
            gotSnapshot = true;
            assert.equal(msg.data.frame.actor.state.player_name, 'PLAYER');
            assert.ok(msg.data.cachedContract, 'Expected cached contract details');
            ws.send(JSON.stringify({ type: 'triggerAction', actionName: 'visor_wipe' }));
            // PUT custom layout via REST and verify live broadcast over WebSocket
            const putRes = await fetch(`http://127.0.0.1:${port}/api/controls-layout`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                labels: { v_lights: 'FLOODLIGHTS' },
                situations: {
                  VEHICLE_COPILOT: { enabled: true, pinned: ['visor_wipe'], sections: [] }
                }
              })
            });
            assert.equal(putRes.status, 200);
          }
        } else if (msg.type === 'controlsLayout') {
          gotLayoutPush = true;
          assert.equal(msg.data.labels.v_lights, 'FLOODLIGHTS');
          assert.equal(msg.data.situations.VEHICLE_COPILOT.enabled, true);
          maybeDone();
        } else if (msg.type === 'actionResult') {
          gotActionResult = true;
          assert.equal(msg.data.actionName, 'visor_wipe');
          assert.equal(msg.data.status, 'TRIGGER_GAME_ACTION_STATUS_FAILED');
          maybeDone();
        }
      });

      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  } finally {
    await app.close();
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
});

test('POST /api/shutdown closes server promptly even while a WebSocket client stays open', async () => {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-mfd-shutdown-test-'));
  let shutdownCalled = false;
  const app = createBridgeServer({
    webPort: 0,
    noAutoConnect: true,
    disableUsbWatch: true,
    dataDir: tmpDataDir,
    onShutdown: () => { shutdownCalled = true; }
  });
  const { port } = await app.start();
  let ws;
  let gotShutdownMsg = false;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on('message', (raw) => {
      try {
        if (JSON.parse(String(raw)).type === 'shutdown') gotShutdownMsg = true;
      } catch (_) {}
    });
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    const t0 = Date.now();
    const res = await fetch(`http://127.0.0.1:${port}/api/shutdown`, { method: 'POST' });
    assert.equal(res.status, 200);

    // Wait up to 1.5s for onShutdown to fire while ws is still open
    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 1500;
      const poll = () => {
        if (shutdownCalled) return resolve();
        if (Date.now() > deadline) return reject(new Error('onShutdown did not fire promptly with open WebSocket'));
        setTimeout(poll, 25);
      };
      poll();
    });
    assert.ok(Date.now() - t0 < 1500);
    assert.equal(gotShutdownMsg, true);
  } finally {
    if (ws) { try { ws.terminate(); } catch (_) {} }
    await app.close();
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
});

test('shutdownOnGuiClose survives quick reload (F5) and shuts down cleanly when Bridge GUI window closes', async () => {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-mfd-guiclose-test-'));
  let shutdownCalled = false;
  const app = createBridgeServer({
    webPort: 0,
    noAutoConnect: true,
    disableUsbWatch: true,
    shutdownOnGuiClose: true,
    guiCloseGraceMs: 250,
    dataDir: tmpDataDir,
    onShutdown: () => { shutdownCalled = true; }
  });
  const { port } = await app.start();
  let ipadWs;
  let guiWs1;
  let guiWs2;
  try {
    ipadWs = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    guiWs1 = new WebSocket(`ws://127.0.0.1:${port}/ws?client=bridge-gui`);
    await Promise.all([
      new Promise((resolve, reject) => { ipadWs.once('open', resolve); ipadWs.once('error', reject); }),
      new Promise((resolve, reject) => { guiWs1.once('open', resolve); guiWs1.once('error', reject); })
    ]);
    assert.equal(app.getBridgeGuiClientCount(), 1);

    // Simulate F5 reload: close guiWs1 and reconnect guiWs2 within 60ms -> must NOT shut down
    guiWs1.close();
    await new Promise((r) => setTimeout(r, 60));
    guiWs2 = new WebSocket(`ws://127.0.0.1:${port}/ws?client=bridge-gui`);
    await new Promise((resolve, reject) => { guiWs2.once('open', resolve); guiWs2.once('error', reject); });
    await new Promise((r) => setTimeout(r, 320));
    assert.equal(shutdownCalled, false, 'Quick reload must not trigger Bridge shutdown');

    // Simulate clicking window X: close guiWs2 with no reconnect -> must trigger shutdown even with iPad connected
    guiWs2.close();
    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 1500;
      const poll = () => {
        if (shutdownCalled) return resolve();
        if (Date.now() > deadline) return reject(new Error('Expected Bridge shutdown after GUI window closed'));
        setTimeout(poll, 25);
      };
      poll();
    });
    assert.equal(shutdownCalled, true);
  } finally {
    for (const sock of [ipadWs, guiWs1, guiWs2]) {
      if (sock) { try { sock.terminate(); } catch (_) {} }
    }
    await app.close();
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
});
