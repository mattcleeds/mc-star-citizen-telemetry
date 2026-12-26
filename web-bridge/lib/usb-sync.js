'use strict';

const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { compareSemver } = require('./update-checker');

const PACKAGE_ID = 'com.sctelemetry.mfd';
const MAIN_ACTIVITY = `${PACKAGE_ID}/.MainActivity`;
const REMOTE_FILES_DIR = `/sdcard/Android/data/${PACKAGE_ID}/files`;
const REMOTE_LAYOUT_PATH = `${REMOTE_FILES_DIR}/controls-layout.json`;

let adbStartPromise = null;
let adbStartedForExe = null;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getAdbCwd(adbExe) {
  if (adbExe && path.isAbsolute(adbExe)) {
    const dir = path.dirname(adbExe);
    if (fs.existsSync(dir)) return dir;
  }
  return undefined;
}

/**
 * Runs an ADB daemon-control command (start-server / kill-server) with stdio ignored
 * so the background adb fork-server never inherits Node's stdout/stderr pipes on Windows.
 */
function runAdbDetachedSafe(adbExe, args, timeoutMs = 10000) {
  return new Promise((resolve) => {
    let settled = false;
    let child;
    try {
      child = spawn(adbExe, args, {
        stdio: 'ignore',
        windowsHide: true,
        cwd: getAdbCwd(adbExe)
      });
    } catch (err) {
      resolve({ ok: false, missing: err.code === 'ENOENT', error: err.message });
      return;
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch (_) {}
      resolve({ ok: false, missing: false, error: 'adb start-server timed out' });
    }, timeoutMs);

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, missing: err.code === 'ENOENT', error: err.message });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: code === 0, missing: false, error: code === 0 ? null : `exit code ${code}` });
    });
  });
}

/**
 * Ensures the ADB server daemon is running cleanly (serialized to prevent cold-start races).
 */
async function ensureAdbServer(adbExe, forceRestart = false) {
  if (!forceRestart && adbStartedForExe === adbExe) {
    return { ok: true, missing: false };
  }
  if (!forceRestart && adbStartPromise) {
    return adbStartPromise;
  }

  const work = (async () => {
    if (forceRestart) {
      adbStartedForExe = null;
      await runAdbDetachedSafe(adbExe, ['kill-server'], 6000);
      await delay(400);
    }
    const t0 = Date.now();
    const res = await runAdbDetachedSafe(adbExe, ['start-server'], 12000);
    if (!res.ok) return res;
    adbStartedForExe = adbExe;
    // If the daemon had to cold-start, give Windows USB drivers a moment to finish enumerating tablets
    if (forceRestart || (Date.now() - t0) > 250) {
      await delay(1400);
    }
    return { ok: true, missing: false };
  })();

  adbStartPromise = work;
  try {
    return await work;
  } finally {
    if (adbStartPromise === work) adbStartPromise = null;
  }
}

async function restartAdbServer(bridgeDir) {
  const adbExe = findAdbExecutable(bridgeDir);
  const res = await ensureAdbServer(adbExe, true);
  return { ...res, adbPath: adbExe };
}

function findAdbExecutable(bridgeDir) {
  const bundled = bridgeDir ? path.join(bridgeDir, 'adb', 'adb.exe') : null;
  if (bundled && fs.existsSync(bundled)) return bundled;

  const localAppData = process.env.LOCALAPPDATA || '';
  if (localAppData) {
    const sdkAdb = path.join(localAppData, 'Android', 'Sdk', 'platform-tools', 'adb.exe');
    if (fs.existsSync(sdkAdb)) return sdkAdb;
  }

  return 'adb';
}

function findTargetApk(bridgeDir, repoRoot) {
  const candidates = [];
  if (bridgeDir) {
    candidates.push({
      apkPath: path.join(bridgeDir, 'apk', 'app-debug.apk'),
      metaPath: path.join(bridgeDir, 'apk', 'output-metadata.json'),
      source: 'bundled'
    });
  }
  if (repoRoot) {
    candidates.push({
      apkPath: path.join(repoRoot, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'),
      metaPath: path.join(repoRoot, 'app', 'build', 'outputs', 'apk', 'debug', 'output-metadata.json'),
      source: 'repo'
    });
  }

  for (const cand of candidates) {
    if (!fs.existsSync(cand.apkPath)) continue;
    let versionCode = -1;
    let versionName = '';
    if (fs.existsSync(cand.metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(cand.metaPath, 'utf8').replace(/^\uFEFF/, ''));
        if (meta && Array.isArray(meta.elements) && meta.elements.length > 0) {
          versionCode = Number(meta.elements[0].versionCode) || -1;
          versionName = String(meta.elements[0].versionName || '').trim();
        }
      } catch (_) {}
    }
    return {
      apkPath: cand.apkPath,
      metaPath: cand.metaPath,
      source: cand.source,
      versionCode,
      versionName
    };
  }
  return null;
}

function isTabletUpdateNeeded(device, targetApk) {
  if (!device || !device.authorized || !targetApk) return false;
  if (!device.installed) return true;
  if (targetApk.versionName && device.versionName) {
    const cmp = compareSemver(targetApk.versionName, device.versionName);
    if (cmp > 0) return true;
    if (cmp < 0) return false;
  }
  if (targetApk.versionCode > 0 && device.versionCode > 0) {
    return targetApk.versionCode > device.versionCode;
  }
  return false;
}

function runAdb(adbExe, args, timeoutMs = 10000) {
  return new Promise((resolve) => {
    execFile(adbExe, args, { timeout: timeoutMs, windowsHide: true, cwd: getAdbCwd(adbExe) }, (err, stdout, stderr) => {
      if (err) {
        const missing = err.code === 'ENOENT';
        resolve({
          ok: false,
          missing,
          stdout: String(stdout || ''),
          stderr: String(stderr || err.message || 'adb error')
        });
        return;
      }
      resolve({
        ok: true,
        missing: false,
        stdout: String(stdout || ''),
        stderr: String(stderr || '')
      });
    });
  });
}

function formatAdbFailure(res) {
  const parts = [res && res.stderr ? res.stderr.trim() : '', res && res.stdout ? res.stdout.trim() : ''].filter(Boolean);
  return parts.join(' ').replace(/\s+/g, ' ').trim() || 'adb error';
}

function isSignatureMismatchError(res) {
  const combined = `${(res && res.stdout) || ''}\n${(res && res.stderr) || ''}`;
  return /INSTALL_FAILED_UPDATE_INCOMPATIBLE|INSTALL_PARSE_FAILED_INCONSISTENT_CERTIFICATES|signatures do not match/i.test(combined);
}

async function queryInstalledVersion(adbExe, serial) {
  const res = await runAdb(adbExe, ['-s', serial, 'shell', 'dumpsys', 'package', PACKAGE_ID], 6000);
  if (!res.ok) {
    return { installed: false, versionCode: -1, versionName: '' };
  }
  const codeMatch = res.stdout.match(/versionCode=(\d+)/);
  if (!codeMatch) {
    return { installed: false, versionCode: -1, versionName: '' };
  }
  const nameMatch = res.stdout.match(/versionName=([^\s\r\n]+)/);
  return {
    installed: true,
    versionCode: Number.parseInt(codeMatch[1], 10),
    versionName: nameMatch ? nameMatch[1] : ''
  };
}

async function listUsbDevices(bridgeDir, repoRoot) {
  const adbExe = findAdbExecutable(bridgeDir);
  const targetApk = findTargetApk(bridgeDir, repoRoot);
  const started = await ensureAdbServer(adbExe, false);
  if (!started.ok) {
    return {
      adbAvailable: !started.missing,
      adbPath: adbExe,
      targetApk: targetApk ? { versionName: targetApk.versionName, versionCode: targetApk.versionCode, source: targetApk.source } : null,
      error: started.missing ? 'adb.exe not found (install Android Platform Tools or connect via Wi-Fi)' : (started.error || 'Could not start ADB server'),
      devices: []
    };
  }
  const res = await runAdb(adbExe, ['devices'], 8000);
  if (!res.ok) {
    return {
      adbAvailable: !res.missing,
      adbPath: adbExe,
      targetApk: targetApk ? { versionName: targetApk.versionName, versionCode: targetApk.versionCode, source: targetApk.source } : null,
      error: res.missing ? 'adb.exe not found (install Android Platform Tools or connect via Wi-Fi)' : res.stderr.trim(),
      devices: []
    };
  }

  const lines = res.stdout.split(/\r?\n/);
  const devices = [];
  for (const line of lines) {
    const trimmed = line.trim();
    const authMatch = trimmed.match(/^(\S+)\s+device$/);
    if (authMatch) {
      const serial = authMatch[1];
      const pkg = await queryInstalledVersion(adbExe, serial);
      const dev = {
        serial,
        state: 'device',
        authorized: true,
        installed: pkg.installed,
        versionCode: pkg.versionCode,
        versionName: pkg.versionName
      };
      dev.updateNeeded = isTabletUpdateNeeded(dev, targetApk);
      devices.push(dev);
      continue;
    }
    const unauthMatch = trimmed.match(/^(\S+)\s+(unauthorized|offline)$/);
    if (unauthMatch) {
      devices.push({
        serial: unauthMatch[1],
        state: unauthMatch[2],
        authorized: false,
        installed: false,
        versionCode: -1,
        versionName: '',
        updateNeeded: false
      });
    }
  }

  return {
    adbAvailable: true,
    adbPath: adbExe,
    targetApk: targetApk ? { versionName: targetApk.versionName, versionCode: targetApk.versionCode, source: targetApk.source } : null,
    error: null,
    devices
  };
}

async function mapReversePorts(adbExe, serial, scPort, webPort) {
  const revSc = await runAdb(adbExe, ['-s', serial, 'reverse', `tcp:${scPort}`, `tcp:${scPort}`], 5000);
  let revWebOk = true;
  if (webPort && webPort > 0 && webPort !== scPort) {
    const revWeb = await runAdb(adbExe, ['-s', serial, 'reverse', `tcp:${webPort}`, `tcp:${webPort}`], 5000);
    revWebOk = revWeb.ok;
  }
  return { ok: revSc.ok, webMapped: revWebOk, error: revSc.ok ? null : revSc.stderr.trim() };
}

async function syncControlsToUsb({ bridgeDir, repoRoot, layoutFilePath, port = 2942, webPort = 8080 }) {
  const discovery = await listUsbDevices(bridgeDir, repoRoot);
  if (!discovery.adbAvailable || discovery.error) {
    return {
      ok: false,
      error: discovery.error || 'ADB unavailable',
      adbPath: discovery.adbPath,
      syncedCount: 0,
      results: []
    };
  }

  const authorized = discovery.devices.filter((d) => d.authorized);
  if (authorized.length === 0) {
    return {
      ok: false,
      error: discovery.devices.length > 0
        ? 'USB tablet(s) detected but unauthorized — unlock tablet and approve USB debugging.'
        : 'No USB-connected Android tablets detected.',
      adbPath: discovery.adbPath,
      syncedCount: 0,
      results: []
    };
  }

  const results = [];
  let syncedCount = 0;

  for (const dev of authorized) {
    const item = {
      serial: dev.serial,
      installed: dev.installed,
      versionName: dev.versionName,
      layoutPushed: false,
      reverseMapped: false,
      ok: false,
      error: null
    };

    if (layoutFilePath && fs.existsSync(layoutFilePath)) {
      await runAdb(discovery.adbPath, ['-s', dev.serial, 'shell', 'mkdir', '-p', REMOTE_FILES_DIR], 5000);
      const pushRes = await runAdb(discovery.adbPath, ['-s', dev.serial, 'push', layoutFilePath, REMOTE_LAYOUT_PATH], 8000);
      if (pushRes.ok) {
        item.layoutPushed = true;
      } else {
        item.error = `Layout push failed: ${pushRes.stderr.trim()}`;
      }
    }

    const rev = await mapReversePorts(discovery.adbPath, dev.serial, port, webPort);
    if (rev.ok) {
      item.reverseMapped = true;
    } else if (!item.error) {
      item.error = `adb reverse failed: ${rev.error}`;
    }

    item.ok = item.reverseMapped && (!layoutFilePath || item.layoutPushed);
    if (item.ok) syncedCount++;
    results.push(item);
  }

  return {
    ok: syncedCount === authorized.length,
    error: syncedCount === authorized.length ? null : 'One or more USB tablets failed to sync.',
    adbPath: discovery.adbPath,
    syncedCount,
    totalAuthorized: authorized.length,
    results
  };
}

/**
 * Checks all connected USB Android tablets against the bundled/local APK and automatically
 * installs updates, pushes controls-layout.json, maps adb reverse (2942 + webPort), and
 * relaunches the updated app on any tablet that was upgraded.
 */
async function checkAndUpdateUsbTablets({
  bridgeDir,
  repoRoot,
  layoutFilePath,
  port = 2942,
  webPort = 8080,
  forceInstall = false,
  skipSerials = null,
  onProgress = null
}) {
  const discovery = await listUsbDevices(bridgeDir, repoRoot);
  const targetApk = findTargetApk(bridgeDir, repoRoot);

  if (!discovery.adbAvailable || discovery.error) {
    return {
      ok: false,
      adbAvailable: discovery.adbAvailable,
      error: discovery.error || 'ADB unavailable',
      targetApk: discovery.targetApk,
      devices: [],
      updatedCount: 0,
      results: []
    };
  }

  const authorized = discovery.devices.filter((d) => d.authorized);
  if (authorized.length === 0) {
    return {
      ok: true,
      adbAvailable: true,
      error: null,
      targetApk: discovery.targetApk,
      devices: discovery.devices,
      updatedCount: 0,
      results: []
    };
  }

  const results = [];
  let updatedCount = 0;

  for (const dev of authorized) {
    const needsUpdate = Boolean(targetApk && (forceInstall || isTabletUpdateNeeded(dev, targetApk)));
    const item = {
      serial: dev.serial,
      previousVersion: dev.versionName || '',
      targetVersion: targetApk ? targetApk.versionName : '',
      updated: false,
      skipped: false,
      relaunchOk: false,
      reverseMapped: false,
      layoutPushed: false,
      ok: true,
      error: null
    };

    if (needsUpdate && (!skipSerials || !skipSerials.has(dev.serial) || forceInstall)) {
      if (typeof onProgress === 'function') {
        onProgress({
          state: 'updating',
          serial: dev.serial,
          fromVersion: dev.versionName || 'none',
          toVersion: targetApk.versionName || 'latest'
        });
      }

      let instRes = await runAdb(discovery.adbPath, ['-s', dev.serial, 'install', '-r', '-d', targetApk.apkPath], 60000);
      let reinstalledAfterSigMismatch = false;

      // Handle debug signing-key differences (e.g. local build -> GitHub Release or between CI builds)
      if (!instRes.ok && isSignatureMismatchError(instRes)) {
        if (typeof onProgress === 'function') {
          onProgress({
            state: 'updating',
            serial: dev.serial,
            fromVersion: dev.versionName || 'none',
            toVersion: targetApk.versionName || 'latest',
            note: 'reinstalling with new signing key'
          });
        }
        await runAdb(discovery.adbPath, ['-s', dev.serial, 'uninstall', PACKAGE_ID], 20000);
        instRes = await runAdb(discovery.adbPath, ['-s', dev.serial, 'install', '-d', targetApk.apkPath], 60000);
        reinstalledAfterSigMismatch = instRes.ok;
      }

      // Always map reverse ports so USB telemetry stays connected even if an install fails
      const rev = await mapReversePorts(discovery.adbPath, dev.serial, port, webPort);
      item.reverseMapped = rev.ok;

      if (instRes.ok) {
        item.updated = true;
        item.reinstalledAfterSigMismatch = reinstalledAfterSigMismatch;
        updatedCount++;
        // Re-apply custom controls layout if present
        if (layoutFilePath && fs.existsSync(layoutFilePath)) {
          await runAdb(discovery.adbPath, ['-s', dev.serial, 'shell', 'mkdir', '-p', REMOTE_FILES_DIR], 5000);
          const pushRes = await runAdb(discovery.adbPath, ['-s', dev.serial, 'push', layoutFilePath, REMOTE_LAYOUT_PATH], 8000);
          item.layoutPushed = pushRes.ok;
        }
        // Relaunch SC Telemetry MFD on the updated tablet
        const launchRes = await runAdb(discovery.adbPath, ['-s', dev.serial, 'shell', 'am', 'start', '-n', MAIN_ACTIVITY], 6000);
        item.relaunchOk = launchRes.ok;
      } else {
        item.ok = false;
        item.error = `APK install failed: ${formatAdbFailure(instRes)}`;
      }
    } else {
      item.skipped = true;
      // Ensure reverse ports (including webPort for tablet-hello) are always mapped on connected tablets
      const rev = await mapReversePorts(discovery.adbPath, dev.serial, port, webPort);
      item.reverseMapped = rev.ok;
    }

    results.push(item);
  }

  return {
    ok: results.every((r) => r.ok),
    adbAvailable: true,
    error: results.some((r) => !r.ok) ? results.find((r) => !r.ok).error : null,
    targetApk: discovery.targetApk,
    devices: discovery.devices,
    updatedCount,
    results
  };
}

module.exports = {
  PACKAGE_ID,
  MAIN_ACTIVITY,
  REMOTE_LAYOUT_PATH,
  findAdbExecutable,
  findTargetApk,
  isTabletUpdateNeeded,
  isSignatureMismatchError,
  restartAdbServer,
  listUsbDevices,
  syncControlsToUsb,
  checkAndUpdateUsbTablets
};
