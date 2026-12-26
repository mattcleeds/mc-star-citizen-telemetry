'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const PACKAGE_ID = 'com.sctelemetry.mfd';
const REMOTE_FILES_DIR = `/sdcard/Android/data/${PACKAGE_ID}/files`;
const REMOTE_LAYOUT_PATH = `${REMOTE_FILES_DIR}/controls-layout.json`;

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

function runAdb(adbExe, args, timeoutMs = 10000) {
  return new Promise((resolve) => {
    execFile(adbExe, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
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

async function listUsbDevices(bridgeDir) {
  const adbExe = findAdbExecutable(bridgeDir);
  const res = await runAdb(adbExe, ['devices'], 6000);
  if (!res.ok) {
    return {
      adbAvailable: !res.missing,
      adbPath: adbExe,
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
      devices.push({
        serial,
        state: 'device',
        authorized: true,
        installed: pkg.installed,
        versionCode: pkg.versionCode,
        versionName: pkg.versionName
      });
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
        versionName: ''
      });
    }
  }

  return {
    adbAvailable: true,
    adbPath: adbExe,
    error: null,
    devices
  };
}

async function syncControlsToUsb({ bridgeDir, layoutFilePath, port = 2942 }) {
  const discovery = await listUsbDevices(bridgeDir);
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

    const revRes = await runAdb(discovery.adbPath, ['-s', dev.serial, 'reverse', `tcp:${port}`, `tcp:${port}`], 5000);
    if (revRes.ok) {
      item.reverseMapped = true;
    } else if (!item.error) {
      item.error = `adb reverse failed: ${revRes.stderr.trim()}`;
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

module.exports = {
  PACKAGE_ID,
  REMOTE_LAYOUT_PATH,
  findAdbExecutable,
  listUsbDevices,
  syncControlsToUsb
};
