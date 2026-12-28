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
const {
  sanitizeBackupLabel,
  buildBackupFilename,
  resolveSafeBackupPath,
  saveBackup,
  saveProfileBackup,
  saveAllProfilesBackup,
  listBackups,
  readBackupRaw,
  deleteBackup
} = require('../lib/controls-backup');
const {
  DEFAULT_PROFILE_NAME,
  MIGRATED_PROFILE_NAME,
  loadDefaultControlsLayout,
  loadProfilesStore,
  saveProfile,
  selectProfile,
  renameProfile,
  deleteProfile
} = require('../lib/controls-profiles');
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
    ],
    [
      {
        // Seat enter/exit animation: SEATED with transient MINING operator_mode and no vehicle attached yet
        actor: {
          state: {
            locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED',
            seat_name: 'Pilot_Seat',
            operator_mode: 'ACTOR_OPERATOR_MODE_MINING'
          }
        }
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

  const scmPinnedSpecs = logic.resolvePinnedActions(actions, 'VEHICLE_SCM_COMBAT');
  const scmPinned = scmPinnedSpecs.map((p) => p.label);
  assert.ok(!scmPinned.includes('WIPE VISOR'));
  assert.ok(scmPinned.includes('DOORS'));
  assert.ok(scmPinned.includes('DOOR LOCKS'));
  assert.ok(scmPinned.includes('MOBIGLAS'));
  assert.ok(scmPinned.includes('CAMERA'));

  const onFootPinnedSpecs = logic.resolvePinnedActions(actions, 'ON_FOOT_EXPLORE');
  const wipeSpec = onFootPinnedSpecs.find((p) => p.actionName === 'visor_wipe');
  assert.ok(wipeSpec);
  assert.equal(wipeSpec.highlighted, false);
  assert.equal(logic.resolvePinnedActions([], 'VEHICLE_SCM_COMBAT').length, 0);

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
  const tmpBackupsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-mfd-backups-test-'));
  const app = createBridgeServer({
    webPort: 0,
    noAutoConnect: true,
    disableUsbWatch: true,
    dataDir: tmpDataDir,
    backupsDir: tmpBackupsDir,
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
    assert.ok(bridgeHtml.includes('id="selProfile"'));
    assert.ok(bridgeHtml.includes('id="btnRenameProfile"'));
    assert.ok(bridgeHtml.includes('id="btnDeleteProfile"'));
    assert.ok(bridgeHtml.includes('id="btnBackupProfile"'));
    assert.ok(bridgeHtml.includes('id="btnBackupAllProfiles"'));
    assert.ok(bridgeHtml.includes('id="btnRestoreProfile"'));
    assert.ok(bridgeHtml.includes('id="profileActionModal"'));
    assert.ok(bridgeHtml.includes('id="backupModal"'));
    assert.ok(bridgeHtml.includes('id="restoreModal"'));
    assert.ok(bridgeHtml.includes('id="restoreMultiPickStep"'));
    assert.ok(bridgeHtml.includes('id="selCopySectionFrom"'));
    assert.ok(bridgeHtml.includes('id="importErrorBanner"'));
    assert.ok(!bridgeHtml.includes('id="btnExportJson"'));
    assert.ok(!bridgeHtml.includes('id="btnImportJson"'));
    assert.ok(!bridgeHtml.includes('id="btnBackupControls"'));
    assert.ok(!bridgeHtml.includes('id="btnRestoreControls"'));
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
    const [csrfRes, usbUpdateCsrfRes, restartAdbCsrfRes, helloCsrfRes, backupPostCsrfRes, backupDelCsrfRes, backupTraversalRes, traversalRes] = await Promise.all([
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
      fetch(`http://127.0.0.1:${port}/api/controls-backups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
        body: JSON.stringify({ layout: { situations: {} }, label: 'evil' })
      }),
      fetch(`http://127.0.0.1:${port}/api/controls-backups?name=foo.json`, {
        method: 'DELETE',
        headers: { Origin: 'https://evil.example' }
      }),
      fetch(`http://127.0.0.1:${port}/api/controls-backups/read?name=..%2Fconfig.json`),
      fetch(`http://127.0.0.1:${port}/..%2fserver.js`)
    ]);
    assert.equal(csrfRes.status, 403);
    assert.equal(usbUpdateCsrfRes.status, 403);
    assert.equal(restartAdbCsrfRes.status, 403);
    assert.equal(helloCsrfRes.status, 403);
    assert.equal(backupPostCsrfRes.status, 403);
    assert.equal(backupDelCsrfRes.status, 403);
    assert.equal(backupTraversalRes.status, 404);
    assert.equal(traversalRes.status, 404);

    // Controls backup CRUD over local API (single profile + all profiles)
    const profSaveRes = await fetch(`http://127.0.0.1:${port}/api/controls-profiles/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Combat Rig',
        overwrite: false,
        layout: {
          schemaVersion: 1,
          labels: { v_lights: 'LIGHTS' },
          important: ['v_eject', 'v_flightready'],
          situations: { VEHICLE_SCM_COMBAT: { enabled: true, pinned: ['visor_wipe'], sections: [] } }
        }
      })
    });
    assert.equal(profSaveRes.status, 200);
    const profSaved = await profSaveRes.json();
    assert.equal(profSaved.activeProfile, 'Combat Rig');

    // Duplicate name (case-insensitive) without overwrite must return 409 conflict
    const profDupRes = await fetch(`http://127.0.0.1:${port}/api/controls-profiles/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'combat rig', overwrite: false, layout: { situations: {} } })
    });
    assert.equal(profDupRes.status, 409);

    // Overwriting DEFAULT must be rejected with 400
    const profDefRes = await fetch(`http://127.0.0.1:${port}/api/controls-profiles/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'default', overwrite: true, layout: { situations: {} } })
    });
    assert.equal(profDefRes.status, 400);

    const saveBkRes = await fetch(`http://127.0.0.1:${port}/api/controls-backups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'single',
        profileName: 'Combat Rig',
        label: 'before missile tweaks!',
        layout: {
          schemaVersion: 1,
          labels: { v_lights: 'LIGHTS' },
          important: ['v_eject', 'v_flightready'],
          situations: { VEHICLE_SCM_COMBAT: { enabled: true, pinned: ['visor_wipe'], sections: [] } }
        }
      })
    });
    assert.equal(saveBkRes.status, 200);
    const savedBk = await saveBkRes.json();
    assert.equal(savedBk.ok, true);
    assert.ok(savedBk.filename.includes('_before-missile-tweaks.json'));

    const saveAllBkRes = await fetch(`http://127.0.0.1:${port}/api/controls-backups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'all', label: 'full-set' })
    });
    assert.equal(saveAllBkRes.status, 200);
    const savedAllBk = await saveAllBkRes.json();
    assert.equal(savedAllBk.summary.kind, 'multi');
    assert.deepEqual(savedAllBk.summary.profileNames, ['Combat Rig']);

    const listBkRes = await fetch(`http://127.0.0.1:${port}/api/controls-backups`);
    const listedBk = await listBkRes.json();
    assert.equal(listedBk.ok, true);
    assert.equal(listedBk.backups.length, 2);

    const readBkRes = await fetch(`http://127.0.0.1:${port}/api/controls-backups/read?name=${encodeURIComponent(savedBk.filename)}`);
    const readBk = await readBkRes.json();
    assert.equal(readBk.ok, true);
    assert.ok(readBk.rawText.includes('VEHICLE_SCM_COMBAT'));
    const parsedSingle = logic.parseAndValidateBackupImport(readBk.rawText, savedBk.filename);
    assert.equal(parsedSingle.ok, true);
    assert.equal(parsedSingle.kind, 'single');
    assert.equal(parsedSingle.profileName, 'Combat Rig');

    const readAllRes = await fetch(`http://127.0.0.1:${port}/api/controls-backups/read?name=${encodeURIComponent(savedAllBk.filename)}`);
    const readAll = await readAllRes.json();
    const parsedMulti = logic.parseAndValidateBackupImport(readAll.rawText, savedAllBk.filename);
    assert.equal(parsedMulti.ok, true);
    assert.equal(parsedMulti.kind, 'multi');
    assert.equal(parsedMulti.profiles.length, 1);
    assert.equal(parsedMulti.profiles[0].name, 'Combat Rig');

    const delBkRes = await fetch(`http://127.0.0.1:${port}/api/controls-backups?name=${encodeURIComponent(savedBk.filename)}`, {
      method: 'DELETE'
    });
    assert.equal(delBkRes.status, 200);
    const delAllRes = await fetch(`http://127.0.0.1:${port}/api/controls-backups?name=${encodeURIComponent(savedAllBk.filename)}`, {
      method: 'DELETE'
    });
    assert.equal(delAllRes.status, 200);
    const afterDel = await (await fetch(`http://127.0.0.1:${port}/api/controls-backups`)).json();
    assert.equal(afterDel.backups.length, 0);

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
                important: ['v_eject', 'v_flightready'],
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
          assert.deepEqual(msg.data.important, ['v_eject', 'v_flightready']);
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
    fs.rmSync(tmpBackupsDir, { recursive: true, force: true });
  }
});

test('controls-backup helpers sanitize labels, block path traversal, deduplicate same-second names, and summarize files', () => {
  assert.equal(sanitizeBackupLabel('  Before Missile / Ops!!  '), 'Before-Missile-Ops');
  assert.equal(sanitizeBackupLabel('../../../etc/passwd'), 'etc-passwd');
  const d = new Date(2026, 11, 27, 21, 30, 5);
  assert.equal(buildBackupFilename('', d), 'controls-backup-2026-12-27_21-30-05.json');
  assert.equal(buildBackupFilename('pre-restore', d), 'controls-backup-2026-12-27_21-30-05_pre-restore.json');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-mfd-bk-unit-'));
  try {
    assert.equal(resolveSafeBackupPath(tmpDir, '../secret.json'), null);
    assert.equal(resolveSafeBackupPath(tmpDir, 'sub/file.json'), null);
    assert.equal(resolveSafeBackupPath(tmpDir, 'notes.txt'), null);
    assert.ok(resolveSafeBackupPath(tmpDir, 'controls-backup.json'));

    const layout = {
      schemaVersion: 1,
      labels: { v_lights: 'LIGHTS', v_eject: 'EJECT' },
      important: ['v_eject', 'v_flightready', 'v_atc_request'],
      situations: {
        VEHICLE_SCM_COMBAT: { enabled: true, pinned: ['visor_wipe'], sections: [] },
        VEHICLE_MISSILE: { enabled: true, pinned: ['visor_wipe'], sections: [] }
      }
    };
    const first = saveBackup(tmpDir, layout, 'test', d);
    const second = saveBackup(tmpDir, layout, 'test', d);
    assert.notEqual(first.filename, second.filename);
    assert.ok(second.filename.endsWith('_2.json'));

    const list = listBackups(tmpDir);
    assert.equal(list.length, 2);
    assert.equal(list[0].summary.valid, true);
    assert.equal(list[0].summary.situationCount, 2);
    assert.equal(list[0].summary.labelCount, 2);
    assert.equal(list[0].summary.importantCount, 3);

    const raw = readBackupRaw(tmpDir, first.filename);
    assert.ok(raw && raw.rawText.includes('VEHICLE_MISSILE'));
    assert.equal(deleteBackup(tmpDir, first.filename), true);
    assert.equal(deleteBackup(tmpDir, first.filename), false);

    // Single-profile & multi-profile backups
    const single = saveProfileBackup(tmpDir, 'Mining Rig', layout, '', d);
    assert.equal(single.summary.kind, 'single');
    assert.equal(single.summary.profileName, 'Mining Rig');

    const multi = saveAllProfilesBackup(tmpDir, { DEFAULT: { layout }, 'Mining Rig': { layout }, 'Combat': { layout } }, '', d);
    assert.equal(multi.summary.kind, 'multi');
    assert.equal(multi.summary.profileCount, 2);
    assert.ok(!multi.summary.profileNames.includes('DEFAULT'));

    assert.throws(() => saveAllProfilesBackup(tmpDir, {}, '', d), /No custom profiles/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('controls-profiles loads bundled DEFAULT asset, migrates legacy layout, and enforces read-only DEFAULT and unique names', () => {
  const defaultLayout = loadDefaultControlsLayout(ASSETS_ROOT);
  assert.equal(Object.keys(defaultLayout.situations).length, 14);
  assert.equal(Object.keys(defaultLayout.labels).length, 36);
  assert.equal(defaultLayout.labels.foip_cyclechannel, 'FOIP CYCL CHANNEL');
  assert.equal(defaultLayout.labels.foip_viewownplayer, 'FOIP SELFIE CAM');
  assert.equal(defaultLayout.important.length, 7);
  assert.equal(logic.parseAndValidateControlsLayoutImport(JSON.stringify(defaultLayout)).ok, true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-mfd-prof-unit-'));
  try {
    const profilesPath = path.join(tmpDir, 'controls-profiles.json');
    const legacyPath = path.join(tmpDir, 'controls-layout.json');

    // Legacy controls-layout.json auto-migrates into "My Controls", while starting on DEFAULT
    fs.writeFileSync(legacyPath, JSON.stringify({
      schemaVersion: 1,
      labels: { v_lights: 'HEADLIGHTS' },
      situations: { VEHICLE_SCM_COMBAT: { enabled: true, pinned: ['visor_wipe'], sections: [] } }
    }), 'utf8');

    const store = loadProfilesStore(profilesPath, legacyPath, defaultLayout);
    assert.equal(store.activeProfile, DEFAULT_PROFILE_NAME);
    assert.ok(store.profiles[MIGRATED_PROFILE_NAME]);

    // Selecting a custom profile persists across restarts
    selectProfile(store, MIGRATED_PROFILE_NAME, defaultLayout);
    fs.writeFileSync(profilesPath, JSON.stringify(store, null, 2), 'utf8');
    const reloaded = loadProfilesStore(profilesPath, legacyPath, defaultLayout);
    assert.equal(reloaded.activeProfile, MIGRATED_PROFILE_NAME);

    // DEFAULT is immutable
    assert.equal(saveProfile(store, 'DEFAULT', defaultLayout, { overwrite: true }).ok, false);
    assert.equal(saveProfile(store, 'default', defaultLayout, { overwrite: true }).ok, false);
    assert.equal(renameProfile(store, 'DEFAULT', 'Other').ok, false);
    assert.equal(deleteProfile(store, 'DEFAULT', defaultLayout).ok, false);

    // Unique names enforced case-insensitively
    const conflict = saveProfile(store, 'my controls', defaultLayout, { overwrite: false });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.conflict, true);

    const created = saveProfile(store, 'Mining Rig', defaultLayout, { overwrite: false });
    assert.equal(created.ok, true);
    assert.equal(store.activeProfile, 'Mining Rig');

    // Rename & delete fall back to DEFAULT
    const renamed = renameProfile(store, 'Mining Rig', 'Salvage Rig');
    assert.equal(renamed.ok, true);
    assert.equal(store.activeProfile, 'Salvage Rig');

    const sel = selectProfile(store, DEFAULT_PROFILE_NAME, defaultLayout);
    assert.equal(sel.ok, true);
    assert.equal(store.activeProfile, DEFAULT_PROFILE_NAME);

    selectProfile(store, 'Salvage Rig', defaultLayout);
    const del = deleteProfile(store, 'Salvage Rig', defaultLayout);
    assert.equal(del.ok, true);
    assert.equal(store.activeProfile, DEFAULT_PROFILE_NAME);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parseAndValidateControlsLayoutImport strips UTF-8 BOM, rejects empty/malformed files, and reports duplicate actions per situation', () => {
  const { parseAndValidateControlsLayoutImport } = logic;

  // Empty / non-string reads must not silently fall back to '{}'
  const emptyRes = parseAndValidateControlsLayoutImport('   \n  ');
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.error, 'File is empty.');

  const nullRes = parseAndValidateControlsLayoutImport(null);
  assert.equal(nullRes.ok, false);
  assert.equal(nullRes.error, 'File could not be read as text.');

  // Syntax error
  const syntaxRes = parseAndValidateControlsLayoutImport('{ bad json');
  assert.equal(syntaxRes.ok, false);
  assert.ok(syntaxRes.error.startsWith('Invalid JSON:'));

  // Missing or non-object situations
  const noSitRes = parseAndValidateControlsLayoutImport(JSON.stringify({ schemaVersion: 1 }));
  assert.equal(noSitRes.ok, false);
  assert.equal(noSitRes.error, 'Invalid JSON: JSON must contain a "situations" object.');

  const arrSitRes = parseAndValidateControlsLayoutImport(JSON.stringify({ situations: [] }));
  assert.equal(arrSitRes.ok, false);
  assert.equal(arrSitRes.error, 'Invalid JSON: JSON must contain a "situations" object.');

  // Valid JSON with UTF-8 BOM and shared actions across DIFFERENT situations succeeds
  const validPayload = {
    schemaVersion: 1,
    updatedAt: '2026-12-27T00:00:00.000Z',
    labels: {},
    situations: {
      VEHICLE_SCM_COMBAT: {
        enabled: true,
        pinned: ['visor_wipe', 'v_lights'],
        sections: [{ title: 'WEAPONS', actions: ['v_power_toggle_weapons'] }]
      },
      VEHICLE_MISSILE: {
        enabled: true,
        pinned: ['visor_wipe', 'v_lights'],
        sections: [{ title: 'MISSILES', actions: ['v_power_toggle_weapons'] }]
      }
    }
  };
  const bomRes = parseAndValidateControlsLayoutImport('\uFEFF' + JSON.stringify(validPayload));
  assert.equal(bomRes.ok, true);
  assert.equal(bomRes.duplicates.length, 0);
  assert.ok(bomRes.layout.situations.VEHICLE_MISSILE);

  // Duplicate actions inside the same situation (pinned+section, within pinned, across sections, within same section)
  const dupPayload = {
    schemaVersion: 1,
    situations: {
      VEHICLE_MISSILE: {
        enabled: true,
        pinned: ['v_flightready', 'v_lights', 'v_lights'],
        sections: [
          { title: 'SHIP SYSTEMS', actions: ['v_flightready', 'v_power_toggle', 'v_power_toggle'] },
          { title: 'OTHER', actions: ['v_power_toggle'] }
        ]
      }
    }
  };
  const dupRes = parseAndValidateControlsLayoutImport(JSON.stringify(dupPayload));
  assert.equal(dupRes.ok, false);
  assert.equal(dupRes.duplicates.length, 1);
  assert.equal(dupRes.duplicates[0].sitId, 'VEHICLE_MISSILE');
  const byAction = new Map(dupRes.duplicates[0].items.map((i) => [i.action, i.locations]));
  assert.deepEqual(byAction.get('v_flightready'), ['PINNED FAVOURITES BAR', 'Section "SHIP SYSTEMS"']);
  assert.deepEqual(byAction.get('v_lights'), ['PINNED FAVOURITES BAR (×2)']);
  assert.deepEqual(byAction.get('v_power_toggle'), ['Section "SHIP SYSTEMS" (×2)', 'Section "OTHER"']);
});

test('resolveActionToggleState illuminates binary ON/OFF and UP/DOWN toggles only, and important buttons default & customize cleanly', () => {
  const frame = {
    vehicle: {
      state: {
        lights_enabled: true,
        doors: { open_state: 'DOOR_OPEN_STATE_OPENED', lock_state: 'DOOR_LOCK_STATE_UNLOCKED' },
        power: { powerplants: true, engines: false, weapons: true, shield_generators: false, shield_emitters: true },
        master_mode: { mode: 'VEHICLE_MASTER_MODE_SCM', spooled: true },
        flight: {
          state: {
            gear: 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED',
            vtol: 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED',
            transformation: 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED'
          },
          settings: {
            flight_light_amplification: false,
            advanced_hud_enabled_scm: true,
            advanced_hud_enabled_nav: false,
            ifcs_core: { enabled: true, active: true },
            ifcs_coupled: { enabled: true, active: false },
            ifcs_g_safe: { enabled: true, active: true },
            ifcs_esp: { enabled: true, active: false },
            ifcs_speed_limiter: { enabled: true, active: true }
          }
        }
      }
    },
    weapons: {
      settings: {
        staggered_fire: true,
        gimbals_locked: false,
        use_fading_pips: true,
        precision_lines: false,
        magnified_ui: true,
        use_lag_pips: true,
        use_single_pips: true
      }
    },
    turret: { light_amplification: true }
  };

  // ON/OFF & UP/DOWN toggles currently ON -> true
  assert.equal(logic.resolveActionToggleState('v_lights', frame), true);
  assert.equal(logic.resolveActionToggleState('v_light_amplification_toggle', frame), true);
  assert.equal(logic.resolveActionToggleState('v_toggle_all_doors', frame), true);
  assert.equal(logic.resolveActionToggleState('v_toggle_landing_system', frame), true);
  assert.equal(logic.resolveActionToggleState('v_transform_cycle', frame), true);
  assert.equal(logic.resolveActionToggleState('v_power_toggle', frame), true);
  assert.equal(logic.resolveActionToggleState('v_power_toggle_weapons', frame), true);
  assert.equal(logic.resolveActionToggleState('v_power_toggle_shields', frame), true);
  assert.equal(logic.resolveActionToggleState('v_ifcs_vector_decoupling_toggle', frame), true);
  assert.equal(logic.resolveActionToggleState('v_ifcs_toggle_gforce_safety', frame), true);
  assert.equal(logic.resolveActionToggleState('v_ifcs_speed_limiter_toggle', frame), true);
  assert.equal(logic.resolveActionToggleState('v_flight_advanced_hud_toggle', frame), true);
  assert.equal(logic.resolveActionToggleState('v_weapon_staggered_fire_toggle', frame), true);
  assert.equal(logic.resolveActionToggleState('v_weapon_pip_fade_toggle', frame), true);
  assert.equal(logic.resolveActionToggleState('v_weapon_ui_scale_toggle', frame), true);

  // ON/OFF & UP/DOWN toggles currently OFF -> false
  assert.equal(logic.resolveActionToggleState('v_toggle_all_doorlocks', frame), false);
  assert.equal(logic.resolveActionToggleState('v_vtol_toggle', frame), false);
  assert.equal(logic.resolveActionToggleState('v_power_toggle_thrusters', frame), false);
  assert.equal(logic.resolveActionToggleState('v_ifcs_toggle_esp', frame), false);
  assert.equal(logic.resolveActionToggleState('v_weapon_gimbals_state_toggle', frame), false);
  assert.equal(logic.resolveActionToggleState('v_weapon_pip_prec_line_toggle', frame), false);

  // Cycle / non-on-off mode switches & momentary commands -> null (never illuminated)
  assert.equal(logic.resolveActionToggleState('v_master_mode_cycle', frame), null);
  assert.equal(logic.resolveActionToggleState('v_operator_mode_cycle_forward', frame), null);
  assert.equal(logic.resolveActionToggleState('v_weapon_pip_toggle_lead_lag', frame), null);
  assert.equal(logic.resolveActionToggleState('v_weapon_pip_combination_type_toggle', frame), null);
  assert.equal(logic.resolveActionToggleState('v_ifcs_throttle_swap_mode', frame), null);
  assert.equal(logic.resolveActionToggleState('v_flightready', frame), null);
  assert.equal(logic.resolveActionToggleState('v_eject', frame), null);
  assert.equal(logic.resolveActionToggleState('v_lights_off', frame), null);

  // Default important buttons when customLayout omits `important`
  const defaultImp = logic.resolveImportantActionsSet({ situations: {} });
  assert.equal(defaultImp.has('v_eject'), true);
  assert.equal(defaultImp.has('v_flightready'), true);
  assert.equal(defaultImp.has('v_atc_request'), true);
  assert.equal(defaultImp.has('v_toggle_landing_system'), true);

  // Explicit empty array clears all important buttons
  const emptyImp = logic.resolveImportantActionsSet({ important: [], situations: {} });
  assert.equal(emptyImp.size, 0);

  // Custom important list flows onto ControlButtonSpec
  const customSpecs = logic.resolvePinnedActions(
    SAMPLE_ACTIONS,
    'VEHICLE_SCM_COMBAT',
    {
      important: ['v_lights'],
      situations: {
        VEHICLE_SCM_COMBAT: { enabled: true, pinned: ['visor_wipe', 'v_lights'], sections: [] }
      }
    },
    'PILOT'
  );
  assert.equal(customSpecs[0].important, false);
  assert.equal(customSpecs[1].important, true);
  assert.equal(logic.resolveRequireHoldMs('v_self_destruct'), 1500);
  assert.equal(logic.resolveRequireHoldMs('v_lights'), 0);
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
