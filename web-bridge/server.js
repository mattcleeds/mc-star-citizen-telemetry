'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { WebSocketServer } = require('ws');
const { TelemetryBridge } = require('./lib/grpc-bridge');
const { resolveAppVersion } = require('./lib/version');
const { listUsbDevices, syncControlsToUsb, checkAndUpdateUsbTablets, findTargetApk, restartAdbServer } = require('./lib/usb-sync');
const { generateQrSvg } = require('./lib/qr-svg');
const { createUpdateChecker, compareSemver } = require('./lib/update-checker');
const {
  resolveBackupsDir,
  listBackups,
  saveBackup,
  saveProfileBackup,
  saveAllProfilesBackup,
  readBackupRaw,
  deleteBackup,
  openBackupsFolder
} = require('./lib/controls-backup');
const {
  DEFAULT_PROFILE_NAME,
  DEFAULT_IMPORTANT_ACTIONS,
  normalizeControlsLayout,
  loadDefaultControlsLayout,
  loadProfilesStore,
  saveProfilesStore,
  getActiveLayout,
  buildPublicProfilesPayload,
  selectProfile,
  saveProfile,
  renameProfile,
  deleteProfile
} = require('./lib/controls-profiles');

const BRIDGE_DIR = __dirname;
const REPO_ROOT = path.resolve(BRIDGE_DIR, '..');
const PROTO_ROOT = fs.existsSync(path.join(BRIDGE_DIR, 'proto'))
  ? path.join(BRIDGE_DIR, 'proto')
  : path.join(REPO_ROOT, 'app', 'src', 'main', 'proto');
const ASSETS_ROOT = fs.existsSync(path.join(BRIDGE_DIR, 'assets'))
  ? path.join(BRIDGE_DIR, 'assets')
  : path.join(REPO_ROOT, 'app', 'src', 'main', 'assets');
const PUBLIC_DIR = path.join(BRIDGE_DIR, 'public');

function resolveDataDir(overrideDir) {
  if (overrideDir) return path.resolve(overrideDir);
  if (process.env.SC_MFD_DATA_DIR && process.env.SC_MFD_DATA_DIR.trim()) {
    return path.resolve(process.env.SC_MFD_DATA_DIR.trim());
  }
  return BRIDGE_DIR;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === '--port' || arg === '-p') && argv[i + 1]) {
      opts.webPort = Number(argv[++i]);
    } else if (arg === '--sc-host' && argv[i + 1]) {
      opts.scHost = argv[++i];
    } else if (arg === '--sc-port' && argv[i + 1]) {
      opts.scPort = Number(argv[++i]);
    } else if (arg === '--passphrase' && argv[i + 1]) {
      opts.passphrase = argv[++i];
    } else if (arg === '--no-auto-connect') {
      opts.noAutoConnect = true;
    }
  }
  return opts;
}

function loadConfig(configPath) {
  const defaults = {
    scHost: '127.0.0.1',
    scPort: 2942,
    passphrase: '',
    hasSavedConnection: false,
    uiFpsCap: 15
  };
  try {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      return { ...defaults, ...parsed };
    }
  } catch (_) {}
  return defaults;
}

function saveConfig(configPath, cfg) {
  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not save config.json:', err.message);
  }
}

function saveControlsLayout(layoutPath, layout) {
  const normalized = normalizeControlsLayout(layout, DEFAULT_IMPORTANT_ACTIONS);
  normalized.updatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(layoutPath), { recursive: true });
  fs.writeFileSync(layoutPath, JSON.stringify(normalized, null, 2), 'utf8');
  return normalized;
}

function loadCachedLiveActions(cachePath) {
  try {
    if (fs.existsSync(cachePath)) {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      if (Array.isArray(parsed.actions)) return parsed;
    }
  } catch (_) {}
  return { updatedAt: '', actions: [] };
}

function saveCachedLiveActions(cachePath, actions) {
  try {
    const payload = { updatedAt: new Date().toISOString(), actions };
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(cachePath, JSON.stringify(payload, null, 2), 'utf8');
    return payload;
  } catch (_) {
    return { updatedAt: '', actions };
  }
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function isLoopbackAddress(remoteAddress) {
  const addr = String(remoteAddress || '');
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function isSameOriginRequest(req) {
  const origin = req.headers && req.headers.origin;
  if (!origin) return true; // Non-browser clients (curl, native apps, tests)
  const host = req.headers && req.headers.host;
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === String(host).toLowerCase();
  } catch (_) {
    return false;
  }
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer'
};

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push({ name, address: net.address });
      }
    }
  }
  return ips;
}

function publicConfigView(cfg) {
  return {
    scHost: cfg.scHost,
    scPort: cfg.scPort,
    hasPassphrase: Boolean(cfg.passphrase && cfg.passphrase.trim().length > 0),
    hasSavedConnection: Boolean(cfg.hasSavedConnection),
    uiFpsCap: cfg.uiFpsCap
  };
}

function createBridgeServer(options = {}) {
  const webPort = options.webPort !== undefined ? options.webPort : (Number(process.env.PORT) || 8080);
  const dataDir = resolveDataDir(options.dataDir);
  const backupsDir = resolveBackupsDir(options.backupsDir);
  const configPath = path.join(dataDir, 'config.json');
  const controlsLayoutPath = path.join(dataDir, 'controls-layout.json');
  const controlsProfilesPath = path.join(dataDir, 'controls-profiles.json');
  const liveActionsCachePath = path.join(dataDir, 'live-actions-cache.json');

  const defaultControlsLayout = loadDefaultControlsLayout(ASSETS_ROOT);
  let config = loadConfig(configPath);
  const hadProfilesFile = fs.existsSync(controlsProfilesPath);
  let profilesStore = loadProfilesStore(controlsProfilesPath, controlsLayoutPath, defaultControlsLayout);
  let controlsLayout = getActiveLayout(profilesStore, defaultControlsLayout);
  if (!hadProfilesFile && fs.existsSync(controlsProfilesPath)) {
    // Keep controls-layout.json aligned with the starting DEFAULT profile after migrating legacy layout into "My Controls"
    fs.mkdirSync(path.dirname(controlsLayoutPath), { recursive: true });
    fs.writeFileSync(controlsLayoutPath, JSON.stringify(controlsLayout, null, 2), 'utf8');
  }
  let cachedLiveActions = loadCachedLiveActions(liveActionsCachePath);

  function persistActiveControlsLayout(nextLayout) {
    controlsLayout = normalizeControlsLayout(nextLayout, defaultControlsLayout.important || DEFAULT_IMPORTANT_ACTIONS);
    if (!controlsLayout.updatedAt) controlsLayout.updatedAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(controlsLayoutPath), { recursive: true });
    fs.writeFileSync(controlsLayoutPath, JSON.stringify(controlsLayout, null, 2), 'utf8');
    return controlsLayout;
  }

  function getPublicProfiles() {
    return buildPublicProfilesPayload(profilesStore, defaultControlsLayout);
  }

  if (options.scHost) config.scHost = options.scHost;
  if (options.scPort) config.scPort = options.scPort;
  if (options.passphrase !== undefined) {
    config.passphrase = options.passphrase;
    config.hasSavedConnection = true;
  }

  const bridge = new TelemetryBridge(PROTO_ROOT);
  const appVersion = resolveAppVersion(fs.existsSync(path.join(BRIDGE_DIR, 'version.json')) ? BRIDGE_DIR : REPO_ROOT);
  const updateChecker = createUpdateChecker({
    currentVersion: appVersion.version,
    fetcher: options.updateFetcher
  });

  // USB Android tablet auto-update coordinator
  let usbUpdateInFlight = false;
  let lastUsbUpdateState = { state: 'idle', message: '', updatedAt: '', results: [] };
  let lastUsbDevicesSignature = '';
  const failedTabletUpdates = new Map(); // serial -> targetVersionKey
  const seenAuthorizedSerials = new Set();
  let usbStartupTimer = null;
  let usbPollTimer = null;
  let usbStateClearTimer = null;
  let isClosing = false;

  function computeUsbDevicesSignature(devices) {
    return (devices || [])
      .map((d) => `${d.serial}:${d.state}:${d.installed ? 1 : 0}:${d.versionName || ''}:${d.updateNeeded ? 1 : 0}`)
      .sort()
      .join('|');
  }

  function notifyIfUsbDevicesChanged(devices) {
    const sig = computeUsbDevicesSignature(devices);
    if (sig !== lastUsbDevicesSignature) {
      lastUsbDevicesSignature = sig;
      broadcast({ type: 'usbDevicesChanged' });
    }
  }

  // Bridge GUI window auto-shutdown coordinator (enabled by launch-gui.js when running as desktop app)
  const shutdownOnGuiClose = Boolean(options.shutdownOnGuiClose);
  const guiCloseGraceMs = Math.max(100, Number(options.guiCloseGraceMs) || 1500);
  const bridgeGuiClients = new Set();
  let bridgeGuiEverConnected = false;
  let guiCloseShutdownTimer = null;

  function triggerGracefulShutdown() {
    if (isClosing) return;
    broadcast({ type: 'shutdown' });
    setTimeout(async () => {
      await close();
      if (typeof options.onShutdown === 'function') {
        options.onShutdown();
      } else if (require.main === module) {
        process.exit(0);
      }
    }, 150);
  }

  function getActualPort() {
    return server.address() ? server.address().port : webPort;
  }

  function setUsbUpdateState(nextState, shouldBroadcast = true) {
    if (usbStateClearTimer) {
      clearTimeout(usbStateClearTimer);
      usbStateClearTimer = null;
    }
    lastUsbUpdateState = {
      ...nextState,
      updatedAt: new Date().toISOString()
    };
    if (shouldBroadcast) {
      broadcast({ type: 'usbUpdateStatus', data: lastUsbUpdateState });
    }
    if (nextState.state !== 'updating' && nextState.message) {
      usbStateClearTimer = setTimeout(() => {
        usbStateClearTimer = null;
        if (lastUsbUpdateState.state !== 'updating') {
          lastUsbUpdateState = { state: 'idle', message: '', updatedAt: '', results: [] };
        }
      }, 10000);
      if (usbStateClearTimer.unref) usbStateClearTimer.unref();
    }
  }

  async function runUsbAutoUpdate({ forceInstall = false, reason = 'auto' } = {}) {
    if (isClosing) {
      return { ok: false, error: 'Bridge is shutting down.', updatedCount: 0, results: [] };
    }
    if (usbUpdateInFlight) {
      return { ok: true, busy: true, message: 'USB tablet update already in progress.', updatedCount: 0, results: [] };
    }

    usbUpdateInFlight = true;
    try {
      if (reason === 'manual' || forceInstall) {
        failedTabletUpdates.clear();
      }

      const targetApk = findTargetApk(BRIDGE_DIR, REPO_ROOT);
      const targetVerKey = targetApk ? (targetApk.versionName || String(targetApk.versionCode || '')) : '';
      const skipSerials = new Set();
      if (!forceInstall && targetVerKey) {
        for (const [serial, failedVer] of failedTabletUpdates.entries()) {
          if (failedVer === targetVerKey) skipSerials.add(serial);
        }
      }

      const result = await checkAndUpdateUsbTablets({
        bridgeDir: BRIDGE_DIR,
        repoRoot: REPO_ROOT,
        layoutFilePath: controlsLayoutPath,
        port: config.scPort || 2942,
        webPort: getActualPort(),
        forceInstall,
        skipSerials,
        onProgress: (prog) => {
          const suffix = prog.note ? ` (${prog.note})` : '';
          setUsbUpdateState({
            state: 'updating',
            reason,
            serial: prog.serial,
            fromVersion: prog.fromVersion,
            toVersion: prog.toVersion,
            message: `Updating USB tablet ${prog.serial} (${prog.fromVersion === 'none' ? 'not installed' : 'v' + prog.fromVersion} -> v${prog.toVersion})${suffix}...`,
            results: []
          });
        }
      });

      const authSerials = new Set((result.devices || []).filter((d) => d.authorized).map((d) => d.serial));
      seenAuthorizedSerials.clear();
      for (const s of authSerials) seenAuthorizedSerials.add(s);
      notifyIfUsbDevicesChanged(result.devices || []);

      for (const r of result.results || []) {
        if (!r.ok) {
          failedTabletUpdates.set(r.serial, targetVerKey || r.targetVersion || 'unknown');
        } else if (r.updated) {
          failedTabletUpdates.delete(r.serial);
        }
      }

      if (result.updatedCount > 0 && result.ok) {
        const verLabel = targetApk && targetApk.versionName ? `v${targetApk.versionName}` : 'latest';
        const hadReinstall = (result.results || []).some((r) => r.reinstalledAfterSigMismatch);
        const note = hadReinstall ? ' (Reinstalled due to signing key change — tap CONNECT on tablet if passphrase is requested.)' : '';
        setUsbUpdateState({
          state: 'updated',
          reason,
          message: `Updated ${result.updatedCount} USB tablet(s) to ${verLabel} and relaunched SC Telemetry MFD.${note}`,
          results: result.results
        });
      } else if (!result.ok && (result.results || []).some((r) => !r.ok)) {
        setUsbUpdateState({
          state: 'error',
          reason,
          message: result.error || 'One or more USB tablets failed to update.',
          results: result.results
        });
      } else if (reason === 'manual') {
        if (!result.adbAvailable || result.error) {
          setUsbUpdateState({
            state: 'error',
            reason,
            message: result.error || 'ADB unavailable.',
            results: []
          });
        } else if (!result.targetApk) {
          setUsbUpdateState({
            state: 'error',
            reason,
            message: 'No bundled Android APK found to install on USB tablets.',
            results: []
          });
        } else if (authSerials.size === 0) {
          setUsbUpdateState({
            state: 'idle',
            reason,
            message: 'No authorized USB Android tablets detected.',
            results: []
          });
        } else {
          const verLabel = result.targetApk.versionName ? `v${result.targetApk.versionName}` : 'latest';
          setUsbUpdateState({
            state: 'up_to_date',
            reason,
            message: `All ${authSerials.size} connected USB tablet(s) are already up to date (${verLabel}).`,
            results: result.results
          });
        }
      } else if (lastUsbUpdateState.state === 'updating') {
        setUsbUpdateState({
          state: 'idle',
          reason,
          message: '',
          results: result.results
        });
      }

      return result;
    } catch (err) {
      setUsbUpdateState({
        state: 'error',
        reason,
        message: `USB update error: ${err.message}`,
        results: []
      });
      return { ok: false, error: err.message, updatedCount: 0, results: [] };
    } finally {
      usbUpdateInFlight = false;
    }
  }

  async function pollUsbTablets() {
    if (isClosing || usbUpdateInFlight) return;
    const info = await listUsbDevices(BRIDGE_DIR, REPO_ROOT);
    if (!info.adbAvailable || info.error) return;
    notifyIfUsbDevicesChanged(info.devices || []);

    const authorized = (info.devices || []).filter((d) => d.authorized);
    const currentSet = new Set(authorized.map((d) => d.serial));
    for (const prev of [...seenAuthorizedSerials]) {
      if (!currentSet.has(prev)) seenAuthorizedSerials.delete(prev);
    }

    const targetVerKey = info.targetApk ? (info.targetApk.versionName || String(info.targetApk.versionCode || '')) : '';
    const hasNewTablet = authorized.some((d) => !seenAuthorizedSerials.has(d.serial));
    const hasPendingUpdate = authorized.some(
      (d) => d.updateNeeded && (!targetVerKey || failedTabletUpdates.get(d.serial) !== targetVerKey)
    );

    if (hasNewTablet || hasPendingUpdate) {
      await runUsbAutoUpdate({ forceInstall: false, reason: 'usb_detect' });
    }
  }

  function buildLanEndpoints() {
    const actualPort = getActualPort();
    return getLanAddresses().map((ip) => {
      const url = `http://${ip.address}:${actualPort}`;
      let qrSvg = '';
      try { qrSvg = generateQrSvg(url); } catch (_) {}
      return { name: ip.name, address: ip.address, url, qrSvg };
    });
  }

  // HTTP server: serves PWA frontend + Bridge Control Center GUI + shared assets + REST APIs
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === '/api/health') {
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ok: true,
        version: appVersion.version,
        commit: appVersion.commit,
        versionDisplay: appVersion.display,
        status: bridge.status,
        config: publicConfigView(config),
        clients: wss ? wss.clients.size : 0,
        framesReceived: bridge.latestSnapshot.receivedFrameCount
      }));
      return;
    }

    if (pathname === '/api/bridge-info' && req.method === 'GET') {
      const actualPort = server.address() ? server.address().port : webPort;
      const localCaller = isLoopbackAddress(req.socket && req.socket.remoteAddress);
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify({
        version: appVersion,
        port: actualPort,
        localUrl: `http://127.0.0.1:${actualPort}`,
        lanEndpoints: buildLanEndpoints(),
        dataDir: localCaller ? dataDir : '',
        backupsDir: localCaller ? backupsDir : '',
        status: bridge.status,
        config: publicConfigView(config),
        actions: bridge.actionsState,
        cachedLiveActions,
        controlsLayout,
        controlsProfiles: getPublicProfiles(),
        updateInfo: updateChecker.getCached(),
        usbUpdateState: lastUsbUpdateState,
        clients: wss ? wss.clients.size : 0,
        framesReceived: bridge.latestSnapshot.receivedFrameCount
      }));
      return;
    }

    if (pathname === '/api/update-check' && req.method === 'GET') {
      const force = reqUrl.searchParams.get('force') === '1' || reqUrl.searchParams.get('force') === 'true';
      const info = await updateChecker.check(force);
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify(info));
      return;
    }

    if (pathname === '/api/controls-layout' && req.method === 'GET') {
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify(controlsLayout));
      return;
    }

    if (pathname === '/api/controls-layout' && (req.method === 'PUT' || req.method === 'POST')) {
      if (!isSameOriginRequest(req)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Cross-origin layout updates are blocked.' }));
        return;
      }
      try {
        const body = await readJsonBody(req);
        controlsLayout = saveControlsLayout(controlsLayoutPath, body);
        broadcast({ type: 'controlsLayout', data: controlsLayout });
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, layout: controlsLayout }));
      } catch (err) {
        res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    if (pathname === '/api/controls-profiles' && req.method === 'GET') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Profiles are only accessible from the local PC.' }));
        return;
      }
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify({ ok: true, ...getPublicProfiles() }));
      return;
    }

    if (pathname === '/api/controls-profiles/select' && req.method === 'POST') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress) || !isSameOriginRequest(req)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Profile switching is only allowed from the local PC Bridge GUI.' }));
        return;
      }
      try {
        const body = await readJsonBody(req);
        const result = selectProfile(profilesStore, body && body.name, defaultControlsLayout);
        if (!result.ok) {
          res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result));
          return;
        }
        saveProfilesStore(controlsProfilesPath, profilesStore);
        persistActiveControlsLayout(result.layout);
        const pub = getPublicProfiles();
        broadcast({ type: 'controlsLayout', data: controlsLayout });
        broadcast({ type: 'controlsProfiles', data: pub });
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, layout: controlsLayout, ...pub }));
      } catch (err) {
        res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    if (pathname === '/api/controls-profiles/save' && req.method === 'POST') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress) || !isSameOriginRequest(req)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Saving profiles is only allowed from the local PC Bridge GUI.' }));
        return;
      }
      try {
        const body = await readJsonBody(req);
        const result = saveProfile(profilesStore, body && body.name, body && body.layout, {
          overwrite: Boolean(body && body.overwrite),
          fallbackImportant: defaultControlsLayout.important || DEFAULT_IMPORTANT_ACTIONS
        });
        if (!result.ok) {
          res.writeHead(result.status || 400, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result));
          return;
        }
        saveProfilesStore(controlsProfilesPath, profilesStore);
        persistActiveControlsLayout(result.layout);
        const pub = getPublicProfiles();
        broadcast({ type: 'controlsLayout', data: controlsLayout });
        broadcast({ type: 'controlsProfiles', data: pub });
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, layout: controlsLayout, ...pub }));
      } catch (err) {
        res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    if (pathname === '/api/controls-profiles/rename' && req.method === 'POST') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress) || !isSameOriginRequest(req)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Renaming profiles is only allowed from the local PC Bridge GUI.' }));
        return;
      }
      try {
        const body = await readJsonBody(req);
        const result = renameProfile(profilesStore, body && body.oldName, body && body.newName);
        if (!result.ok) {
          res.writeHead(result.status || 400, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result));
          return;
        }
        saveProfilesStore(controlsProfilesPath, profilesStore);
        const pub = getPublicProfiles();
        broadcast({ type: 'controlsProfiles', data: pub });
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, ...result, ...pub }));
      } catch (err) {
        res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    if (pathname === '/api/controls-profiles' && req.method === 'DELETE') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress) || !isSameOriginRequest(req)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Deleting profiles is only allowed from the local PC Bridge GUI.' }));
        return;
      }
      const name = reqUrl.searchParams.get('name') || '';
      const result = deleteProfile(profilesStore, name, defaultControlsLayout);
      if (!result.ok) {
        res.writeHead(result.status || 400, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
        return;
      }
      saveProfilesStore(controlsProfilesPath, profilesStore);
      persistActiveControlsLayout(result.layout);
      const pub = getPublicProfiles();
      broadcast({ type: 'controlsLayout', data: controlsLayout });
      broadcast({ type: 'controlsProfiles', data: pub });
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, deletedName: result.deletedName, layout: controlsLayout, ...pub }));
      return;
    }

    if (pathname === '/api/controls-backups' && req.method === 'GET') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Backups are only accessible from the local PC.' }));
        return;
      }
      try {
        const backups = listBackups(backupsDir);
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(JSON.stringify({ ok: true, backupsDir, backups }));
      } catch (err) {
        res.writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    if (pathname === '/api/controls-backups' && req.method === 'POST') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress) || !isSameOriginRequest(req)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Creating backups is only allowed from the local PC Bridge GUI.' }));
        return;
      }
      try {
        const body = await readJsonBody(req);
        const mode = (body && body.mode === 'all') ? 'all' : 'single';
        const label = body && typeof body.label === 'string' ? body.label : '';
        let saved;
        if (mode === 'all') {
          saved = saveAllProfilesBackup(backupsDir, profilesStore.profiles, label);
        } else {
          const layout = (body && body.layout && typeof body.layout === 'object' && !Array.isArray(body.layout))
            ? body.layout
            : controlsLayout;
          const profileName = (body && typeof body.profileName === 'string' && body.profileName.trim())
            ? body.profileName.trim()
            : (profilesStore.activeProfile || DEFAULT_PROFILE_NAME);
          saved = saveProfileBackup(backupsDir, profileName, layout, label);
        }
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, ...saved }));
      } catch (err) {
        res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    if (pathname === '/api/controls-backups/read' && req.method === 'GET') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Reading backups is only allowed from the local PC.' }));
        return;
      }
      const name = reqUrl.searchParams.get('name') || '';
      const found = readBackupRaw(backupsDir, name);
      if (!found) {
        res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Backup file not found.' }));
        return;
      }
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify({ ok: true, filename: found.filename, rawText: found.rawText }));
      return;
    }

    if (pathname === '/api/controls-backups' && req.method === 'DELETE') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress) || !isSameOriginRequest(req)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Deleting backups is only allowed from the local PC Bridge GUI.' }));
        return;
      }
      const name = reqUrl.searchParams.get('name') || '';
      const deleted = deleteBackup(backupsDir, name);
      if (!deleted) {
        res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Backup file not found.' }));
        return;
      }
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, filename: name }));
      return;
    }

    if (pathname === '/api/controls-backups/open-folder' && req.method === 'POST') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress) || !isSameOriginRequest(req)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Opening the backups folder is only allowed from the local PC Bridge GUI.' }));
        return;
      }
      try {
        openBackupsFolder(backupsDir);
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, backupsDir }));
      } catch (err) {
        res.writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    if (pathname === '/api/usb/devices' && req.method === 'GET') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ adbAvailable: false, error: 'USB management is only allowed from the local PC.', devices: [] }));
        return;
      }
      const info = await listUsbDevices(BRIDGE_DIR, REPO_ROOT);
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify({ ...info, usbUpdateState: lastUsbUpdateState }));
      return;
    }

    if (pathname === '/api/usb/sync' && req.method === 'POST') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress) || !isSameOriginRequest(req)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'USB sync is only allowed from the local PC Bridge GUI.' }));
        return;
      }
      try {
        const body = await readJsonBody(req);
        if (body && body.layout && typeof body.layout === 'object') {
          controlsLayout = saveControlsLayout(controlsLayoutPath, body.layout);
          broadcast({ type: 'controlsLayout', data: controlsLayout });
        } else if (!fs.existsSync(controlsLayoutPath)) {
          controlsLayout = saveControlsLayout(controlsLayoutPath, controlsLayout);
        }
        const syncResult = await syncControlsToUsb({
          bridgeDir: BRIDGE_DIR,
          repoRoot: REPO_ROOT,
          layoutFilePath: controlsLayoutPath,
          port: config.scPort || 2942,
          webPort: getActualPort()
        });
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ...syncResult, layoutUpdatedAt: controlsLayout.updatedAt }));
      } catch (err) {
        res.writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    if (pathname === '/api/usb/restart-adb' && req.method === 'POST') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress) || !isSameOriginRequest(req)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'ADB restart is only allowed from the local PC Bridge GUI.' }));
        return;
      }
      try {
        const restartRes = await restartAdbServer(BRIDGE_DIR);
        if (!restartRes.ok) {
          res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: restartRes.error || 'Could not restart ADB server.' }));
          return;
        }
        failedTabletUpdates.clear();
        const updateRes = await runUsbAutoUpdate({ forceInstall: false, reason: 'manual' });
        const discovery = await listUsbDevices(BRIDGE_DIR, REPO_ROOT);
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          ok: true,
          devices: discovery.devices,
          targetApk: discovery.targetApk,
          updateResult: updateRes,
          usbUpdateState: lastUsbUpdateState
        }));
      } catch (err) {
        res.writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    if (pathname === '/api/usb/update' && req.method === 'POST') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress) || !isSameOriginRequest(req)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'USB tablet updates are only allowed from the local PC Bridge GUI.' }));
        return;
      }
      try {
        const body = await readJsonBody(req);
        const result = await runUsbAutoUpdate({
          forceInstall: Boolean(body && body.force),
          reason: 'manual'
        });
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ...result, usbUpdateState: lastUsbUpdateState }));
      } catch (err) {
        res.writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    if (pathname === '/api/tablet-hello' && req.method === 'POST') {
      if (!isSameOriginRequest(req)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Cross-origin tablet handshake blocked.' }));
        return;
      }
      try {
        const body = await readJsonBody(req);
        const reportedName = String((body && body.versionName) || '').trim();
        const reportedCode = Number(body && body.versionCode) || -1;
        const targetApk = findTargetApk(BRIDGE_DIR, REPO_ROOT);
        const targetVersion = (targetApk && targetApk.versionName) || appVersion.version;
        const targetVersionCode = (targetApk && targetApk.versionCode) || -1;

        let updateAvailable = false;
        if (targetVersion && reportedName) {
          const cmp = compareSemver(targetVersion, reportedName);
          if (cmp > 0) {
            updateAvailable = true;
          } else if (cmp === 0 && targetVersionCode > 0 && reportedCode > 0 && targetVersionCode > reportedCode) {
            updateAvailable = true;
          }
        } else if (targetVersionCode > 0 && reportedCode > 0 && targetVersionCode > reportedCode) {
          updateAvailable = true;
        }

        const localCaller = isLoopbackAddress(req.socket && req.socket.remoteAddress);
        let updateStarted = false;
        if (localCaller && updateAvailable && targetApk && !options.disableUsbWatch) {
          updateStarted = true;
          if (!usbUpdateInFlight) {
            runUsbAutoUpdate({ forceInstall: false, reason: 'tablet_launch' }).catch(() => {});
          }
        }

        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(JSON.stringify({
          ok: true,
          updateAvailable,
          updateStarted,
          hasBundledApk: Boolean(targetApk),
          targetVersion,
          targetVersionCode,
          bridgeVersion: appVersion.version
        }));
      } catch (err) {
        res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    if (pathname === '/api/shutdown' && req.method === 'POST') {
      if (!isLoopbackAddress(req.socket && req.socket.remoteAddress) || !isSameOriginRequest(req)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Shutdown is only allowed from the local PC.' }));
        return;
      }
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
      triggerGracefulShutdown();
      return;
    }

    // Serve shared offline ship silhouettes & default controls layout directly from Android assets (zero duplication, BOM-stripped)
    if (
      pathname === '/assets/ship_silhouette_index.json' ||
      pathname === '/assets/ship_silhouettes.json' ||
      pathname === '/assets/default-controls-layout.json'
    ) {
      const assetName = path.basename(pathname);
      const assetPath = path.join(ASSETS_ROOT, assetName);
      if (fs.existsSync(assetPath)) {
        const cleanJson = fs.readFileSync(assetPath, 'utf8').replace(/^\uFEFF/, '');
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=86400'
        });
        res.end(cleanJson);
        return;
      }
    }

    let relPath;
    if (pathname === '/') relPath = 'index.html';
    else if (pathname === '/bridge' || pathname === '/bridge/') relPath = 'bridge.html';
    else relPath = pathname.replace(/^\/+/, '');
    const fullPath = path.resolve(PUBLIC_DIR, relPath);
    const publicPrefix = PUBLIC_DIR.endsWith(path.sep) ? PUBLIC_DIR : (PUBLIC_DIR + path.sep);

    if (!fullPath.startsWith(publicPrefix) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    const noCacheExts = ext === '.html' || ext === '.js' || ext === '.css';
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': noCacheExts ? 'no-cache' : 'public, max-age=300'
    });
    fs.createReadStream(fullPath).pipe(res);
  });

  // WebSocket server: reject cross-origin browser hijack attempts (CSWSH)
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    verifyClient: (info) => isSameOriginRequest(info.req)
  });

  function broadcast(payload) {
    const raw = JSON.stringify(payload);
    for (const ws of wss.clients) {
      if (ws.readyState === 1 /* OPEN */) {
        ws.send(raw);
      }
    }
  }

  // Coalesce outgoing frames to ~20Hz max and avoid flooding slow/backgrounded tablets
  let pendingSnapshot = null;
  let flushTimer = null;
  function scheduleSnapshotFlush(snapshot) {
    pendingSnapshot = snapshot;
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      const snap = pendingSnapshot;
      pendingSnapshot = null;
      if (!snap || wss.clients.size === 0) return;
      const raw = JSON.stringify({ type: 'snapshot', data: snap });
      for (const ws of wss.clients) {
        if (ws.readyState === 1 && ws.bufferedAmount < 262144) {
          ws.send(raw);
        }
      }
    }, 33);
  }

  bridge.on('status', (status) => broadcast({ type: 'status', data: status }));
  bridge.on('actions', (actions) => {
    // Cache live Star Citizen actions so the Controls Editor remains usable even when SC is closed
    if (bridge.status && bridge.status.type === 'CONNECTED' && Array.isArray(actions.actions) && actions.actions.length > 0) {
      cachedLiveActions = saveCachedLiveActions(liveActionsCachePath, actions.actions);
      broadcast({ type: 'cachedLiveActions', data: cachedLiveActions });
    }
    broadcast({ type: 'actions', data: actions });
  });
  bridge.on('actionResult', (res) => broadcast({ type: 'actionResult', data: res }));
  bridge.on('snapshot', (snap) => scheduleSnapshotFlush(snap));

  wss.on('connection', (ws, req) => {
    let isBridgeGui = false;
    try {
      const wsUrl = new URL((req && req.url) || '/ws', 'http://localhost');
      isBridgeGui = wsUrl.searchParams.get('client') === 'bridge-gui' &&
        isLoopbackAddress(req && req.socket && req.socket.remoteAddress);
    } catch (_) {}

    if (isBridgeGui) {
      bridgeGuiClients.add(ws);
      bridgeGuiEverConnected = true;
      if (guiCloseShutdownTimer) {
        clearTimeout(guiCloseShutdownTimer);
        guiCloseShutdownTimer = null;
      }
      ws.on('close', () => {
        bridgeGuiClients.delete(ws);
        if (shutdownOnGuiClose && bridgeGuiEverConnected && bridgeGuiClients.size === 0 && !isClosing) {
          if (guiCloseShutdownTimer) clearTimeout(guiCloseShutdownTimer);
          guiCloseShutdownTimer = setTimeout(() => {
            guiCloseShutdownTimer = null;
            if (bridgeGuiClients.size === 0 && !isClosing) {
              triggerGracefulShutdown();
            }
          }, guiCloseGraceMs);
          if (guiCloseShutdownTimer.unref) guiCloseShutdownTimer.unref();
        }
      });
    }

    ws.send(JSON.stringify({
      type: 'init',
      data: {
        version: appVersion,
        status: bridge.status,
        actions: bridge.actionsState,
        cachedLiveActions,
        controlsLayout,
        controlsProfiles: getPublicProfiles(),
        usbUpdateState: lastUsbUpdateState,
        snapshot: bridge.latestSnapshot,
        config: publicConfigView(config)
      }
    }));

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch (_) {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'connect': {
          const host = String(msg.host || config.scHost || '127.0.0.1').trim();
          const port = Number(msg.port) || config.scPort || 2942;
          const sameEndpoint = host === config.scHost && port === config.scPort;
          // Only reuse the saved passphrase if connecting to the exact same host:port (prevents redirect exfiltration)
          const passphrase = (msg.passphrase !== undefined && String(msg.passphrase).trim() !== '')
            ? String(msg.passphrase).trim()
            : ((msg.clearPassphrase || !sameEndpoint) ? '' : config.passphrase);
          const uiFpsCap = Math.min(30, Math.max(5, Number(msg.uiFpsCap) || config.uiFpsCap));

          config = {
            scHost: host,
            scPort: port,
            passphrase,
            hasSavedConnection: true,
            uiFpsCap
          };
          saveConfig(configPath, config);
          broadcast({ type: 'config', data: publicConfigView(config) });
          bridge.connect({ host, port, passphrase });
          break;
        }
        case 'saveSettings': {
          const host = String(msg.host || config.scHost || '127.0.0.1').trim();
          const port = Number(msg.port) || config.scPort || 2942;
          const sameEndpoint = host === config.scHost && port === config.scPort;
          const passphrase = (msg.passphrase !== undefined && String(msg.passphrase).trim() !== '')
            ? String(msg.passphrase).trim()
            : ((msg.clearPassphrase || !sameEndpoint) ? '' : config.passphrase);
          const uiFpsCap = Math.min(30, Math.max(5, Number(msg.uiFpsCap) || config.uiFpsCap));
          config = {
            ...config,
            scHost: host,
            scPort: port,
            passphrase,
            uiFpsCap
          };
          saveConfig(configPath, config);
          broadcast({ type: 'config', data: publicConfigView(config) });
          break;
        }
        case 'saveControlsLayout': {
          if (msg.layout && typeof msg.layout === 'object') {
            controlsLayout = saveControlsLayout(controlsLayoutPath, msg.layout);
            broadcast({ type: 'controlsLayout', data: controlsLayout });
          }
          break;
        }
        case 'disconnect':
          bridge.disconnect();
          break;
        case 'refreshActions':
          bridge.refreshActions();
          break;
        case 'triggerAction':
          if (typeof msg.actionName === 'string' && msg.actionName.trim()) {
            await bridge.triggerAction(msg.actionName.trim(), msg.holdMs ? Number(msg.holdMs) : null);
          }
          break;
        default:
          break;
      }
    });
  });

  function start() {
    return new Promise((resolve) => {
      server.listen(webPort, '0.0.0.0', () => {
        if (!options.noAutoConnect && (config.hasSavedConnection || config.passphrase)) {
          bridge.connect({
            host: config.scHost,
            port: config.scPort,
            passphrase: config.passphrase
          });
        }
        if (!options.disableUsbWatch) {
          usbStartupTimer = setTimeout(() => {
            usbStartupTimer = null;
            runUsbAutoUpdate({ forceInstall: false, reason: 'startup' }).catch(() => {});
          }, 400);
          if (usbStartupTimer.unref) usbStartupTimer.unref();

          usbPollTimer = setInterval(() => {
            pollUsbTablets().catch(() => {});
          }, 5000);
          if (usbPollTimer.unref) usbPollTimer.unref();
        }
        resolve({ server, wss, bridge, port: server.address().port });
      });
    });
  }

  function close() {
    isClosing = true;
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(forceTimer);
        resolve();
      };
      const forceTimer = setTimeout(done, 1500);
      if (forceTimer.unref) forceTimer.unref();

      if (usbStartupTimer) {
        clearTimeout(usbStartupTimer);
        usbStartupTimer = null;
      }
      if (usbPollTimer) {
        clearInterval(usbPollTimer);
        usbPollTimer = null;
      }
      if (usbStateClearTimer) {
        clearTimeout(usbStateClearTimer);
        usbStateClearTimer = null;
      }
      if (guiCloseShutdownTimer) {
        clearTimeout(guiCloseShutdownTimer);
        guiCloseShutdownTimer = null;
      }
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      bridge.disconnect();
      for (const ws of wss.clients) {
        try { ws.terminate(); } catch (_) {}
      }
      wss.close(() => {
        server.close(() => done());
        if (typeof server.closeAllConnections === 'function') {
          server.closeAllConnections();
        }
      });
    });
  }

  return {
    server,
    wss,
    bridge,
    appVersion,
    start,
    close,
    getBridgeGuiClientCount: () => bridgeGuiClients.size
  };
}

if (require.main === module) {
  const opts = parseCliArgs(process.argv.slice(2));
  const app = createBridgeServer(opts);
  app.start().then(({ port }) => {
    const lanIps = getLanAddresses();
    console.log('');
    console.log('===============================================================');
    console.log(`  SC TELEMETRY MFD — WEB BRIDGE ${app.appVersion.display}`);
    console.log('===============================================================');
    console.log(`  Local browser : http://127.0.0.1:${port}`);
    console.log(`  Bridge GUI    : http://127.0.0.1:${port}/bridge`);
    if (lanIps.length > 0) {
      console.log('  iPad / Tablet : Open one of these in Safari / Chrome:');
      for (const ip of lanIps) {
        console.log(`                  http://${ip.address}:${port}   (${ip.name})`);
      }
      console.log('  iPad Fullscreen: Safari -> Share -> "Add to Home Screen"');
    } else {
      console.log(`  LAN URL       : http://<this-pc-ip>:${port}`);
    }
    console.log('  Android USB   : Continues working natively via adb reverse tcp:2942');
    console.log('===============================================================');
    console.log('  Press Ctrl+C to stop.');
    console.log('');
  });

  process.on('SIGINT', async () => {
    await app.close();
    process.exit(0);
  });
}

module.exports = { createBridgeServer };
