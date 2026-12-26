'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { WebSocketServer } = require('ws');
const { TelemetryBridge } = require('./lib/grpc-bridge');
const { resolveAppVersion } = require('./lib/version');

const BRIDGE_DIR = __dirname;
const REPO_ROOT = path.resolve(BRIDGE_DIR, '..');
const PROTO_ROOT = path.join(REPO_ROOT, 'app', 'src', 'main', 'proto');
const ASSETS_ROOT = path.join(REPO_ROOT, 'app', 'src', 'main', 'assets');
const PUBLIC_DIR = path.join(BRIDGE_DIR, 'public');
const CONFIG_PATH = path.join(BRIDGE_DIR, 'config.json');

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
    } else if (arg === '--demo') {
      opts.demo = true;
    } else if (arg === '--no-auto-connect') {
      opts.noAutoConnect = true;
    }
  }
  return opts;
}

function loadConfig() {
  const defaults = {
    scHost: '127.0.0.1',
    scPort: 2942,
    passphrase: '',
    hasSavedConnection: false,
    demoCycleSeconds: 8,
    uiFpsCap: 15
  };
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      return { ...defaults, ...parsed };
    }
  } catch (_) {}
  return defaults;
}

function saveConfig(cfg) {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not save config.json:', err.message);
  }
}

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
    demoCycleSeconds: cfg.demoCycleSeconds,
    uiFpsCap: cfg.uiFpsCap
  };
}

function createBridgeServer(options = {}) {
  const webPort = options.webPort !== undefined ? options.webPort : (Number(process.env.PORT) || 8080);
  let config = loadConfig();

  if (options.scHost) config.scHost = options.scHost;
  if (options.scPort) config.scPort = options.scPort;
  if (options.passphrase !== undefined) {
    config.passphrase = options.passphrase;
    config.hasSavedConnection = true;
  }

  const bridge = new TelemetryBridge(PROTO_ROOT);
  const appVersion = resolveAppVersion(REPO_ROOT);

  // HTTP server: serves PWA frontend + shared Android ship silhouette assets + health endpoint
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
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

    // Serve shared offline ship silhouettes directly from Android assets (zero duplication, BOM-stripped)
    if (pathname === '/assets/ship_silhouette_index.json' || pathname === '/assets/ship_silhouettes.json') {
      const assetName = path.basename(pathname);
      const assetPath = path.join(ASSETS_ROOT, assetName);
      if (fs.existsSync(assetPath)) {
        const cleanJson = fs.readFileSync(assetPath, 'utf8').replace(/^\uFEFF/, '');
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=86400'
        });
        res.end(cleanJson);
        return;
      }
    }

    let relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(PUBLIC_DIR, safePath);

    if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300'
    });
    fs.createReadStream(fullPath).pipe(res);
  });

  // WebSocket server: broadcasts telemetry snapshots + handles connect/demo/trigger commands
  const wss = new WebSocketServer({ server, path: '/ws' });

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
  bridge.on('actions', (actions) => broadcast({ type: 'actions', data: actions }));
  bridge.on('actionResult', (res) => broadcast({ type: 'actionResult', data: res }));
  bridge.on('snapshot', (snap) => scheduleSnapshotFlush(snap));

  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({
      type: 'init',
      data: {
        version: appVersion,
        status: bridge.status,
        actions: bridge.actionsState,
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
          // If the user left passphrase empty in UI while one is already saved on disk, reuse saved passphrase
          const passphrase = (msg.passphrase !== undefined && String(msg.passphrase).trim() !== '')
            ? String(msg.passphrase).trim()
            : (msg.clearPassphrase ? '' : config.passphrase);
          const demoCycleSeconds = Math.min(120, Math.max(2, Number(msg.demoCycleSeconds) || config.demoCycleSeconds));
          const uiFpsCap = Math.min(30, Math.max(5, Number(msg.uiFpsCap) || config.uiFpsCap));

          config = {
            scHost: host,
            scPort: port,
            passphrase,
            hasSavedConnection: true,
            demoCycleSeconds,
            uiFpsCap
          };
          saveConfig(config);
          broadcast({ type: 'config', data: publicConfigView(config) });
          bridge.connect({ host, port, passphrase });
          break;
        }
        case 'saveSettings': {
          const host = String(msg.host || config.scHost || '127.0.0.1').trim();
          const port = Number(msg.port) || config.scPort || 2942;
          const passphrase = (msg.passphrase !== undefined && String(msg.passphrase).trim() !== '')
            ? String(msg.passphrase).trim()
            : (msg.clearPassphrase ? '' : config.passphrase);
          const demoCycleSeconds = Math.min(120, Math.max(2, Number(msg.demoCycleSeconds) || config.demoCycleSeconds));
          const uiFpsCap = Math.min(30, Math.max(5, Number(msg.uiFpsCap) || config.uiFpsCap));
          config = {
            ...config,
            scHost: host,
            scPort: port,
            passphrase,
            demoCycleSeconds,
            uiFpsCap
          };
          saveConfig(config);
          broadcast({ type: 'config', data: publicConfigView(config) });
          break;
        }
        case 'disconnect':
          bridge.disconnect();
          break;
        case 'startDemo':
          bridge.startDemo();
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
        if (options.demo) {
          bridge.startDemo();
        } else if (!options.noAutoConnect && (config.hasSavedConnection || config.passphrase)) {
          bridge.connect({
            host: config.scHost,
            port: config.scPort,
            passphrase: config.passphrase
          });
        }
        resolve({ server, wss, bridge, port: server.address().port });
      });
    });
  }

  function close() {
    return new Promise((resolve) => {
      if (flushTimer) clearTimeout(flushTimer);
      bridge.disconnect();
      wss.close(() => {
        server.close(() => resolve());
      });
    });
  }

  return { server, wss, bridge, appVersion, start, close };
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
