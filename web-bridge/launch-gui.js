'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createBridgeServer } = require('./server');

function parseArgs(argv) {
  const opts = { port: Number(process.env.PORT) || 8080 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === '--port' || a === '-p') && argv[i + 1]) opts.port = Number(argv[++i]);
    else if (a === '--no-auto-connect') opts.noAutoConnect = true;
    else if (a === '--data-dir' && argv[i + 1]) opts.dataDir = argv[++i];
    else if (a === '--no-window') opts.noWindow = true;
  }
  return opts;
}

function resolveDefaultDataDir(explicitDir) {
  if (explicitDir) return path.resolve(explicitDir);
  if (process.env.SC_MFD_DATA_DIR && process.env.SC_MFD_DATA_DIR.trim()) {
    return path.resolve(process.env.SC_MFD_DATA_DIR.trim());
  }
  // When running from an installed folder (no parent .git repo), store user data in %APPDATA%\SC Telemetry MFD
  const repoGit = path.resolve(__dirname, '..', '.git');
  if (!fs.existsSync(repoGit) && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'SC Telemetry MFD');
  }
  return __dirname;
}

function checkExistingBridge(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: 1200 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function findChromiumBrowser() {
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    local ? path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') : ''
  ].filter(Boolean);

  for (const exe of candidates) {
    if (fs.existsSync(exe)) return exe;
  }
  return null;
}

function openFramelessWindow(url, dataDir) {
  const browserExe = findChromiumBrowser();
  if (browserExe) {
    const profileDir = path.join(dataDir, 'gui-profile');
    try { fs.mkdirSync(profileDir, { recursive: true }); } catch (_) {}
    const child = spawn(browserExe, [
      `--app=${url}`,
      `--user-data-dir=${profileDir}`,
      '--window-size=1320,840',
      '--no-first-run',
      '--disable-features=TranslateUI'
    ], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false
    });
    child.unref();
    return child;
  }

  // Fallback to system default browser
  if (os.platform() === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
  }
  return null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dataDir = resolveDefaultDataDir(opts.dataDir);
  const guiUrl = `http://127.0.0.1:${opts.port}/bridge`;

  const alreadyRunning = await checkExistingBridge(opts.port);
  if (alreadyRunning) {
    console.log(`SC Telemetry MFD Bridge already running on port ${opts.port} — opening Control Center window.`);
    if (!opts.noWindow) openFramelessWindow(guiUrl, dataDir);
    return;
  }

  const app = createBridgeServer({
    webPort: opts.port,
    dataDir,
    noAutoConnect: Boolean(opts.noAutoConnect),
    shutdownOnGuiClose: !opts.noWindow,
    onShutdown: () => process.exit(0)
  });

  const { port } = await app.start();
  const actualGuiUrl = `http://127.0.0.1:${port}/bridge`;
  console.log(`SC Telemetry MFD Bridge ${app.appVersion.display} running at ${actualGuiUrl}`);
  if (!opts.noWindow) {
    const launchedAt = Date.now();
    const browserChild = openFramelessWindow(actualGuiUrl, dataDir);
    if (browserChild) {
      browserChild.on('exit', () => {
        // Fallback if the Edge --app window was closed before its WebSocket ever connected
        if ((Date.now() - launchedAt) > 1000 && app.getBridgeGuiClientCount() === 0) {
          setTimeout(async () => {
            if (app.getBridgeGuiClientCount() === 0) {
              await app.close();
              process.exit(0);
            }
          }, 1500);
        }
      });
    }
  }

  process.on('SIGINT', async () => {
    await app.close();
    process.exit(0);
  });
}

main().catch((err) => {
  const message = `[${new Date().toISOString()}] Failed to start SC Telemetry MFD Bridge GUI: ${err && err.stack ? err.stack : err}\n`;
  console.error(message);
  try {
    const dataDir = resolveDefaultDataDir(parseArgs(process.argv.slice(2)).dataDir);
    fs.mkdirSync(dataDir, { recursive: true });
    const logPath = path.join(dataDir, 'bridge-error.log');
    const MAX_LOG_BYTES = 16384;
    let combined = message;
    if (fs.existsSync(logPath)) {
      const existing = fs.readFileSync(logPath, 'utf8');
      combined = existing + message;
    }
    if (combined.length > MAX_LOG_BYTES) {
      combined = combined.slice(combined.length - MAX_LOG_BYTES);
    }
    fs.writeFileSync(logPath, combined, 'utf8');
  } catch (_) {}
  process.exit(1);
});
