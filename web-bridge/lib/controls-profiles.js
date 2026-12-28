'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_PROFILE_NAME = 'DEFAULT';
const MIGRATED_PROFILE_NAME = 'My Controls';

const DEFAULT_IMPORTANT_ACTIONS = [
  'v_eject',
  'v_flightready',
  'v_atc_request',
  'v_toggle_landing_system',
  'v_emergency_exit',
  'v_self_destruct',
  'v_jettison_volatile_cargo'
];

function cloneJson(val) {
  return JSON.parse(JSON.stringify(val));
}

function normalizeControlsLayout(raw, fallbackImportant = DEFAULT_IMPORTANT_ACTIONS) {
  const important = (raw && Array.isArray(raw.important))
    ? [...new Set(raw.important.map((s) => String(s || '').trim()).filter(Boolean))]
    : [...fallbackImportant];
  const out = {
    schemaVersion: 1,
    updatedAt: typeof (raw && raw.updatedAt) === 'string' ? raw.updatedAt : '',
    labels: {},
    important,
    situations: {}
  };
  if (raw && raw.labels && typeof raw.labels === 'object' && !Array.isArray(raw.labels)) {
    for (const [k, v] of Object.entries(raw.labels)) {
      const key = String(k || '').trim();
      const val = String(v || '').trim();
      if (key && val) out.labels[key] = val;
    }
  }
  if (raw && raw.situations && typeof raw.situations === 'object' && !Array.isArray(raw.situations)) {
    for (const [sitKey, entry] of Object.entries(raw.situations)) {
      if (!entry || typeof entry !== 'object') continue;
      const pinned = Array.isArray(entry.pinned)
        ? [...new Set(entry.pinned.map((s) => String(s || '').trim()).filter(Boolean))]
        : [];
      const sections = Array.isArray(entry.sections)
        ? entry.sections
            .filter((s) => s && typeof s === 'object')
            .map((s) => ({
              title: String(s.title || 'CONTROLS').trim() || 'CONTROLS',
              actions: Array.isArray(s.actions)
                ? [...new Set(s.actions.map((a) => String(a || '').trim()).filter(Boolean))]
                : []
            }))
        : [];
      out.situations[String(sitKey).trim()] = {
        enabled: Boolean(entry.enabled),
        pinned,
        sections
      };
    }
  }
  return out;
}

function loadDefaultControlsLayout(assetsRoot) {
  const assetPath = path.join(assetsRoot, 'default-controls-layout.json');
  try {
    if (fs.existsSync(assetPath)) {
      const rawText = fs.readFileSync(assetPath, 'utf8').replace(/^\uFEFF/, '');
      const parsed = JSON.parse(rawText);
      return normalizeControlsLayout(parsed, DEFAULT_IMPORTANT_ACTIONS);
    }
  } catch (err) {
    console.warn('Could not load default-controls-layout.json:', err.message);
  }
  return normalizeControlsLayout({ schemaVersion: 1, updatedAt: '', labels: {}, important: DEFAULT_IMPORTANT_ACTIONS, situations: {} });
}

function normalizeProfileName(rawName) {
  if (typeof rawName !== 'string') return '';
  return rawName
    .replace(/[\r\n\t\0]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 48);
}

function isDefaultProfileName(name) {
  return normalizeProfileName(name).toLowerCase() === DEFAULT_PROFILE_NAME.toLowerCase();
}

function findExistingProfileKey(profilesObj, candidateName) {
  const target = normalizeProfileName(candidateName).toLowerCase();
  if (!target || !profilesObj || typeof profilesObj !== 'object') return null;
  for (const key of Object.keys(profilesObj)) {
    if (key.toLowerCase() === target) return key;
  }
  return null;
}

function hasMeaningfulCustomLayout(layout) {
  if (!layout || typeof layout !== 'object') return false;
  const sitCount = layout.situations && typeof layout.situations === 'object'
    ? Object.keys(layout.situations).length
    : 0;
  const labelCount = layout.labels && typeof layout.labels === 'object'
    ? Object.keys(layout.labels).length
    : 0;
  return sitCount > 0 || labelCount > 0;
}

function saveProfilesStore(profilesPath, store) {
  fs.mkdirSync(path.dirname(profilesPath), { recursive: true });
  fs.writeFileSync(profilesPath, JSON.stringify(store, null, 2), 'utf8');
}

function loadProfilesStore(profilesPath, legacyLayoutPath, defaultLayout) {
  // 1. Load existing profiles store if present
  if (fs.existsSync(profilesPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(profilesPath, 'utf8').replace(/^\uFEFF/, ''));
      const profiles = {};
      if (parsed && parsed.profiles && typeof parsed.profiles === 'object' && !Array.isArray(parsed.profiles)) {
        for (const [rawKey, entry] of Object.entries(parsed.profiles)) {
          const cleanName = normalizeProfileName(rawKey);
          if (!cleanName || isDefaultProfileName(cleanName)) continue;
          if (findExistingProfileKey(profiles, cleanName)) continue;
          const rawLayout = (entry && entry.layout && typeof entry.layout === 'object') ? entry.layout : entry;
          const layout = normalizeControlsLayout(rawLayout, defaultLayout.important || DEFAULT_IMPORTANT_ACTIONS);
          profiles[cleanName] = {
            updatedAt: (entry && typeof entry.updatedAt === 'string' && entry.updatedAt) || layout.updatedAt || '',
            layout
          };
        }
      }
      let activeProfile = DEFAULT_PROFILE_NAME;
      if (typeof parsed.activeProfile === 'string' && !isDefaultProfileName(parsed.activeProfile)) {
        const matched = findExistingProfileKey(profiles, parsed.activeProfile);
        if (matched) activeProfile = matched;
      }
      return { schemaVersion: 1, activeProfile, profiles };
    } catch (err) {
      console.warn('Could not parse controls-profiles.json, falling back to DEFAULT:', err.message);
    }
  }

  // 2. Auto-migrate legacy controls-layout.json into "My Controls" so existing users lose nothing
  if (legacyLayoutPath && fs.existsSync(legacyLayoutPath)) {
    try {
      const legacyParsed = JSON.parse(fs.readFileSync(legacyLayoutPath, 'utf8').replace(/^\uFEFF/, ''));
      const legacyNorm = normalizeControlsLayout(legacyParsed, defaultLayout.important || DEFAULT_IMPORTANT_ACTIONS);
      if (hasMeaningfulCustomLayout(legacyNorm)) {
        const now = legacyNorm.updatedAt || new Date().toISOString();
        legacyNorm.updatedAt = now;
        const migrated = {
          schemaVersion: 1,
          activeProfile: DEFAULT_PROFILE_NAME,
          profiles: {
            [MIGRATED_PROFILE_NAME]: {
              updatedAt: now,
              layout: legacyNorm
            }
          }
        };
        saveProfilesStore(profilesPath, migrated);
        return migrated;
      }
    } catch (_) {}
  }

  // 3. Fresh install -> DEFAULT profile
  return {
    schemaVersion: 1,
    activeProfile: DEFAULT_PROFILE_NAME,
    profiles: {}
  };
}

function getActiveLayout(store, defaultLayout) {
  if (store && store.activeProfile && !isDefaultProfileName(store.activeProfile)) {
    const key = findExistingProfileKey(store.profiles, store.activeProfile);
    if (key && store.profiles[key] && store.profiles[key].layout) {
      return cloneJson(store.profiles[key].layout);
    }
  }
  return cloneJson(defaultLayout);
}

function buildPublicProfilesPayload(store, defaultLayout) {
  const activeKey = (store && store.activeProfile && !isDefaultProfileName(store.activeProfile))
    ? (findExistingProfileKey(store.profiles, store.activeProfile) || DEFAULT_PROFILE_NAME)
    : DEFAULT_PROFILE_NAME;

  const customNames = Object.keys((store && store.profiles) || {}).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' })
  );

  const list = [
    {
      name: DEFAULT_PROFILE_NAME,
      isDefault: true,
      updatedAt: defaultLayout.updatedAt || '',
      layout: cloneJson(defaultLayout)
    }
  ];

  for (const name of customNames) {
    const entry = store.profiles[name];
    list.push({
      name,
      isDefault: false,
      updatedAt: (entry && entry.updatedAt) || (entry && entry.layout && entry.layout.updatedAt) || '',
      layout: cloneJson(entry.layout)
    });
  }

  return {
    activeProfile: activeKey,
    defaultProfileName: DEFAULT_PROFILE_NAME,
    defaultLayout: cloneJson(defaultLayout),
    profiles: list
  };
}

function selectProfile(store, targetName, defaultLayout) {
  const clean = normalizeProfileName(targetName);
  if (!clean || isDefaultProfileName(clean)) {
    store.activeProfile = DEFAULT_PROFILE_NAME;
    return { ok: true, activeProfile: DEFAULT_PROFILE_NAME, layout: cloneJson(defaultLayout) };
  }
  const existing = findExistingProfileKey(store.profiles, clean);
  if (!existing) {
    return { ok: false, error: `Profile "${clean}" does not exist.` };
  }
  store.activeProfile = existing;
  return { ok: true, activeProfile: existing, layout: cloneJson(store.profiles[existing].layout) };
}

function saveProfile(store, rawName, rawLayout, { overwrite = false, fallbackImportant = DEFAULT_IMPORTANT_ACTIONS } = {}) {
  const clean = normalizeProfileName(rawName);
  if (!clean) {
    return { ok: false, status: 400, error: 'Profile name cannot be empty.' };
  }
  if (isDefaultProfileName(clean)) {
    return { ok: false, status: 400, error: 'The DEFAULT profile cannot be overwritten. Choose a custom profile name.' };
  }
  const existing = findExistingProfileKey(store.profiles, clean);
  if (existing && !overwrite) {
    return {
      ok: false,
      status: 409,
      conflict: true,
      existingName: existing,
      error: `A profile named "${existing}" already exists.`
    };
  }
  const targetKey = existing || clean;
  const now = new Date().toISOString();
  const normalized = normalizeControlsLayout(rawLayout, fallbackImportant);
  normalized.updatedAt = now;
  store.profiles[targetKey] = {
    updatedAt: now,
    layout: normalized
  };
  store.activeProfile = targetKey;
  return { ok: true, status: 200, activeProfile: targetKey, layout: cloneJson(normalized) };
}

function renameProfile(store, rawOldName, rawNewName) {
  const oldClean = normalizeProfileName(rawOldName);
  const newClean = normalizeProfileName(rawNewName);
  if (!oldClean || isDefaultProfileName(oldClean)) {
    return { ok: false, status: 400, error: 'The DEFAULT profile cannot be renamed.' };
  }
  if (!newClean) {
    return { ok: false, status: 400, error: 'New profile name cannot be empty.' };
  }
  if (isDefaultProfileName(newClean)) {
    return { ok: false, status: 400, error: 'Profile name cannot be DEFAULT.' };
  }
  const oldKey = findExistingProfileKey(store.profiles, oldClean);
  if (!oldKey) {
    return { ok: false, status: 404, error: `Profile "${oldClean}" does not exist.` };
  }
  const collision = findExistingProfileKey(store.profiles, newClean);
  if (collision && collision !== oldKey) {
    return { ok: false, status: 409, conflict: true, existingName: collision, error: `A profile named "${collision}" already exists.` };
  }
  const entry = store.profiles[oldKey];
  if (oldKey !== newClean) {
    delete store.profiles[oldKey];
    store.profiles[newClean] = entry;
  }
  if (store.activeProfile === oldKey) {
    store.activeProfile = newClean;
  }
  return { ok: true, status: 200, oldName: oldKey, newName: newClean, activeProfile: store.activeProfile };
}

function deleteProfile(store, rawName, defaultLayout) {
  const clean = normalizeProfileName(rawName);
  if (!clean || isDefaultProfileName(clean)) {
    return { ok: false, status: 400, error: 'The DEFAULT profile cannot be deleted.' };
  }
  const existing = findExistingProfileKey(store.profiles, clean);
  if (!existing) {
    return { ok: false, status: 404, error: `Profile "${clean}" does not exist.` };
  }
  delete store.profiles[existing];
  if (store.activeProfile === existing) {
    store.activeProfile = DEFAULT_PROFILE_NAME;
  }
  return {
    ok: true,
    status: 200,
    deletedName: existing,
    activeProfile: store.activeProfile,
    layout: getActiveLayout(store, defaultLayout)
  };
}

module.exports = {
  DEFAULT_PROFILE_NAME,
  MIGRATED_PROFILE_NAME,
  DEFAULT_IMPORTANT_ACTIONS,
  normalizeControlsLayout,
  loadDefaultControlsLayout,
  normalizeProfileName,
  isDefaultProfileName,
  findExistingProfileKey,
  loadProfilesStore,
  saveProfilesStore,
  getActiveLayout,
  buildPublicProfilesPayload,
  selectProfile,
  saveProfile,
  renameProfile,
  deleteProfile
};
