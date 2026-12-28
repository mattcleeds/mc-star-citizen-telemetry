'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

let cachedWindowsDocumentsDir = null;

function resolveWindowsDocumentsDir() {
  if (cachedWindowsDocumentsDir !== null) {
    return cachedWindowsDocumentsDir;
  }
  const fallback = path.join(os.homedir(), 'Documents');
  if (process.platform !== 'win32') {
    cachedWindowsDocumentsDir = fallback;
    return fallback;
  }
  try {
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', "[Environment]::GetFolderPath('MyDocuments')"],
      { encoding: 'utf8', timeout: 2500, windowsHide: true }
    ).trim();
    if (out && fs.existsSync(out)) {
      cachedWindowsDocumentsDir = out;
      return out;
    }
  } catch (_) {}
  cachedWindowsDocumentsDir = fallback;
  return fallback;
}

function resolveBackupsDir(overrideDir) {
  if (overrideDir && String(overrideDir).trim()) {
    return path.resolve(String(overrideDir).trim());
  }
  if (process.env.SC_MFD_BACKUPS_DIR && process.env.SC_MFD_BACKUPS_DIR.trim()) {
    return path.resolve(process.env.SC_MFD_BACKUPS_DIR.trim());
  }
  return path.join(resolveWindowsDocumentsDir(), 'My Games', 'SC Telemetry MFD', 'Backups');
}

function sanitizeBackupLabel(rawLabel) {
  if (typeof rawLabel !== 'string') return '';
  return rawLabel
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 48);
}

function formatBackupTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    '-',
    pad(date.getMonth() + 1),
    '-',
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    '-',
    pad(date.getMinutes()),
    '-',
    pad(date.getSeconds())
  ].join('');
}

function buildBackupFilename(label = '', date = new Date(), prefix = 'controls-backup') {
  const ts = formatBackupTimestamp(date);
  const safePrefix = sanitizeBackupLabel(prefix) || 'controls-backup';
  const safe = sanitizeBackupLabel(label);
  return safe ? `${safePrefix}-${ts}_${safe}.json` : `${safePrefix}-${ts}.json`;
}

function resolveSafeBackupPath(backupsDir, filename) {
  if (typeof filename !== 'string') return null;
  const trimmed = filename.trim();
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..')) {
    return null;
  }
  if (path.basename(trimmed) !== trimmed) return null;
  if (!trimmed.toLowerCase().endsWith('.json')) return null;

  const baseDir = path.resolve(backupsDir);
  const resolved = path.resolve(baseDir, trimmed);
  const prefix = baseDir.endsWith(path.sep) ? baseDir : (baseDir + path.sep);
  if (!resolved.startsWith(prefix)) return null;
  return resolved;
}

function summarizeBackupContent(rawText) {
  try {
    const cleaned = String(rawText || '').replace(/^\uFEFF/, '');
    if (!cleaned.trim()) {
      return {
        valid: false,
        kind: 'invalid',
        error: 'Empty file',
        profileName: '',
        profileNames: [],
        profileCount: 0,
        situationCount: 0,
        labelCount: 0,
        importantCount: 0,
        updatedAt: ''
      };
    }
    const parsed = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        valid: false,
        kind: 'invalid',
        error: 'JSON root must be an object',
        profileName: '',
        profileNames: [],
        profileCount: 0,
        situationCount: 0,
        labelCount: 0,
        importantCount: 0,
        updatedAt: ''
      };
    }

    // Multi-profile backup format
    if (
      parsed.backupType === 'all_profiles' ||
      (parsed.profiles && typeof parsed.profiles === 'object' && !Array.isArray(parsed.profiles) && !parsed.situations)
    ) {
      const entries = Object.entries(parsed.profiles || {}).filter(
        ([k, v]) => String(k || '').trim() && v && typeof v === 'object' && !Array.isArray(v)
      );
      if (entries.length === 0) {
        return {
          valid: false,
          kind: 'multi',
          error: 'Multi-profile backup contains no profiles',
          profileName: '',
          profileNames: [],
          profileCount: 0,
          situationCount: 0,
          labelCount: 0,
          importantCount: 0,
          updatedAt: ''
        };
      }
      const profileNames = entries.map(([k]) => String(k).trim());
      return {
        valid: true,
        kind: 'multi',
        error: null,
        profileName: '',
        profileNames,
        profileCount: profileNames.length,
        situationCount: 0,
        labelCount: 0,
        importantCount: 0,
        updatedAt: typeof parsed.backedUpAt === 'string' ? parsed.backedUpAt : ''
      };
    }

    // Single-profile (or legacy controls-layout.json) backup format
    if (!parsed.situations || typeof parsed.situations !== 'object' || Array.isArray(parsed.situations)) {
      return {
        valid: false,
        kind: 'invalid',
        error: 'Missing "situations" object',
        profileName: '',
        profileNames: [],
        profileCount: 0,
        situationCount: 0,
        labelCount: 0,
        importantCount: 0,
        updatedAt: ''
      };
    }

    const sitEntries = Object.values(parsed.situations).filter((s) => s && typeof s === 'object');
    const situationCount = sitEntries.length;
    const labelCount = (parsed.labels && typeof parsed.labels === 'object' && !Array.isArray(parsed.labels))
      ? Object.keys(parsed.labels).length
      : 0;
    const importantCount = Array.isArray(parsed.important) ? parsed.important.length : 0;
    const updatedAt = typeof parsed.backedUpAt === 'string'
      ? parsed.backedUpAt
      : (typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '');
    const profileName = typeof parsed.profileName === 'string' ? parsed.profileName.trim() : '';

    return {
      valid: true,
      kind: 'single',
      error: null,
      profileName,
      profileNames: profileName ? [profileName] : [],
      profileCount: 1,
      situationCount,
      labelCount,
      importantCount,
      updatedAt
    };
  } catch (err) {
    return {
      valid: false,
      kind: 'invalid',
      error: err.message,
      profileName: '',
      profileNames: [],
      profileCount: 0,
      situationCount: 0,
      labelCount: 0,
      importantCount: 0,
      updatedAt: ''
    };
  }
}

function listBackups(backupsDir) {
  const baseDir = path.resolve(backupsDir);
  if (!fs.existsSync(baseDir)) return [];
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  const results = [];
  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.toLowerCase().endsWith('.json')) continue;
    const fullPath = resolveSafeBackupPath(baseDir, ent.name);
    if (!fullPath) continue;
    try {
      const stat = fs.statSync(fullPath);
      const rawText = fs.readFileSync(fullPath, 'utf8');
      const summary = summarizeBackupContent(rawText);
      results.push({
        filename: ent.name,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        modifiedAt: new Date(stat.mtimeMs).toISOString(),
        summary
      });
    } catch (_) {}
  }
  results.sort((a, b) => b.mtimeMs - a.mtimeMs || b.filename.localeCompare(a.filename));
  return results;
}

function writeUniqueBackupFile(backupsDir, baseName, payloadObj) {
  const baseDir = path.resolve(backupsDir);
  fs.mkdirSync(baseDir, { recursive: true });

  let filename = baseName;
  let fullPath = resolveSafeBackupPath(baseDir, filename);
  let suffix = 2;
  while (fullPath && fs.existsSync(fullPath)) {
    filename = baseName.replace(/\.json$/i, `_${suffix}.json`);
    fullPath = resolveSafeBackupPath(baseDir, filename);
    suffix++;
  }
  if (!fullPath) {
    throw new Error('Could not resolve a safe backup filename.');
  }

  const content = JSON.stringify(payloadObj, null, 2);
  fs.writeFileSync(fullPath, content, 'utf8');
  const stat = fs.statSync(fullPath);
  return {
    filename,
    filePath: fullPath,
    backupsDir: baseDir,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    modifiedAt: new Date(stat.mtimeMs).toISOString(),
    summary: summarizeBackupContent(content)
  };
}

function saveBackup(backupsDir, layout, label = '', date = new Date()) {
  const baseName = buildBackupFilename(label, date, 'controls-backup');
  return writeUniqueBackupFile(backupsDir, baseName, layout);
}

function saveProfileBackup(backupsDir, profileName, layout, label = '', date = new Date()) {
  const cleanProfile = String(profileName || '').trim() || 'DEFAULT';
  const safeProf = sanitizeBackupLabel(cleanProfile) || 'profile';
  const baseName = buildBackupFilename(label, date, `profile-${safeProf}`);
  const payload = {
    backupType: 'single_profile',
    profileName: cleanProfile,
    backedUpAt: date.toISOString(),
    ...layout
  };
  return writeUniqueBackupFile(backupsDir, baseName, payload);
}

function saveAllProfilesBackup(backupsDir, profilesMap, label = '', date = new Date()) {
  const cleaned = {};
  for (const [name, entry] of Object.entries(profilesMap || {})) {
    const cleanName = String(name || '').trim();
    if (!cleanName || cleanName.toLowerCase() === 'default') continue;
    const layout = (entry && entry.layout && typeof entry.layout === 'object') ? entry.layout : entry;
    if (layout && typeof layout === 'object') {
      cleaned[cleanName] = layout;
    }
  }
  const names = Object.keys(cleaned);
  if (names.length === 0) {
    throw new Error('No custom profiles to back up yet — save a custom profile first.');
  }
  const baseName = buildBackupFilename(label, date, 'all-profiles-backup');
  const payload = {
    backupType: 'all_profiles',
    backedUpAt: date.toISOString(),
    schemaVersion: 1,
    profiles: cleaned
  };
  return writeUniqueBackupFile(backupsDir, baseName, payload);
}

function readBackupRaw(backupsDir, filename) {
  const fullPath = resolveSafeBackupPath(backupsDir, filename);
  if (!fullPath || !fs.existsSync(fullPath)) return null;
  const rawText = fs.readFileSync(fullPath, 'utf8');
  return { filename: path.basename(fullPath), rawText };
}

function deleteBackup(backupsDir, filename) {
  const fullPath = resolveSafeBackupPath(backupsDir, filename);
  if (!fullPath || !fs.existsSync(fullPath)) return false;
  fs.unlinkSync(fullPath);
  return true;
}

function openBackupsFolder(backupsDir) {
  const baseDir = path.resolve(backupsDir);
  fs.mkdirSync(baseDir, { recursive: true });
  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [baseDir], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return true;
  }
  if (process.platform === 'darwin') {
    const child = spawn('open', [baseDir], { detached: true, stdio: 'ignore' });
    child.unref();
    return true;
  }
  const child = spawn('xdg-open', [baseDir], { detached: true, stdio: 'ignore' });
  child.unref();
  return true;
}

module.exports = {
  resolveBackupsDir,
  sanitizeBackupLabel,
  formatBackupTimestamp,
  buildBackupFilename,
  resolveSafeBackupPath,
  summarizeBackupContent,
  listBackups,
  saveBackup,
  saveProfileBackup,
  saveAllProfilesBackup,
  readBackupRaw,
  deleteBackup,
  openBackupsFolder
};
