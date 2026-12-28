(function () {
  'use strict';

  const {
    TelemetryFormatters,
    DEFAULT_IMPORTANT_ACTIONS,
    resolveImportantActionsSet,
    resolveSituational,
    resolvePinnedActions,
    buildSections,
    validateSingleProfileObject,
    parseAndValidateBackupImport
  } = window.ScTelemetryLogic;

  const $ = (id) => document.getElementById(id);

  const STANDARD_SITUATIONS = [
    { id: 'ON_FOOT_EXPLORE', title: 'On Foot / EVA — Explore', onFoot: true },
    { id: 'ON_FOOT_COMBAT', title: 'On Foot — Team Combat', onFoot: true },
    { id: 'VEHICLE_SCM_COMBAT', title: 'Ship — SCM Combat / Stealth', onFoot: false },
    { id: 'VEHICLE_MISSILE', title: 'Ship — Missile Ops', onFoot: false },
    { id: 'VEHICLE_TURRET', title: 'Ship — Turret', onFoot: false },
    { id: 'VEHICLE_NAV', title: 'Ship — NAV / Quantum', onFoot: false },
    { id: 'VEHICLE_SCANNING', title: 'Ship — Scanning', onFoot: false },
    { id: 'VEHICLE_MINING', title: 'Ship — Mining', onFoot: false },
    { id: 'VEHICLE_SALVAGE', title: 'Ship — Salvage', onFoot: false },
    { id: 'VEHICLE_REFUEL', title: 'Ship — Refuel', onFoot: false },
    { id: 'VEHICLE_GROUND', title: 'Ground Vehicle', onFoot: false },
    { id: 'VEHICLE_GRAVLEV', title: 'GravLev Vehicle', onFoot: false }
  ];

  const OPTIONAL_SEAT_SITUATIONS = [
    {
      id: 'VEHICLE_COPILOT',
      title: 'Copilot Seat (Optional)',
      onFoot: false,
      optional: true,
      seedFrom: 'VEHICLE_SCM_COMBAT',
      note: 'Optional override: When enabled, Copilot/Crew seats always use this custom controls layout regardless of operator mode. When disabled, Copilot inherits the active operator mode.'
    },
    {
      id: 'VEHICLE_GUNNER',
      title: 'Gunner Seat (Optional)',
      onFoot: false,
      optional: true,
      seedFrom: 'VEHICLE_TURRET',
      note: 'Optional override: When enabled, Manned Turret Gunner seats always use this custom controls layout regardless of operator mode. When disabled, Gunner inherits Turret / operator mode.'
    }
  ];

  const ALL_SITUATIONS = [...STANDARD_SITUATIONS, ...OPTIONAL_SEAT_SITUATIONS];
  const SIT_BY_ID = new Map(ALL_SITUATIONS.map((s) => [s.id, s]));

  // State
  let ws = null;
  let wsRetryTimer = null;
  let toastTimer = null;
  let usbBannerTimer = null;
  let isShuttingDown = false;
  let bridgeInfo = null;
  let bridgeStatus = { type: 'DISCONNECTED' };
  let liveActionsState = { actions: [], loading: false, error: null };
  let cachedLiveActions = { updatedAt: '', actions: [] };
  let latestSnapshot = { frame: null, receivedFrameCount: 0 };
  let selectedLanIdx = 0;

  const DEFAULT_PROFILE_NAME = 'DEFAULT';
  let activeProfileName = DEFAULT_PROFILE_NAME;
  let profilesList = []; // [{ name, isDefault, updatedAt, layout }]
  let defaultControlsLayout = { schemaVersion: 1, updatedAt: '', labels: {}, important: [...DEFAULT_IMPORTANT_ACTIONS], situations: {} };
  let draftLayout = { schemaVersion: 1, updatedAt: '', labels: {}, important: [...DEFAULT_IMPORTANT_ACTIONS], situations: {} };
  let isDirty = false;
  let activeSitId = 'VEHICLE_SCM_COMBAT';
  let activeSectionIdx = 0;
  let dragState = null;
  let latestUpdateInfo = null;
  let updateBannerDismissed = false;
  let backupModalMode = 'single'; // 'single' | 'all'
  let profileNameMode = null; // 'save_new' | 'rename'
  let pendingSwitchTarget = null;
  let deleteProfileArmed = false;
  let deleteProfileDisarmTimer = null;
  let pendingRestore = null; // { filename, backupProfileName, layout, summaryText, fromMulti, multiProfiles, conflictName }

  // ===================== HELPERS =====================
  function showToast(message, tone = 'ok') {
    const el = $('toastBar');
    el.textContent = message;
    el.className = `toast ${tone}`;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 4200);
  }

  function clearUsbBanner() {
    if (usbBannerTimer) {
      clearTimeout(usbBannerTimer);
      usbBannerTimer = null;
    }
    const banner = $('usbStatusBanner');
    if (banner) {
      banner.classList.add('hidden');
      banner.textContent = '';
    }
  }

  function showUsbBanner(message, tone = 'ok', autoClearMs = 10000) {
    const banner = $('usbStatusBanner');
    if (!banner) return;
    if (usbBannerTimer) {
      clearTimeout(usbBannerTimer);
      usbBannerTimer = null;
    }
    if (!message) {
      banner.classList.add('hidden');
      banner.textContent = '';
      return;
    }
    banner.classList.remove('hidden', 'ok', 'warn', 'err');
    banner.classList.add(tone);
    banner.textContent = message;
    if (autoClearMs > 0) {
      usbBannerTimer = setTimeout(() => {
        usbBannerTimer = null;
        banner.classList.add('hidden');
        banner.textContent = '';
      }, autoClearMs);
    }
  }

  function setPillTone(el, tone) {
    el.classList.remove('pill-off', 'pill-cyan', 'pill-green', 'pill-amber', 'pill-red');
    el.classList.add(`pill-${tone}`);
  }

  function cloneLayout(layout) {
    const base = layout || { schemaVersion: 1, updatedAt: '', labels: {}, important: [...DEFAULT_IMPORTANT_ACTIONS], situations: {} };
    const cloned = JSON.parse(JSON.stringify(base));
    if (!Array.isArray(cloned.important)) {
      cloned.important = [...DEFAULT_IMPORTANT_ACTIONS];
    }
    return cloned;
  }

  function isActionImportant(actionName) {
    return resolveImportantActionsSet(draftLayout).has(actionName);
  }

  function toggleActionImportant(actionName) {
    if (!actionName) return;
    const set = resolveImportantActionsSet(draftLayout);
    if (set.has(actionName)) {
      set.delete(actionName);
    } else {
      set.add(actionName);
    }
    draftLayout.important = [...set];
    markDirty(true);
    renderEditorAll();
  }

  function isEmoteAction(a) {
    const n = String(a.action_name || '').toLowerCase();
    const c = String(a.category || '').toLowerCase();
    return n.startsWith('emote_') || c.includes('emote');
  }

  function getEditorActionsCatalog() {
    if (bridgeStatus.type === 'CONNECTED' && liveActionsState.actions && liveActionsState.actions.length > 0) {
      return { source: 'LIVE', label: `LIVE SC ACTIONS (${liveActionsState.actions.length})`, tone: 'green', actions: liveActionsState.actions };
    }
    if (cachedLiveActions && cachedLiveActions.actions && cachedLiveActions.actions.length > 0) {
      return { source: 'CACHED', label: `CACHED SC ACTIONS (${cachedLiveActions.actions.length})`, tone: 'cyan', actions: cachedLiveActions.actions };
    }
    return { source: 'EMPTY', label: 'NO ACTIONS LOADED (CONNECT TO STAR CITIZEN)', tone: 'off', actions: [] };
  }

  function getLabelForAction(actionName) {
    const custom = draftLayout.labels && draftLayout.labels[actionName];
    if (custom && custom.trim()) return custom.trim();
    return TelemetryFormatters.formatActionLabel(actionName);
  }

  function isDefaultProfile(name = activeProfileName) {
    return String(name || '').trim().toLowerCase() === DEFAULT_PROFILE_NAME.toLowerCase();
  }

  function findProfileEntry(name) {
    const target = String(name || '').trim().toLowerCase();
    return profilesList.find((p) => String(p.name || '').trim().toLowerCase() === target) || null;
  }

  function applyProfilesState(payload, { forceDraftReload = false } = {}) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.defaultLayout && typeof payload.defaultLayout === 'object') {
      defaultControlsLayout = cloneLayout(payload.defaultLayout);
    }
    if (Array.isArray(payload.profiles)) {
      profilesList = payload.profiles.map((p) => ({
        name: p.name,
        isDefault: Boolean(p.isDefault),
        updatedAt: p.updatedAt || '',
        layout: cloneLayout(p.layout)
      }));
    }
    if (typeof payload.activeProfile === 'string' && payload.activeProfile.trim()) {
      activeProfileName = payload.activeProfile.trim();
    }
    if (forceDraftReload || !isDirty) {
      const activeEntry = findProfileEntry(activeProfileName);
      if (activeEntry && activeEntry.layout) {
        draftLayout = cloneLayout(activeEntry.layout);
      } else {
        draftLayout = cloneLayout(defaultControlsLayout);
      }
      if (forceDraftReload) markDirty(false);
    }
    renderProfileSelector();
  }

  function disarmDeleteProfileBtn() {
    deleteProfileArmed = false;
    if (deleteProfileDisarmTimer) {
      clearTimeout(deleteProfileDisarmTimer);
      deleteProfileDisarmTimer = null;
    }
    const delBtn = $('btnDeleteProfile');
    if (delBtn) delBtn.textContent = 'DELETE';
  }

  function renderProfileSelector() {
    const sel = $('selProfile');
    if (!sel) return;
    sel.innerHTML = '';
    const entries = profilesList.length > 0
      ? profilesList
      : [{ name: DEFAULT_PROFILE_NAME, isDefault: true, layout: defaultControlsLayout }];

    for (const p of entries) {
      const opt = document.createElement('option');
      opt.value = p.name;
      opt.textContent = p.isDefault ? `${p.name} (Read-Only)` : p.name;
      if (p.name === activeProfileName) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.value = activeProfileName;

    const onDefault = isDefaultProfile(activeProfileName);
    const renameBtn = $('btnRenameProfile');
    const delBtn = $('btnDeleteProfile');
    if (renameBtn) renameBtn.disabled = onDefault;
    if (delBtn) delBtn.disabled = onDefault;
    if (onDefault) disarmDeleteProfileBtn();
  }

  function computeDefaultSituationLayout(sitId, actions) {
    const bundled = defaultControlsLayout && defaultControlsLayout.situations && defaultControlsLayout.situations[sitId];
    if (bundled && bundled.enabled) {
      return {
        enabled: true,
        pinned: [...(bundled.pinned || [])],
        sections: (bundled.sections || []).map((s) => ({ title: s.title, actions: [...(s.actions || [])] }))
      };
    }
    const sitMeta = SIT_BY_ID.get(sitId);
    const baseSitId = (sitMeta && sitMeta.seedFrom) ? sitMeta.seedFrom : sitId;
    const pinned = resolvePinnedActions(actions, baseSitId).map((p) => p.actionName);
    const sections = buildSections('MAIN', actions, baseSitId).map((sec) => ({
      title: sec.title,
      actions: sec.buttons.map((b) => b.actionName)
    }));
    if (sections.length === 0) {
      sections.push({ title: 'MAIN CONTROLS', actions: [] });
    }
    return { enabled: true, pinned, sections };
  }

  function getEffectiveSituationDraft(sitId) {
    const saved = draftLayout.situations && draftLayout.situations[sitId];
    if (saved && saved.enabled) {
      return { isCustom: true, data: saved };
    }
    const { actions } = getEditorActionsCatalog();
    const sitMeta = SIT_BY_ID.get(sitId);
    if (sitMeta && sitMeta.optional) {
      return { isCustom: false, data: { enabled: false, pinned: [], sections: [] } };
    }
    return { isCustom: false, data: computeDefaultSituationLayout(sitId, actions) };
  }

  function ensureCustomEnabledForActive() {
    if (!draftLayout.situations) draftLayout.situations = {};
    const cur = draftLayout.situations[activeSitId];
    if (!cur || !cur.enabled) {
      const { actions } = getEditorActionsCatalog();
      draftLayout.situations[activeSitId] = computeDefaultSituationLayout(activeSitId, actions);
    }
    if (draftLayout.situations[activeSitId].sections.length === 0) {
      draftLayout.situations[activeSitId].sections.push({ title: 'MAIN CONTROLS', actions: [] });
    }
    if (activeSectionIdx >= draftLayout.situations[activeSitId].sections.length) {
      activeSectionIdx = 0;
    }
    markDirty(true);
    return draftLayout.situations[activeSitId];
  }

  function markDirty(dirty) {
    isDirty = dirty;
    const badge = $('editorDirtyBadge');
    badge.textContent = dirty ? 'UNSAVED CHANGES' : 'SYNCED';
    setPillTone(badge, dirty ? 'amber' : 'green');
  }

  function wsSend(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  // ===================== API CALLS =====================
  async function loadBridgeInfo(retryAttempt = 0) {
    try {
      const res = await fetch('/api/bridge-info', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      bridgeInfo = await res.json();
      if (bridgeInfo.version && bridgeInfo.version.display) {
        $('versionBadge').textContent = bridgeInfo.version.display;
        $('helpModalSubtitle').textContent = `Installed version ${bridgeInfo.version.display}`;
      }
      if (bridgeInfo.dataDir) {
        $('helpDataDir').textContent = bridgeInfo.dataDir;
      }
      if (bridgeInfo.updateInfo) {
        renderUpdateInfo(bridgeInfo.updateInfo);
      }
      if (bridgeInfo.usbUpdateState && bridgeInfo.usbUpdateState.message) {
        renderUsbUpdateState(bridgeInfo.usbUpdateState, false);
      }
      if (bridgeInfo.localUrl) {
        $('localUrlPill').textContent = bridgeInfo.localUrl;
      }
      if (bridgeInfo.config) applyConfigToForm(bridgeInfo.config);
      if (bridgeInfo.status) {
        bridgeStatus = bridgeInfo.status;
        renderConnectionStatus();
      }
      if (bridgeInfo.actions) liveActionsState = bridgeInfo.actions;
      if (bridgeInfo.cachedLiveActions) cachedLiveActions = bridgeInfo.cachedLiveActions;
      if (bridgeInfo.controlsProfiles) {
        applyProfilesState(bridgeInfo.controlsProfiles);
      } else if (bridgeInfo.controlsLayout && !isDirty) {
        draftLayout = cloneLayout(bridgeInfo.controlsLayout);
      }
      $('statClients').textContent = String(bridgeInfo.clients || 0);
      renderLanEndpoints();
      renderEditorAll();
    } catch (_) {
      if (retryAttempt < 4) {
        setTimeout(() => loadBridgeInfo(retryAttempt + 1), 1000);
      }
    }
  }

  function renderUsbUpdateState(state, showToastFeedback = true) {
    if (!state) return;
    const updateBtn = $('btnUpdateUsbTablets');
    if (updateBtn) {
      updateBtn.disabled = state.state === 'updating';
      updateBtn.textContent = state.state === 'updating' ? 'UPDATING...' : 'UPDATE TABLETS';
    }

    if (!state.message) {
      if (state.state === 'idle') clearUsbBanner();
      return;
    }

    // Ignore stale completed messages (>10s old) on reconnect/reload
    let autoClearMs = 10000;
    if (state.state === 'updating') {
      autoClearMs = 0;
    } else if (state.updatedAt) {
      const ageMs = Date.now() - Date.parse(state.updatedAt);
      if (Number.isFinite(ageMs) && ageMs >= 10000) {
        clearUsbBanner();
        return;
      }
      if (Number.isFinite(ageMs) && ageMs > 0) {
        autoClearMs = Math.max(1000, 10000 - ageMs);
      }
    }

    let tone = 'ok';
    if (state.state === 'updating' || state.state === 'idle') {
      tone = 'warn';
    } else if (state.state === 'error') {
      tone = 'err';
    }
    showUsbBanner(state.message, tone, autoClearMs);

    if (showToastFeedback) {
      showToast(state.message, tone);
    }
    if (state.state === 'updated' || state.state === 'error' || state.state === 'up_to_date') {
      refreshUsbDevices();
    }
  }

  async function refreshUsbDevices() {
    const listEl = $('usbDevicesList');
    const apkBadge = $('usbTargetApkBadge');
    try {
      const res = await fetch('/api/usb/devices');
      const data = await res.json();
      if (apkBadge) {
        if (data.targetApk && data.targetApk.versionName) {
          apkBadge.textContent = `TARGET APK v${data.targetApk.versionName}`;
          setPillTone(apkBadge, 'cyan');
        } else if (data.targetApk) {
          apkBadge.textContent = 'TARGET APK READY';
          setPillTone(apkBadge, 'cyan');
        } else {
          apkBadge.textContent = 'NO BUNDLED APK';
          setPillTone(apkBadge, 'off');
        }
      }
      if (!data.adbAvailable || data.error) {
        listEl.innerHTML = `<div class="empty-note">${escapeHtml(data.error || 'ADB unavailable')}</div>`;
        return;
      }
      if (!data.devices || data.devices.length === 0) {
        listEl.innerHTML = '<div class="empty-note">No USB Android tablets detected. Connect a tablet with USB Debugging enabled and tap REFRESH USB.</div>';
        return;
      }
      const targetVer = data.targetApk && data.targetApk.versionName ? data.targetApk.versionName : '';
      listEl.innerHTML = '';
      for (const dev of data.devices) {
        const card = document.createElement('div');
        card.className = 'usb-card';
        let pillClass = 'pill-green';
        let pillText = `v${dev.versionName || '?'}`;
        let metaText = 'Up to date';

        if (!dev.authorized) {
          pillClass = 'pill-amber';
          pillText = dev.state.toUpperCase();
          metaText = 'Unlock tablet and approve USB Debugging prompt';
        } else if (!dev.installed) {
          pillClass = 'pill-amber';
          pillText = targetVer ? `INSTALL v${targetVer}` : 'NOT INSTALLED';
          metaText = data.targetApk
            ? `App not installed — click UPDATE TABLETS to install v${targetVer || 'latest'}`
            : 'Authorized — no bundled APK available';
        } else if (dev.updateNeeded) {
          pillClass = 'pill-amber';
          pillText = `v${dev.versionName || '?'} -> v${targetVer || 'NEW'}`;
          metaText = 'Update available — will auto-update or click UPDATE TABLETS now';
        }

        card.innerHTML = `
          <div class="usb-card-top">
            <span class="usb-serial">SERIAL: ${escapeHtml(dev.serial)}</span>
            <span class="pill ${pillClass}">${escapeHtml(pillText)}</span>
          </div>
          <div class="usb-meta">${escapeHtml(metaText)}</div>
        `;
        listEl.appendChild(card);
      }
    } catch (err) {
      listEl.innerHTML = `<div class="empty-note">USB query failed: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function restartAdbNow() {
    const btn = $('btnRestartAdb');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'RESTARTING...';
    }
    showToast('Restarting ADB server and re-scanning USB tablets...', 'warn');
    try {
      const res = await fetch('/api/usb/restart-adb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (data.usbUpdateState && data.usbUpdateState.message) {
        renderUsbUpdateState(data.usbUpdateState, true);
      } else if (data.ok) {
        const count = Array.isArray(data.devices) ? data.devices.length : 0;
        showToast(`ADB restarted — found ${count} USB tablet(s).`, count > 0 ? 'ok' : 'warn');
      } else {
        showToast(data.error || 'Could not restart ADB server.', 'err');
      }
      await refreshUsbDevices();
    } catch (err) {
      showToast(`ADB restart error: ${err.message}`, 'err');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'RESTART ADB';
      }
    }
  }

  async function updateUsbTabletsNow() {
    const btn = $('btnUpdateUsbTablets');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'CHECKING...';
    }
    try {
      const res = await fetch('/api/usb/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (data.usbUpdateState && data.usbUpdateState.message) {
        renderUsbUpdateState(data.usbUpdateState, true);
      } else if (!data.ok) {
        showToast(data.error || 'USB tablet update failed', 'err');
      }
      await refreshUsbDevices();
    } catch (err) {
      showToast(`USB update error: ${err.message}`, 'err');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'UPDATE TABLETS';
      }
    }
  }

  async function syncUsbAfterProfileChange(prefixText = '') {
    const saveBtn = $('btnSaveAndSync');
    const quickBtn = $('btnQuickSyncUsb');
    const panelBtn = $('btnSyncUsbPanel');
    if (saveBtn) saveBtn.disabled = true;
    if (quickBtn) quickBtn.disabled = true;
    if (panelBtn) panelBtn.disabled = true;
    try {
      let usbData = null;
      try {
        const res = await fetch('/api/usb/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
        usbData = await res.json();
      } catch (_) {}

      const prefix = prefixText ? `${prefixText} ` : '';
      if (usbData && usbData.ok && usbData.syncedCount > 0) {
        const msg = `${prefix}Synced live to Wi-Fi clients + ${usbData.syncedCount} USB tablet(s)!`;
        showUsbBanner(`Synced controls layout & adb reverse to ${usbData.syncedCount} USB tablet(s)!`, 'ok', 10000);
        showToast(msg, 'ok');
        await refreshUsbDevices();
      } else if (usbData && usbData.error && /unauthorized|failed/i.test(usbData.error)) {
        showUsbBanner(usbData.error, 'warn', 10000);
        showToast(`${prefix}Synced live to Wi-Fi clients (USB: ${usbData.error})`, 'warn');
        await refreshUsbDevices();
      } else {
        showToast(`${prefix}Synced live to all connected clients!`, 'ok');
      }
      return true;
    } finally {
      if (saveBtn) saveBtn.disabled = false;
      if (quickBtn) quickBtn.disabled = false;
      if (panelBtn) panelBtn.disabled = false;
    }
  }

  async function saveProfileToServer(name, layout, { overwrite = false } = {}) {
    const res = await fetch('/api/controls-profiles/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, layout, overwrite })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      const err = new Error(data.error || 'Failed to save profile.');
      err.conflict = Boolean(data.conflict);
      err.existingName = data.existingName || '';
      throw err;
    }
    applyProfilesState(data, { forceDraftReload: true });
    renderEditorAll();
    return data;
  }

  async function selectProfileOnServer(name, toastPrefix = '') {
    const res = await fetch('/api/controls-profiles/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Failed to switch profile.');
    }
    applyProfilesState(data, { forceDraftReload: true });
    renderEditorAll();
    await syncUsbAfterProfileChange(toastPrefix || `Switched to profile "${data.activeProfile}".`);
    return data;
  }

  async function syncUsbNow(includeDraftSave) {
    const saveBtn = $('btnSaveAndSync');
    $('btnQuickSyncUsb').disabled = true;
    $('btnSyncUsbPanel').disabled = true;
    if (saveBtn) saveBtn.disabled = true;
    try {
      const payload = includeDraftSave ? { layout: draftLayout } : {};
      const res = await fetch('/api/usb/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (includeDraftSave && data.layoutUpdatedAt) {
        draftLayout.updatedAt = data.layoutUpdatedAt;
        markDirty(false);
      }
      if (data.ok) {
        const msg = `Synced controls layout & adb reverse to ${data.syncedCount} USB tablet(s)!`;
        showUsbBanner(msg, 'ok', 10000);
        showToast(msg, 'ok');
      } else {
        const msg = data.error || 'USB sync failed';
        showUsbBanner(msg, 'warn', 10000);
        showToast(msg, 'warn');
      }
      await refreshUsbDevices();
    } catch (err) {
      showToast(`USB sync error: ${err.message}`, 'err');
    } finally {
      $('btnQuickSyncUsb').disabled = false;
      $('btnSyncUsbPanel').disabled = false;
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ===================== OVERVIEW RENDERING =====================
  function applyConfigToForm(cfg) {
    if (!cfg) return;
    $('scHost').value = cfg.scHost || '127.0.0.1';
    $('scPort').value = String(cfg.scPort || 2942);
    $('scPassphrase').placeholder = cfg.hasPassphrase
      ? 'Saved on PC (leave blank to keep, or enter new)'
      : 'Paste passphrase from Star Citizen';
    $('uiFpsCap').value = String(cfg.uiFpsCap || 15);
  }

  function renderConnectionStatus() {
    const dot = $('statusDot');
    const sub = $('statusSubtitle');
    const pill = $('connStatusPill');

    switch (bridgeStatus.type) {
      case 'CONNECTED': {
        const ep = String(bridgeStatus.endpoint || '');
        const isLocal = ep.startsWith('127.0.0.1:') || ep.startsWith('localhost:');
        dot.style.color = 'var(--green)';
        sub.textContent = isLocal
          ? 'LIVE STAR CITIZEN TELEMETRY • USB CONNECTION'
          : 'LIVE STAR CITIZEN TELEMETRY • LAN WIFI CONNECTION';
        pill.textContent = 'LIVE CONNECTED';
        setPillTone(pill, 'green');
        break;
      }
      case 'CONNECTING':
        dot.style.color = 'var(--amber)';
        sub.textContent = `CONNECTING TO ${bridgeStatus.endpoint}...`;
        pill.textContent = 'CONNECTING';
        setPillTone(pill, 'amber');
        break;
      case 'RECONNECTING':
        dot.style.color = 'var(--amber)';
        sub.textContent = `RETRYING ${bridgeStatus.endpoint} (${bridgeStatus.retrySeconds}s): ${bridgeStatus.reason}`;
        pill.textContent = 'RECONNECTING';
        setPillTone(pill, 'amber');
        break;
      case 'AUTH_FAILED':
        dot.style.color = 'var(--red)';
        sub.textContent = `AUTH FAILED: ${bridgeStatus.message}`;
        pill.textContent = 'AUTH FAILED';
        setPillTone(pill, 'red');
        break;
      default:
        dot.style.color = 'var(--text-muted)';
        sub.textContent = 'DISCONNECTED — ENTER PASSPHRASE AND CLICK CONNECT';
        pill.textContent = 'DISCONNECTED';
        setPillTone(pill, 'off');
        break;
    }

    const cat = getEditorActionsCatalog();
    $('statActions').textContent = `${cat.actions.length} (${cat.source})`;
  }

  function renderSnapshotSummary() {
    const frame = latestSnapshot && latestSnapshot.frame ? latestSnapshot.frame : null;
    if (!frame) {
      $('statVehicle').textContent = '---';
      $('statSituation').textContent = '---';
      return;
    }
    const sit = resolveSituational(frame, false);
    const vehicle = frame.vehicle && frame.vehicle.state ? frame.vehicle.state : null;
    $('statVehicle').textContent = (!sit.isOnFootOrUnknown && vehicle && vehicle.name)
      ? vehicle.name
      : (frame.actor && frame.actor.state ? frame.actor.state.player_name || 'ON FOOT' : 'IN GAME');
    $('statSituation').textContent = sit.situationBadge;
  }

  function renderLanEndpoints() {
    const listEl = $('lanEndpointsList');
    const qrBox = $('qrBox');
    const endpoints = (bridgeInfo && bridgeInfo.lanEndpoints) ? bridgeInfo.lanEndpoints : [];
    if (endpoints.length === 0) {
      listEl.innerHTML = '<div class="empty-note">No LAN IPv4 addresses detected (use http://127.0.0.1:8080 locally).</div>';
      qrBox.innerHTML = '<div class="qr-placeholder">No LAN IP</div>';
      return;
    }
    if (selectedLanIdx >= endpoints.length) selectedLanIdx = 0;

    listEl.innerHTML = '';
    endpoints.forEach((ep, idx) => {
      const row = document.createElement('div');
      row.className = 'lan-item' + (idx === selectedLanIdx ? ' selected' : '');
      row.innerHTML = `
        <div>
          <div class="lan-url">${escapeHtml(ep.url)}</div>
          <div class="lan-name">${escapeHtml(ep.name)}</div>
        </div>
        <button class="btn btn-sm" type="button">COPY</button>
      `;
      row.addEventListener('click', (e) => {
        if (e.target.tagName === 'BUTTON') {
          navigator.clipboard.writeText(ep.url).then(() => showToast(`Copied ${ep.url}`, 'ok')).catch(() => {});
          return;
        }
        selectedLanIdx = idx;
        renderLanEndpoints();
      });
      listEl.appendChild(row);
    });

    const active = endpoints[selectedLanIdx];
    qrBox.innerHTML = active.qrSvg || '<div class="qr-placeholder">QR Unavailable</div>';
  }

  // ===================== CONTROLS EDITOR RENDERING =====================
  function populateCopyFromAndCategories() {
    const copySel = $('selCopyFrom');
    const prevCopy = copySel.value;
    copySel.innerHTML = '<option value="">Copy layout from...</option>';
    for (const s of ALL_SITUATIONS) {
      if (s.id === activeSitId) continue;
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.title;
      copySel.appendChild(opt);
    }
    copySel.value = prevCopy;

    const copySecSel = $('selCopySectionFrom');
    if (copySecSel) {
      copySecSel.innerHTML = '<option value="">Copy section from...</option>';
      for (const s of ALL_SITUATIONS) {
        if (s.id === activeSitId) continue;
        const srcEff = getEffectiveSituationDraft(s.id);
        const srcPinned = srcEff.data.pinned || [];
        const srcSections = srcEff.data.sections || [];
        if (srcPinned.length === 0 && srcSections.length === 0) continue;

        const grp = document.createElement('optgroup');
        grp.label = s.title;

        if (srcPinned.length > 0) {
          const pinOpt = document.createElement('option');
          pinOpt.value = JSON.stringify({ sitId: s.id, kind: 'pinned' });
          pinOpt.textContent = `★ PINNED FAVOURITES BAR (${srcPinned.length})`;
          grp.appendChild(pinOpt);
        }

        srcSections.forEach((sec, idx) => {
          const secOpt = document.createElement('option');
          secOpt.value = JSON.stringify({ sitId: s.id, kind: 'section', sectionIdx: idx });
          secOpt.textContent = `${sec.title} (${(sec.actions || []).length})`;
          grp.appendChild(secOpt);
        });

        copySecSel.appendChild(grp);
      }
      copySecSel.value = '';
    }

    const catSel = $('selCategoryFilter');
    const prevCat = catSel.value;
    const { actions } = getEditorActionsCatalog();
    const cats = [...new Set(actions.map((a) => (a.category || 'UNCATEGORIZED').trim() || 'UNCATEGORIZED'))].sort();
    catSel.innerHTML = '<option value="">All Categories</option>';
    for (const c of cats) {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c;
      catSel.appendChild(opt);
    }
    if (cats.includes(prevCat)) catSel.value = prevCat;
  }

  function renderSituationSidebar() {
    const renderGroup = (containerId, list) => {
      const el = $(containerId);
      el.innerHTML = '';
      for (const s of list) {
        const eff = getEffectiveSituationDraft(s.id);
        const pinCount = eff.data.pinned.length;
        const mainCount = eff.data.sections.reduce((acc, sec) => acc + sec.actions.length, 0);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sit-item' + (s.id === activeSitId ? ' active' : '');
        const badgeTxt = eff.isCustom ? 'CUSTOM' : (s.optional ? 'OFF' : 'AUTO');
        btn.innerHTML = `
          <div class="sit-item-top">
            <span class="sit-item-name">${escapeHtml(s.title)}</span>
            <span class="sit-item-badge ${eff.isCustom ? 'custom' : ''}">${badgeTxt}</span>
          </div>
          <div class="sit-item-counts">${eff.isCustom || !s.optional ? `${pinCount} PIN • ${mainCount} MAIN` : 'Inherits active mode'}</div>
        `;
        btn.addEventListener('click', () => {
          activeSitId = s.id;
          activeSectionIdx = 0;
          $('chkHideEmotes').checked = !s.onFoot;
          renderEditorAll();
        });
        el.appendChild(btn);
      }
    };
    renderGroup('situationListMain', STANDARD_SITUATIONS);
    renderGroup('situationListSeats', OPTIONAL_SEAT_SITUATIONS);
  }

  function renderEditorAll() {
    const cat = getEditorActionsCatalog();
    const srcBadge = $('editorSourceBadge');
    srcBadge.textContent = cat.label;
    setPillTone(srcBadge, cat.tone);
    $('statActions').textContent = `${cat.actions.length} (${cat.source})`;

    populateCopyFromAndCategories();
    renderSituationSidebar();

    const sitMeta = SIT_BY_ID.get(activeSitId);
    const eff = getEffectiveSituationDraft(activeSitId);
    $('activeSitTitle').textContent = sitMeta.title;
    $('activeSitId').textContent = sitMeta.id;
    $('chkEnableCustom').checked = eff.isCustom;
    $('lblEnableCustom').textContent = sitMeta.optional ? 'Enable Custom Seat Override' : 'Use Custom Layout';

    const noteEl = $('seatOverrideNote');
    if (sitMeta.optional) {
      noteEl.textContent = sitMeta.note;
      noteEl.classList.remove('hidden');
    } else {
      noteEl.classList.add('hidden');
    }

    const sections = eff.data.sections || [];
    if (activeSectionIdx >= sections.length) activeSectionIdx = Math.max(0, sections.length - 1);
    const targetSec = sections[activeSectionIdx];
    $('targetSectionHint').textContent = targetSec ? `MAIN target: ${targetSec.title}` : 'MAIN target: (auto section)';

    renderAvailableActionsPicker(cat.actions, eff.data);
    renderActiveLayoutPreview(eff);
  }

  function renderAvailableActionsPicker(actions, sitData) {
    const listEl = $('availableActionsList');
    const search = $('inputActionSearch').value.trim().toLowerCase();
    const catFilter = $('selCategoryFilter').value;
    const hideEmotes = $('chkHideEmotes').checked;
    const onlyUnselected = $('chkOnlyUnselected').checked;

    const pinnedSet = new Set(sitData.pinned || []);
    const mainSet = new Set((sitData.sections || []).flatMap((s) => s.actions || []));

    const filtered = (actions || []).filter((a) => {
      if (hideEmotes && isEmoteAction(a)) return false;
      const aCat = (a.category || 'UNCATEGORIZED').trim() || 'UNCATEGORIZED';
      if (catFilter && aCat !== catFilter) return false;
      if (onlyUnselected && (pinnedSet.has(a.action_name) || mainSet.has(a.action_name))) return false;
      if (search) {
        const lbl = getLabelForAction(a.action_name).toLowerCase();
        const raw = String(a.action_name || '').toLowerCase();
        if (!lbl.includes(search) && !raw.includes(search) && !aCat.toLowerCase().includes(search)) return false;
      }
      return true;
    }).sort((a, b) => String(a.action_name).localeCompare(String(b.action_name)));

    $('pickerCount').textContent = `${filtered.length} of ${actions.length}`;
    listEl.innerHTML = '';

    if (filtered.length === 0) {
      if (liveActionsState.error) {
        listEl.innerHTML = `<div class="empty-note" style="color: var(--amber)">Actions error: ${escapeHtml(liveActionsState.error)}<br/><br/>Make sure <b>Game Telemetry Actions</b> is enabled in Star Citizen Options.</div>`;
      } else if (actions.length === 0) {
        listEl.innerHTML = '<div class="empty-note">No actions loaded yet. Connect to Star Citizen (with <b>Game Telemetry Actions = Yes</b>) on the Overview &amp; Setup tab.</div>';
      } else {
        listEl.innerHTML = '<div class="empty-note">No actions match your current search/filter.</div>';
      }
      return;
    }

    for (const a of filtered) {
      const inPin = pinnedSet.has(a.action_name);
      const inMain = mainSet.has(a.action_name);
      const isImp = isActionImportant(a.action_name);
      const row = document.createElement('div');
      row.className = 'action-row' + (inPin ? ' is-pinned' : '') + (inMain ? ' is-main' : '') + (isImp ? ' is-important' : '');
      row.draggable = true;
      row.addEventListener('dragstart', (e) => {
        if (document.activeElement && document.activeElement.classList.contains('action-label-input')) {
          e.preventDefault();
          return;
        }
        startActionDrag(e, row, { actionName: a.action_name, from: 'picker' });
      });
      row.addEventListener('dragend', () => endActionDrag(row));

      const info = document.createElement('div');
      info.className = 'action-info';

      const lblRow = document.createElement('div');
      lblRow.className = 'action-label-row';

      const lblInput = document.createElement('input');
      lblInput.type = 'text';
      lblInput.className = 'action-label-input';
      lblInput.value = getLabelForAction(a.action_name);
      lblInput.title = 'Click to rename button label globally';
      lblInput.addEventListener('change', () => {
        const val = lblInput.value.trim();
        const def = TelemetryFormatters.formatActionLabel(a.action_name);
        if (!draftLayout.labels) draftLayout.labels = {};
        if (!val || val === def) {
          delete draftLayout.labels[a.action_name];
        } else {
          draftLayout.labels[a.action_name] = val;
        }
        markDirty(true);
        renderEditorAll();
      });
      lblRow.appendChild(lblInput);

      if (a.holdable) {
        const holdTag = document.createElement('span');
        holdTag.className = 'tag-hold';
        holdTag.textContent = 'HOLD';
        lblRow.appendChild(holdTag);
      }

      const rawLine = document.createElement('div');
      rawLine.className = 'action-raw';
      rawLine.textContent = `${a.action_name}  •  ${a.category || 'GENERAL'}`;

      info.appendChild(lblRow);
      info.appendChild(rawLine);

      const btns = document.createElement('div');
      btns.className = 'action-btns';

      const btnImp = document.createElement('button');
      btnImp.type = 'button';
      btnImp.className = 'mini-toggle' + (isImp ? ' imp-on' : '');
      btnImp.textContent = isImp ? '★' : '☆';
      btnImp.title = isImp
        ? 'Marked as Important button (click to unmark)'
        : 'Mark as Important button (high-visibility highlight in Controls)';
      btnImp.addEventListener('click', () => toggleActionImportant(a.action_name));

      const btnPin = document.createElement('button');
      btnPin.type = 'button';
      btnPin.className = 'mini-toggle' + (inPin ? ' pin-on' : '');
      btnPin.textContent = inPin ? 'PIN ✓' : 'PIN';
      btnPin.addEventListener('click', () => toggleActionPinned(a.action_name));

      const btnMain = document.createElement('button');
      btnMain.type = 'button';
      btnMain.className = 'mini-toggle' + (inMain ? ' main-on' : '');
      btnMain.textContent = inMain ? 'MAIN ✓' : 'MAIN';
      btnMain.addEventListener('click', () => toggleActionInMain(a.action_name));

      btns.appendChild(btnImp);
      btns.appendChild(btnPin);
      btns.appendChild(btnMain);

      row.appendChild(info);
      row.appendChild(btns);
      listEl.appendChild(row);
    }
  }

  function clearAllDropIndicators() {
    document.querySelectorAll('.drop-before, .drop-after, .drop-target-active').forEach((el) => {
      el.classList.remove('drop-before', 'drop-after', 'drop-target-active');
    });
  }

  function startActionDrag(e, el, payload) {
    dragState = payload;
    el.classList.add('is-dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      try {
        e.dataTransfer.setData('text/plain', payload.actionName);
      } catch (_) {}
    }
  }

  function endActionDrag(el) {
    if (el) el.classList.remove('is-dragging');
    dragState = null;
    clearAllDropIndicators();
  }

  function bindDropZone(zoneEl, targetType, targetSectionIdx) {
    zoneEl.addEventListener('dragover', (e) => {
      if (!dragState) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      zoneEl.classList.add('drop-target-active');
    });
    zoneEl.addEventListener('dragleave', (e) => {
      if (!zoneEl.contains(e.relatedTarget)) {
        zoneEl.classList.remove('drop-target-active');
      }
    });
    zoneEl.addEventListener('drop', (e) => {
      if (!dragState) return;
      e.preventDefault();
      e.stopPropagation();
      const payload = dragState;
      dragState = null;
      clearAllDropIndicators();
      dropActionAt(payload, targetType, targetSectionIdx, null);
    });
  }

  function renderActiveLayoutPreview(eff) {
    const pinnedList = $('pinnedEditorList');
    const pinnedBlock = pinnedList.closest('.pinned-block');
    const sectionsList = $('sectionsEditorList');
    const pinned = eff.data.pinned || [];
    const sections = eff.data.sections || [];

    if (pinnedBlock && !pinnedBlock.dataset.dndBound) {
      pinnedBlock.dataset.dndBound = '1';
      bindDropZone(pinnedBlock, 'pinned', -1);
    }

    $('pinnedCountBadge').textContent = `${pinned.length} items`;
    pinnedList.innerHTML = '';
    if (pinned.length === 0) {
      pinnedList.innerHTML = '<span class="empty-note">No pinned actions. Drag actions here or click PIN to add.</span>';
    } else {
      pinned.forEach((actionName, idx) => {
        pinnedList.appendChild(createActionChip({
          actionName,
          isPinned: true,
          sectionIdx: -1,
          idx,
          onRemove: () => removePinned(actionName)
        }));
      });
    }

    sectionsList.innerHTML = '';
    if (sections.length === 0) {
      sectionsList.innerHTML = '<div class="empty-note">No MAIN sections configured. Enable custom layout or click + ADD SECTION.</div>';
      return;
    }

    sections.forEach((sec, sIdx) => {
      const card = document.createElement('div');
      card.className = 'layout-block' + (sIdx === activeSectionIdx ? ' active-target' : '');
      card.addEventListener('click', () => {
        if (activeSectionIdx !== sIdx) {
          activeSectionIdx = sIdx;
          renderEditorAll();
        }
      });
      bindDropZone(card, 'section', sIdx);

      const hdr = document.createElement('div');
      hdr.className = 'layout-block-header';

      const titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.className = 'section-title-input';
      titleInput.value = sec.title;
      titleInput.addEventListener('click', (e) => e.stopPropagation());
      titleInput.addEventListener('change', () => {
        const sit = ensureCustomEnabledForActive();
        if (sit.sections[sIdx]) {
          sit.sections[sIdx].title = titleInput.value.trim().toUpperCase() || 'CONTROLS';
          renderEditorAll();
        }
      });

      const secBtns = document.createElement('div');
      secBtns.className = 'btn-row compact';

      const mkBtn = (txt, title, fn) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-sm';
        b.textContent = txt;
        b.title = title;
        b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
        return b;
      };

      secBtns.appendChild(mkBtn('▲', 'Move section up', () => moveSection(sIdx, -1)));
      secBtns.appendChild(mkBtn('▼', 'Move section down', () => moveSection(sIdx, 1)));
      secBtns.appendChild(mkBtn('✕', 'Delete section', () => deleteSection(sIdx)));

      hdr.appendChild(titleInput);
      hdr.appendChild(secBtns);

      const chips = document.createElement('div');
      chips.className = 'chip-list';
      if (!sec.actions || sec.actions.length === 0) {
        chips.innerHTML = '<span class="empty-note">Empty section — drag actions here or click MAIN to add.</span>';
      } else {
        sec.actions.forEach((actionName, aIdx) => {
          chips.appendChild(createActionChip({
            actionName,
            isPinned: false,
            sectionIdx: sIdx,
            idx: aIdx,
            onRemove: () => removeActionFromSection(sIdx, actionName)
          }));
        });
      }

      card.appendChild(hdr);
      card.appendChild(chips);
      sectionsList.appendChild(card);
    });
  }

  function createActionChip({ actionName, isPinned, sectionIdx, idx, onRemove }) {
    const isImp = isActionImportant(actionName);
    const chip = document.createElement('span');
    chip.className = 'layout-chip' + (isPinned ? ' pinned' : '') + (isImp ? ' important' : '');
    chip.title = `${actionName} — drag to reorder or move between sections / favourites`;
    chip.draggable = true;

    const grip = document.createElement('span');
    grip.className = 'chip-grip';
    grip.textContent = '⋮⋮';
    chip.appendChild(grip);

    const lbl = document.createElement('span');
    lbl.textContent = getLabelForAction(actionName);
    chip.appendChild(lbl);

    const star = document.createElement('button');
    star.type = 'button';
    star.className = 'chip-ctrl star' + (isImp ? ' active' : '');
    star.textContent = isImp ? '★' : '☆';
    star.title = isImp
      ? 'Important button — click to unmark'
      : 'Mark as Important button (high-visibility highlight in Controls)';
    star.addEventListener('click', (e) => { e.stopPropagation(); toggleActionImportant(actionName); });
    chip.appendChild(star);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'chip-ctrl remove';
    del.textContent = '✕';
    del.title = 'Remove action';
    del.addEventListener('click', (e) => { e.stopPropagation(); onRemove(); });
    chip.appendChild(del);

    chip.addEventListener('dragstart', (e) => {
      e.stopPropagation();
      startActionDrag(e, chip, {
        actionName,
        from: isPinned ? 'pinned' : 'section',
        fromSectionIdx: sectionIdx,
        fromIndex: idx
      });
    });
    chip.addEventListener('dragend', () => endActionDrag(chip));

    chip.addEventListener('dragover', (e) => {
      if (!dragState) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      const parentBlock = chip.closest('.layout-block');
      if (parentBlock) parentBlock.classList.add('drop-target-active');
      if (dragState.actionName === actionName) return;
      const rect = chip.getBoundingClientRect();
      const after = e.clientX > (rect.left + rect.width / 2);
      chip.classList.toggle('drop-before', !after);
      chip.classList.toggle('drop-after', after);
    });

    chip.addEventListener('dragleave', () => {
      chip.classList.remove('drop-before', 'drop-after');
    });

    chip.addEventListener('drop', (e) => {
      if (!dragState) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = chip.getBoundingClientRect();
      const after = e.clientX > (rect.left + rect.width / 2);
      const payload = dragState;
      dragState = null;
      clearAllDropIndicators();
      if (payload.actionName === actionName) return;
      dropActionAt(payload, isPinned ? 'pinned' : 'section', sectionIdx, after ? idx + 1 : idx);
    });

    return chip;
  }

  function dropActionAt(payload, targetType, targetSectionIdx, targetIndex) {
    if (!payload || !payload.actionName) return;
    const sit = ensureCustomEnabledForActive();
    const actionName = payload.actionName;

    // Determine if moving within the exact same container so we adjust index after removal
    const sameContainer =
      (targetType === 'pinned' && payload.from === 'pinned') ||
      (targetType === 'section' && payload.from === 'section' && payload.fromSectionIdx === targetSectionIdx);

    let insertIdx = targetIndex;
    if (sameContainer && typeof insertIdx === 'number' && typeof payload.fromIndex === 'number') {
      if (payload.fromIndex < insertIdx) insertIdx -= 1;
    }

    // Remove from pinned and every section to guarantee zero duplicates
    sit.pinned = sit.pinned.filter((a) => a !== actionName);
    for (const sec of sit.sections) {
      sec.actions = sec.actions.filter((a) => a !== actionName);
    }

    if (targetType === 'pinned') {
      const idx = (typeof insertIdx === 'number')
        ? Math.max(0, Math.min(insertIdx, sit.pinned.length))
        : sit.pinned.length;
      sit.pinned.splice(idx, 0, actionName);
    } else {
      if (sit.sections.length === 0) sit.sections.push({ title: 'MAIN CONTROLS', actions: [] });
      const sIdx = Math.max(0, Math.min(targetSectionIdx, sit.sections.length - 1));
      const list = sit.sections[sIdx].actions;
      const idx = (typeof insertIdx === 'number')
        ? Math.max(0, Math.min(insertIdx, list.length))
        : list.length;
      list.splice(idx, 0, actionName);
      activeSectionIdx = sIdx;
    }

    renderEditorAll();
  }

  // ===================== EDITOR MUTATIONS =====================
  function toggleActionPinned(actionName) {
    const sit = ensureCustomEnabledForActive();
    const idx = sit.pinned.indexOf(actionName);
    if (idx >= 0) {
      sit.pinned.splice(idx, 1);
    } else {
      // Remove from MAIN sections to guarantee zero duplicates
      for (const sec of sit.sections) {
        sec.actions = sec.actions.filter((a) => a !== actionName);
      }
      sit.pinned.push(actionName);
    }
    renderEditorAll();
  }

  function toggleActionInMain(actionName) {
    const sit = ensureCustomEnabledForActive();
    let found = false;
    for (const sec of sit.sections) {
      const idx = sec.actions.indexOf(actionName);
      if (idx >= 0) {
        sec.actions.splice(idx, 1);
        found = true;
      }
    }
    if (!found) {
      // Remove from pinned to avoid duplicates
      sit.pinned = sit.pinned.filter((a) => a !== actionName);
      if (sit.sections.length === 0) sit.sections.push({ title: 'MAIN CONTROLS', actions: [] });
      const target = sit.sections[Math.min(activeSectionIdx, sit.sections.length - 1)];
      target.actions.push(actionName);
    }
    renderEditorAll();
  }

  function removePinned(actionName) {
    const sit = ensureCustomEnabledForActive();
    sit.pinned = sit.pinned.filter((a) => a !== actionName);
    renderEditorAll();
  }

  function moveSection(sIdx, delta) {
    const sit = ensureCustomEnabledForActive();
    const next = sIdx + delta;
    if (next < 0 || next >= sit.sections.length) return;
    const [sec] = sit.sections.splice(sIdx, 1);
    sit.sections.splice(next, 0, sec);
    activeSectionIdx = next;
    renderEditorAll();
  }

  function deleteSection(sIdx) {
    const sit = ensureCustomEnabledForActive();
    sit.sections.splice(sIdx, 1);
    if (activeSectionIdx >= sit.sections.length) activeSectionIdx = Math.max(0, sit.sections.length - 1);
    renderEditorAll();
  }

  function removeActionFromSection(sIdx, actionName) {
    const sit = ensureCustomEnabledForActive();
    const sec = sit.sections[sIdx];
    if (!sec) return;
    sec.actions = sec.actions.filter((a) => a !== actionName);
    renderEditorAll();
  }

  // ===================== WEBSOCKET =====================
  function connectWebSocket() {
    if (wsRetryTimer) {
      clearTimeout(wsRetryTimer);
      wsRetryTimer = null;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${window.location.host}/ws?client=bridge-gui`);

    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      switch (msg.type) {
        case 'init':
          if (msg.data.version && msg.data.version.display) {
            $('versionBadge').textContent = msg.data.version.display;
            $('helpModalSubtitle').textContent = `Installed version ${msg.data.version.display}`;
          }
          if (msg.data.status) bridgeStatus = msg.data.status;
          if (msg.data.actions) liveActionsState = msg.data.actions;
          if (msg.data.cachedLiveActions) cachedLiveActions = msg.data.cachedLiveActions;
          if (msg.data.controlsProfiles) {
            applyProfilesState(msg.data.controlsProfiles);
          } else if (msg.data.controlsLayout && !isDirty) {
            draftLayout = cloneLayout(msg.data.controlsLayout);
          }
          if (msg.data.usbUpdateState && msg.data.usbUpdateState.message) renderUsbUpdateState(msg.data.usbUpdateState, false);
          if (msg.data.snapshot) latestSnapshot = msg.data.snapshot;
          if (msg.data.config) applyConfigToForm(msg.data.config);
          renderConnectionStatus();
          renderSnapshotSummary();
          renderEditorAll();
          if (!bridgeInfo) loadBridgeInfo(0);
          refreshUsbDevices();
          break;
        case 'status':
          bridgeStatus = msg.data || { type: 'DISCONNECTED' };
          renderConnectionStatus();
          renderEditorAll();
          break;
        case 'actions':
          liveActionsState = msg.data || { actions: [], loading: false, error: null };
          renderConnectionStatus();
          renderEditorAll();
          break;
        case 'cachedLiveActions':
          cachedLiveActions = msg.data || { updatedAt: '', actions: [] };
          renderEditorAll();
          break;
        case 'controlsLayout':
          if (!isDirty && msg.data) {
            draftLayout = cloneLayout(msg.data);
            renderEditorAll();
          }
          break;
        case 'controlsProfiles':
          if (msg.data) {
            applyProfilesState(msg.data);
            renderEditorAll();
          }
          break;
        case 'usbUpdateStatus':
          renderUsbUpdateState(msg.data, true);
          break;
        case 'usbDevicesChanged':
          refreshUsbDevices();
          break;
        case 'shutdown':
          isShuttingDown = true;
          if (wsRetryTimer) {
            clearTimeout(wsRetryTimer);
            wsRetryTimer = null;
          }
          try { window.close(); } catch (_) {}
          break;
        case 'snapshot':
          latestSnapshot = msg.data;
          renderSnapshotSummary();
          break;
      }
    };

    ws.onclose = () => {
      if (isShuttingDown) return;
      $('statusDot').style.color = 'var(--red)';
      $('statusSubtitle').textContent = 'BRIDGE SERVER STOPPED — RECONNECTING...';
      wsRetryTimer = setTimeout(connectWebSocket, 1800);
    };
    ws.onerror = () => { try { ws.close(); } catch (_) {} };
  }

  // ===================== HELP MODAL & UPDATE CHECKER =====================
  function renderUpdateInfo(info) {
    if (!info) return;
    latestUpdateInfo = info;

    const statusEl = $('helpUpdateStatus');
    const notesEl = $('helpReleaseNotes');
    const banner = $('updateBanner');
    const dlBtn = $('btnDownloadUpdate');
    const verBadge = $('versionBadge');

    if (info.updateAvailable) {
      const msg = `New release v${info.latestVersion} is available on GitHub (you are on v${info.currentVersion}).`;
      statusEl.textContent = msg;
      statusEl.style.color = 'var(--amber)';
      $('updateBannerMessage').textContent = msg;
      if (info.installerUrl) {
        dlBtn.classList.remove('hidden');
        dlBtn.textContent = info.installerName ? `DOWNLOAD ${info.installerName}` : 'DOWNLOAD INSTALLER';
      } else {
        dlBtn.classList.add('hidden');
      }
      if (!updateBannerDismissed) {
        banner.classList.remove('hidden');
      }
      setPillTone(verBadge, 'amber');
      verBadge.title = msg;
    } else {
      banner.classList.add('hidden');
      setPillTone(verBadge, 'off');
      if (info.status === 'up_to_date') {
        statusEl.textContent = `Up to date — v${info.currentVersion} matches latest GitHub Release (v${info.latestVersion}).`;
        statusEl.style.color = 'var(--green)';
      } else if (info.status === 'no_releases') {
        statusEl.textContent = `Running v${info.currentVersion} — no GitHub Releases published yet.`;
        statusEl.style.color = 'var(--text-secondary)';
      } else if (info.status === 'error') {
        statusEl.textContent = `Could not check GitHub Releases (${info.error || 'offline'}).`;
        statusEl.style.color = 'var(--text-secondary)';
      }
    }

    if (info.releaseNotes && info.releaseNotes.trim()) {
      notesEl.textContent = info.releaseNotes.trim();
      notesEl.classList.remove('hidden');
    } else {
      notesEl.classList.add('hidden');
    }
  }

  async function checkForUpdates(force = false, showFeedbackToast = false) {
    const btn = $('btnCheckUpdates');
    btn.disabled = true;
    try {
      const res = await fetch(`/api/update-check${force ? '?force=1' : ''}`);
      if (!res.ok) return;
      const info = await res.json();
      if (force) updateBannerDismissed = false;
      renderUpdateInfo(info);
      if (showFeedbackToast) {
        if (info.updateAvailable) {
          showToast(`Update available: v${info.latestVersion}!`, 'warn');
        } else if (info.status === 'up_to_date') {
          showToast(`You are up to date (v${info.currentVersion}).`, 'ok');
        } else if (info.status === 'no_releases') {
          showToast('No GitHub Releases published yet.', 'warn');
        } else {
          showToast(`Update check failed: ${info.error || 'offline'}`, 'warn');
        }
      }
    } catch (err) {
      if (showFeedbackToast) showToast(`Update check failed: ${err.message}`, 'err');
    } finally {
      btn.disabled = false;
    }
  }

  function openHelpModal() {
    $('helpModal').classList.remove('hidden');
    if (!latestUpdateInfo) checkForUpdates(false, false);
  }

  function closeHelpModal() {
    $('helpModal').classList.add('hidden');
  }

  // ===================== EVENT WIRING =====================
  function selectTab(tab) {
    const isOverview = tab === 'overview';
    $('viewOverview').classList.toggle('hidden', !isOverview);
    $('viewEditor').classList.toggle('hidden', isOverview);
    $('tabOverview').classList.toggle('active', isOverview);
    $('tabEditor').classList.toggle('active', !isOverview);
    if (!isOverview) renderEditorAll();
  }

  $('tabOverview').addEventListener('click', () => selectTab('overview'));
  $('tabEditor').addEventListener('click', () => selectTab('editor'));

  $('btnOpenMfd').addEventListener('click', () => window.open('/', '_blank'));
  $('btnHelpGuide').addEventListener('click', openHelpModal);
  $('versionBadge').style.cursor = 'pointer';
  $('versionBadge').title = 'Click for Help & Update Check';
  $('versionBadge').addEventListener('click', openHelpModal);
  $('btnCloseHelp').addEventListener('click', closeHelpModal);
  $('helpModal').addEventListener('click', (e) => {
    if (e.target === $('helpModal')) closeHelpModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('helpModal').classList.contains('hidden')) closeHelpModal();
      if (!$('profileActionModal').classList.contains('hidden')) closeProfileActionModal();
      if (!$('backupModal').classList.contains('hidden')) closeBackupModal();
      if (!$('restoreModal').classList.contains('hidden')) closeRestoreModal();
    }
  });

  function openSafeGitHubUrl(url) {
    const fallback = 'https://github.com/mattcleeds/mc-star-citizen-telemetry/releases';
    try {
      const parsed = new URL(url || fallback);
      if (parsed.protocol === 'https:' && (parsed.hostname === 'github.com' || parsed.hostname.endsWith('.githubusercontent.com'))) {
        window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
        return;
      }
    } catch (_) {}
    window.open(fallback, '_blank', 'noopener,noreferrer');
  }

  $('btnCheckUpdates').addEventListener('click', () => checkForUpdates(true, true));
  $('btnHelpOpenReleases').addEventListener('click', () => {
    openSafeGitHubUrl(latestUpdateInfo && latestUpdateInfo.releaseUrl);
  });
  $('btnViewRelease').addEventListener('click', () => {
    openSafeGitHubUrl(latestUpdateInfo && latestUpdateInfo.releaseUrl);
  });
  $('btnDownloadUpdate').addEventListener('click', () => {
    if (latestUpdateInfo && latestUpdateInfo.installerUrl) {
      openSafeGitHubUrl(latestUpdateInfo.installerUrl);
    }
  });
  $('btnDismissUpdate').addEventListener('click', () => {
    updateBannerDismissed = true;
    $('updateBanner').classList.add('hidden');
  });

  $('btnQuickSyncUsb').addEventListener('click', () => syncUsbNow(isDirty));
  $('btnSyncUsbPanel').addEventListener('click', () => syncUsbNow(isDirty));
  $('btnUpdateUsbTablets').addEventListener('click', updateUsbTabletsNow);
  $('btnRestartAdb').addEventListener('click', restartAdbNow);
  $('btnRefreshUsb').addEventListener('click', refreshUsbDevices);

  function readConnForm() {
    return {
      host: $('scHost').value.trim() || '127.0.0.1',
      port: Number($('scPort').value) || 2942,
      passphrase: $('scPassphrase').value.trim(),
      uiFpsCap: Number($('uiFpsCap').value) || 15
    };
  }

  $('btnConnect').addEventListener('click', () => {
    wsSend({ type: 'connect', ...readConnForm() });
    showToast('Connecting to Star Citizen...', 'ok');
  });

  $('btnSaveSettings').addEventListener('click', () => {
    wsSend({ type: 'saveSettings', ...readConnForm() });
    showToast('Bridge settings saved.', 'ok');
  });

  $('btnDisconnect').addEventListener('click', () => wsSend({ type: 'disconnect' }));

  // Editor toolbar & filters
  $('btnEditorRefreshActions').addEventListener('click', () => {
    wsSend({ type: 'refreshActions' });
    showToast('Requested fresh ListTriggerableActions from Star Citizen.', 'ok');
  });

  $('btnSaveAndSync').addEventListener('click', handleSaveAndSyncClick);

  $('chkEnableCustom').addEventListener('change', () => {
    if (!draftLayout.situations) draftLayout.situations = {};
    if ($('chkEnableCustom').checked) {
      ensureCustomEnabledForActive();
    } else {
      if (draftLayout.situations[activeSitId]) {
        draftLayout.situations[activeSitId].enabled = false;
      }
      markDirty(true);
    }
    renderEditorAll();
  });

  $('selCopyFrom').addEventListener('change', () => {
    const srcId = $('selCopyFrom').value;
    if (!srcId) return;
    const srcEff = getEffectiveSituationDraft(srcId);
    if (!draftLayout.situations) draftLayout.situations = {};
    draftLayout.situations[activeSitId] = {
      enabled: true,
      pinned: [...srcEff.data.pinned],
      sections: srcEff.data.sections.map((s) => ({ title: s.title, actions: [...s.actions] }))
    };
    activeSectionIdx = 0;
    $('selCopyFrom').value = '';
    markDirty(true);
    renderEditorAll();
    showToast(`Copied layout from ${srcId} into ${activeSitId}.`, 'ok');
  });

  $('selCopySectionFrom').addEventListener('change', () => {
    const raw = $('selCopySectionFrom').value;
    $('selCopySectionFrom').value = '';
    if (!raw) return;
    let spec;
    try { spec = JSON.parse(raw); } catch (_) { return; }
    if (!spec || !spec.sitId) return;

    const srcMeta = SIT_BY_ID.get(spec.sitId);
    const srcLabel = srcMeta ? srcMeta.title : spec.sitId;
    const srcEff = getEffectiveSituationDraft(spec.sitId);
    const sit = ensureCustomEnabledForActive();

    if (spec.kind === 'pinned') {
      const nextPinned = [...(srcEff.data.pinned || [])];
      const pinSet = new Set(nextPinned);
      // Remove any newly pinned actions from MAIN sections to avoid duplicates
      for (const sec of sit.sections) {
        sec.actions = sec.actions.filter((a) => !pinSet.has(a));
      }
      sit.pinned = nextPinned;
      markDirty(true);
      renderEditorAll();
      showToast(`Copied PINNED FAVOURITES BAR (${nextPinned.length}) from ${srcLabel}.`, 'ok');
      return;
    }

    if (spec.kind === 'section') {
      const srcSec = (srcEff.data.sections || [])[spec.sectionIdx];
      if (!srcSec) return;
      const pinSet = new Set(sit.pinned || []);
      // Keep target's Pinned Favourites Bar intact and avoid duplicates across MAIN sections
      const copiedActions = [...new Set((srcSec.actions || []).filter((a) => !pinSet.has(a)))];
      const copiedSet = new Set(copiedActions);
      const normTitle = String(srcSec.title || 'CONTROLS').trim().toUpperCase() || 'CONTROLS';
      const existingIdx = sit.sections.findIndex(
        (s) => String(s.title || '').trim().toUpperCase() === normTitle
      );

      for (let i = 0; i < sit.sections.length; i++) {
        if (i === existingIdx) continue;
        sit.sections[i].actions = sit.sections[i].actions.filter((a) => !copiedSet.has(a));
      }

      if (existingIdx >= 0) {
        sit.sections[existingIdx] = { title: normTitle, actions: copiedActions };
        activeSectionIdx = existingIdx;
      } else {
        sit.sections.push({ title: normTitle, actions: copiedActions });
        activeSectionIdx = sit.sections.length - 1;
      }

      markDirty(true);
      renderEditorAll();
      showToast(`Copied section "${normTitle}" (${copiedActions.length}) from ${srcLabel}.`, 'ok');
    }
  });

  $('btnResetSituation').addEventListener('click', () => {
    if (!draftLayout.situations) draftLayout.situations = {};
    const defSit = defaultControlsLayout && defaultControlsLayout.situations && defaultControlsLayout.situations[activeSitId];
    if (defSit) {
      draftLayout.situations[activeSitId] = {
        enabled: Boolean(defSit.enabled),
        pinned: [...(defSit.pinned || [])],
        sections: (defSit.sections || []).map((s) => ({ title: s.title, actions: [...(s.actions || [])] }))
      };
    } else {
      delete draftLayout.situations[activeSitId];
    }
    activeSectionIdx = 0;
    markDirty(true);
    renderEditorAll();
    showToast(`Reset ${activeSitId} back to DEFAULT layout.`, 'warn');
  });

  $('btnAddSection').addEventListener('click', () => {
    const sit = ensureCustomEnabledForActive();
    sit.sections.push({ title: `CUSTOM SECTION ${sit.sections.length + 1}`, actions: [] });
    activeSectionIdx = sit.sections.length - 1;
    renderEditorAll();
  });

  $('inputActionSearch').addEventListener('input', () => renderEditorAll());
  $('selCategoryFilter').addEventListener('change', () => renderEditorAll());
  $('chkHideEmotes').addEventListener('change', () => renderEditorAll());
  $('chkOnlyUnselected').addEventListener('change', () => renderEditorAll());

  function clearImportError() {
    const banner = $('importErrorBanner');
    const details = $('importErrorDetails');
    const summary = $('importErrorSummary');
    if (banner) banner.classList.add('hidden');
    if (summary) summary.textContent = '';
    if (details) {
      details.innerHTML = '';
      details.classList.add('hidden');
    }
  }

  function showImportError(title, summaryText, duplicateGroups = []) {
    const banner = $('importErrorBanner');
    const titleEl = $('importErrorTitle');
    const summaryEl = $('importErrorSummary');
    const detailsEl = $('importErrorDetails');
    if (!banner || !titleEl || !summaryEl || !detailsEl) return;

    titleEl.textContent = title;
    summaryEl.textContent = summaryText;
    detailsEl.innerHTML = '';

    if (Array.isArray(duplicateGroups) && duplicateGroups.length > 0) {
      for (const group of duplicateGroups) {
        const groupEl = document.createElement('div');
        groupEl.className = 'import-dupe-group';

        const sitMeta = SIT_BY_ID.get(group.sitId);
        const sitHeading = document.createElement('div');
        sitHeading.className = 'import-dupe-sit';
        sitHeading.textContent = sitMeta ? `${sitMeta.title} (${group.sitId})` : group.sitId;
        groupEl.appendChild(sitHeading);

        const ul = document.createElement('ul');
        ul.className = 'import-dupe-list';
        for (const item of group.items) {
          const li = document.createElement('li');
          li.className = 'import-dupe-item';

          const actSpan = document.createElement('span');
          actSpan.className = 'import-dupe-action';
          actSpan.textContent = item.action;

          const locSpan = document.createElement('span');
          locSpan.className = 'import-dupe-locs';
          locSpan.textContent = `→ ${item.locations.join(', ')}`;

          li.appendChild(actSpan);
          li.appendChild(locSpan);
          ul.appendChild(li);
        }
        groupEl.appendChild(ul);
        detailsEl.appendChild(groupEl);
      }
      detailsEl.classList.remove('hidden');
    } else {
      detailsEl.classList.add('hidden');
    }

    banner.classList.remove('hidden');
  }

  $('btnDismissImportError').addEventListener('click', clearImportError);

  // ===================== PROFILE ACTION MODALS (SAVE / RENAME / SWITCH / DELETE) =====================
  function hideAllProfileActionSteps() {
    $('profileOverwriteStep').classList.add('hidden');
    $('profileNameStep').classList.add('hidden');
    $('profileSwitchGuardStep').classList.add('hidden');
    $('profileNameError').classList.add('hidden');
    $('profileNameError').textContent = '';
  }

  function closeProfileActionModal() {
    $('profileActionModal').classList.add('hidden');
    hideAllProfileActionSteps();
    profileNameMode = null;
    pendingSwitchTarget = null;
    renderProfileSelector();
  }

  function showProfileOverwriteModal() {
    hideAllProfileActionSteps();
    $('profileActionTitle').textContent = 'SAVE PROFILE CHANGES';
    $('profileActionSub').textContent = `Current profile: ${activeProfileName}`;
    $('profileOverwriteQuestion').textContent = `Overwrite profile ${activeProfileName}?`;
    $('profileOverwriteStep').classList.remove('hidden');
    $('profileActionModal').classList.remove('hidden');
  }

  function showProfileNameModal({ mode, title, subtitle, promptText, submitLabel, initialValue = '', showBack = false }) {
    hideAllProfileActionSteps();
    profileNameMode = mode;
    $('profileActionTitle').textContent = title;
    $('profileActionSub').textContent = subtitle;
    $('profileNamePrompt').textContent = promptText;
    $('btnProfileNameSubmit').textContent = submitLabel;
    $('btnProfileNameBack').classList.toggle('hidden', !showBack);
    $('inputProfileName').value = initialValue;
    $('profileNameStep').classList.remove('hidden');
    $('profileActionModal').classList.remove('hidden');
    setTimeout(() => {
      $('inputProfileName').focus();
      $('inputProfileName').select();
    }, 20);
  }

  function showProfileNameError(msg) {
    const el = $('profileNameError');
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function handleSaveAndSyncClick() {
    if (isDefaultProfile(activeProfileName)) {
      showProfileNameModal({
        mode: 'save_new',
        title: 'SAVE AS NEW PROFILE',
        subtitle: 'The DEFAULT profile cannot be overwritten',
        promptText: 'Enter a unique profile name to save your changes and switch to it:',
        submitLabel: 'CREATE & SYNC ALL',
        initialValue: '',
        showBack: false
      });
      return;
    }
    showProfileOverwriteModal();
  }

  function revertDraftToSavedActiveProfile() {
    const saved = findProfileEntry(activeProfileName);
    draftLayout = cloneLayout(saved ? saved.layout : defaultControlsLayout);
    markDirty(false);
    renderEditorAll();
  }

  $('btnCloseProfileAction').addEventListener('click', closeProfileActionModal);
  $('profileActionModal').addEventListener('click', (e) => {
    if (e.target === $('profileActionModal')) closeProfileActionModal();
  });

  $('btnProfileOverwrite').addEventListener('click', async () => {
    const btn = $('btnProfileOverwrite');
    btn.disabled = true;
    try {
      const target = activeProfileName;
      await saveProfileToServer(target, draftLayout, { overwrite: true });
      closeProfileActionModal();
      await syncUsbAfterProfileChange(`Saved profile "${target}".`);
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('btnProfileCreateNew').addEventListener('click', () => {
    showProfileNameModal({
      mode: 'save_new',
      title: 'CREATE NEW PROFILE',
      subtitle: `Saving copy of current edits (from ${activeProfileName})`,
      promptText: 'Enter a unique name for the new profile:',
      submitLabel: 'CREATE & SYNC ALL',
      initialValue: '',
      showBack: true
    });
  });

  $('btnProfileCancelChanges').addEventListener('click', () => {
    const name = activeProfileName;
    revertDraftToSavedActiveProfile();
    closeProfileActionModal();
    showToast(`Reverted unsaved changes back to "${name}".`, 'warn');
  });

  $('btnProfileNameBack').addEventListener('click', showProfileOverwriteModal);
  $('btnProfileNameCancel').addEventListener('click', closeProfileActionModal);
  $('inputProfileName').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('btnProfileNameSubmit').click();
    }
  });

  $('btnProfileNameSubmit').addEventListener('click', async () => {
    const rawName = $('inputProfileName').value.trim();
    if (!rawName) {
      showProfileNameError('Please enter a profile name.');
      return;
    }
    if (isDefaultProfile(rawName)) {
      showProfileNameError('Profile name cannot be DEFAULT. Choose another name.');
      return;
    }
    const btn = $('btnProfileNameSubmit');
    btn.disabled = true;
    try {
      if (profileNameMode === 'rename') {
        const res = await fetch('/api/controls-profiles/rename', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ oldName: activeProfileName, newName: rawName })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          showProfileNameError(data.error || 'Could not rename profile.');
          return;
        }
        applyProfilesState(data);
        closeProfileActionModal();
        showToast(`Renamed profile to "${data.newName}".`, 'ok');
        return;
      }

      // Create new unique profile (overwrite: false)
      const data = await saveProfileToServer(rawName, draftLayout, { overwrite: false });
      closeProfileActionModal();
      await syncUsbAfterProfileChange(`Created & switched to profile "${data.activeProfile}".`);
    } catch (err) {
      showProfileNameError(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  // Profile dropdown switcher + Rename + Delete
  $('selProfile').addEventListener('change', async () => {
    const targetName = $('selProfile').value;
    if (!targetName || targetName === activeProfileName) return;
    if (isDirty) {
      pendingSwitchTarget = targetName;
      hideAllProfileActionSteps();
      $('profileActionTitle').textContent = 'UNSAVED CHANGES';
      $('profileActionSub').textContent = `Current profile: ${activeProfileName}`;
      $('profileSwitchGuardQuestion').textContent = `Discard unsaved changes in "${activeProfileName}" and switch to "${targetName}"?`;
      $('profileSwitchGuardStep').classList.remove('hidden');
      $('profileActionModal').classList.remove('hidden');
      return;
    }
    try {
      await selectProfileOnServer(targetName);
    } catch (err) {
      showToast(err.message, 'err');
      renderProfileSelector();
    }
  });

  $('btnProfileSwitchCancel').addEventListener('click', closeProfileActionModal);
  $('btnProfileSwitchDiscard').addEventListener('click', async () => {
    const target = pendingSwitchTarget;
    if (!target) {
      closeProfileActionModal();
      return;
    }
    const btn = $('btnProfileSwitchDiscard');
    btn.disabled = true;
    try {
      closeProfileActionModal();
      await selectProfileOnServer(target);
    } catch (err) {
      showToast(err.message, 'err');
      renderProfileSelector();
    } finally {
      btn.disabled = false;
    }
  });

  $('btnRenameProfile').addEventListener('click', () => {
    if (isDefaultProfile(activeProfileName)) return;
    showProfileNameModal({
      mode: 'rename',
      title: 'RENAME PROFILE',
      subtitle: `Renaming "${activeProfileName}"`,
      promptText: 'Enter a new unique name for this profile:',
      submitLabel: 'RENAME',
      initialValue: activeProfileName,
      showBack: false
    });
  });

  $('btnDeleteProfile').addEventListener('click', async () => {
    if (isDefaultProfile(activeProfileName)) return;
    const delBtn = $('btnDeleteProfile');
    if (!deleteProfileArmed) {
      deleteProfileArmed = true;
      delBtn.textContent = 'CONFIRM?';
      deleteProfileDisarmTimer = setTimeout(disarmDeleteProfileBtn, 3500);
      return;
    }
    const targetName = activeProfileName;
    disarmDeleteProfileBtn();
    delBtn.disabled = true;
    try {
      const res = await fetch(`/api/controls-profiles?name=${encodeURIComponent(targetName)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not delete profile.');
      applyProfilesState(data, { forceDraftReload: true });
      renderEditorAll();
      await syncUsbAfterProfileChange(`Deleted profile "${targetName}" and switched to ${data.activeProfile}.`);
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      renderProfileSelector();
    }
  });

  // ===================== BACKUP & RESTORE PROFILE MODALS =====================
  function formatClientBackupTimestamp(d = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  }

  function sanitizeClientBackupLabel(raw) {
    return String(raw || '')
      .trim()
      .replace(/[^A-Za-z0-9_-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-_]+|[-_]+$/g, '')
      .slice(0, 48);
  }

  function updateBackupFilenamePreview() {
    const safe = sanitizeClientBackupLabel($('inputBackupLabel').value);
    const ts = formatClientBackupTimestamp(new Date());
    const prefix = backupModalMode === 'all'
      ? 'all-profiles-backup'
      : `profile-${sanitizeClientBackupLabel(activeProfileName) || 'profile'}`;
    $('backupFilenamePreview').textContent = safe
      ? `${prefix}-${ts}_${safe}.json`
      : `${prefix}-${ts}.json`;
  }

  function formatBackupPreviewLine(summary) {
    if (!summary || !summary.valid) {
      return `Invalid JSON${summary && summary.error ? `: ${summary.error}` : ''}`;
    }
    if (summary.kind === 'multi') {
      const names = (summary.profileNames || []).slice(0, 5).join(', ');
      const extra = (summary.profileNames || []).length > 5 ? ` +${summary.profileNames.length - 5} more` : '';
      return `${summary.profileCount} profile${summary.profileCount === 1 ? '' : 's'}: ${names}${extra}`;
    }
    const parts = [];
    if (summary.profileName) parts.push(`Profile "${summary.profileName}"`);
    parts.push(`${summary.situationCount} situation${summary.situationCount === 1 ? '' : 's'}`);
    parts.push(`${summary.labelCount} label${summary.labelCount === 1 ? '' : 's'}`);
    parts.push(`${summary.importantCount} important`);
    return parts.join(' • ');
  }

  function formatFileSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    return `${(n / 1024).toFixed(1)} KB`;
  }

  function openBackupModal(mode = 'single') {
    if (mode === 'all') {
      const customCount = profilesList.filter((p) => !p.isDefault).length;
      if (customCount === 0) {
        showToast('No custom profiles to back up yet — save a custom profile first.', 'warn');
        return;
      }
    }
    backupModalMode = mode;
    if (bridgeInfo && bridgeInfo.backupsDir) {
      $('backupModalDir').textContent = bridgeInfo.backupsDir;
    }
    if (mode === 'all') {
      const customCount = profilesList.filter((p) => !p.isDefault).length;
      $('backupModalTitle').textContent = 'BACKUP ALL PROFILES';
      $('backupModalNote').textContent = `Saves all ${customCount} custom profile${customCount === 1 ? '' : 's'} (excluding DEFAULT) into a single timestamped backup file.`;
    } else {
      $('backupModalTitle').textContent = `BACKUP PROFILE — ${activeProfileName}`;
      $('backupModalNote').textContent = `Saves "${activeProfileName}" (including any unsaved edits in the editor) as a timestamped single-profile backup.`;
    }
    $('inputBackupLabel').value = '';
    updateBackupFilenamePreview();
    $('backupModal').classList.remove('hidden');
    setTimeout(() => $('inputBackupLabel').focus(), 20);
  }

  function closeBackupModal() {
    $('backupModal').classList.add('hidden');
  }

  async function saveSingleProfileBackupToDisk(profileName, layout, label) {
    const res = await fetch('/api/controls-backups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'single', profileName, layout, label: label || '' })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Failed to save profile backup.');
    }
    if (data.backupsDir && bridgeInfo) bridgeInfo.backupsDir = data.backupsDir;
    return data;
  }

  async function saveAllProfilesBackupToDisk(label) {
    const res = await fetch('/api/controls-backups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'all', label: label || '' })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Failed to back up all profiles.');
    }
    if (data.backupsDir && bridgeInfo) bridgeInfo.backupsDir = data.backupsDir;
    return data;
  }

  async function openBackupsFolderInExplorer() {
    try {
      const res = await fetch('/api/controls-backups/open-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not open backups folder.');
      if (data.backupsDir) {
        $('backupModalDir').textContent = data.backupsDir;
        $('restoreModalDir').textContent = data.backupsDir;
      }
    } catch (err) {
      showToast(err.message, 'err');
    }
  }

  function hideAllRestoreSteps() {
    $('restorePickerStep').classList.add('hidden');
    $('restoreMultiPickStep').classList.add('hidden');
    $('restoreCustomConfirmStep').classList.add('hidden');
    $('restoreDefaultNameStep').classList.add('hidden');
    $('restoreConflictStep').classList.add('hidden');
    $('restoreNameError').classList.add('hidden');
    $('restoreNameError').textContent = '';
  }

  function showRestorePickerStep() {
    pendingRestore = null;
    hideAllRestoreSteps();
    $('restorePickerStep').classList.remove('hidden');
  }

  function showRestoreMultiPickStep(filename, profiles) {
    pendingRestore = { filename, fromMulti: true, multiProfiles: profiles };
    hideAllRestoreSteps();
    $('restoreMultiTitle').textContent = `Backup file: ${filename} (${profiles.length} profile${profiles.length === 1 ? '' : 's'})`;
    const listEl = $('restoreMultiProfileList');
    listEl.innerHTML = '';

    for (const p of profiles) {
      const row = document.createElement('div');
      row.className = 'backup-row';

      const info = document.createElement('div');
      info.className = 'backup-row-info';

      const nameEl = document.createElement('div');
      nameEl.className = 'backup-row-name';
      nameEl.textContent = p.name;

      const prevEl = document.createElement('div');
      prevEl.className = 'backup-row-preview';
      const s = p.summary;
      prevEl.textContent = `${s.situationCount} situation${s.situationCount === 1 ? '' : 's'} • ${s.labelCount} label${s.labelCount === 1 ? '' : 's'} • ${s.importantCount} important`;

      info.appendChild(nameEl);
      info.appendChild(prevEl);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-cyan btn-sm';
      btn.textContent = 'SELECT';
      btn.addEventListener('click', () => {
        const validated = validateSingleProfileObject(p.rawLayout);
        if (!validated.ok) {
          closeRestoreModal();
          const hasDupes = Array.isArray(validated.duplicates) && validated.duplicates.length > 0;
          showImportError(
            hasDupes ? `RESTORE FAILED — DUPLICATE ACTIONS IN "${p.name}"` : 'RESTORE FAILED',
            validated.error,
            validated.duplicates
          );
          showToast(validated.error, 'err');
          return;
        }
        proceedToRestorePrompt(filename, p.name, validated.layout, true, profiles);
      });

      row.appendChild(info);
      row.appendChild(btn);
      listEl.appendChild(row);
    }

    $('restoreMultiPickStep').classList.remove('hidden');
    $('restoreModal').classList.remove('hidden');
  }

  function proceedToRestorePrompt(filename, backupProfileName, layout, fromMulti, multiProfiles) {
    const sitCount = Object.keys(layout.situations || {}).length;
    const lblCount = (layout.labels && typeof layout.labels === 'object') ? Object.keys(layout.labels).length : 0;
    const impCount = Array.isArray(layout.important) ? layout.important.length : DEFAULT_IMPORTANT_ACTIONS.length;
    const summaryText = `${sitCount} situation${sitCount === 1 ? '' : 's'} • ${lblCount} label${lblCount === 1 ? '' : 's'} • ${impCount} important`;
    pendingRestore = {
      filename,
      backupProfileName,
      layout,
      summaryText,
      fromMulti: Boolean(fromMulti),
      multiProfiles: multiProfiles || null,
      conflictName: ''
    };

    hideAllRestoreSteps();
    if (!isDefaultProfile(activeProfileName)) {
      $('restoreCustomQuestion').textContent = `Do you want to overwrite ${activeProfileName} with the configuration in ${backupProfileName} from ${filename}?`;
      $('restoreCustomSummary').textContent = `Backup contents: ${summaryText}`;
      $('chkBackupBeforeCustomOverwrite').checked = true;
      $('lblBackupBeforeCustomOverwrite').textContent = `Back up "${activeProfileName}" before overwriting`;
      $('restoreCustomConfirmStep').classList.remove('hidden');
    } else {
      $('restoreDefaultQuestion').textContent = `Please provide a name for the new profile to save the configuration in ${backupProfileName} from ${filename}`;
      $('restoreDefaultSummary').textContent = `Backup contents: ${summaryText}`;
      const suggested = isDefaultProfile(backupProfileName) ? '' : backupProfileName;
      $('inputRestoreNewName').value = suggested;
      $('restoreDefaultNameStep').classList.remove('hidden');
      setTimeout(() => {
        $('inputRestoreNewName').focus();
        $('inputRestoreNewName').select();
      }, 20);
    }
    $('restoreModal').classList.remove('hidden');
  }

  function showRestoreConflictStep(existingName) {
    if (!pendingRestore) return;
    pendingRestore.conflictName = existingName;
    hideAllRestoreSteps();
    $('restoreConflictQuestion').textContent = `Profile "${existingName}" already exists.`;
    $('restoreConflictSummary').textContent = `Restoring ${pendingRestore.backupProfileName} from ${pendingRestore.filename} (${pendingRestore.summaryText})`;
    $('chkBackupBeforeConflictOverwrite').checked = true;
    $('lblBackupBeforeConflictOverwrite').textContent = `Back up existing "${existingName}" before overwriting`;
    $('restoreConflictStep').classList.remove('hidden');
  }

  async function refreshBackupsList() {
    const listEl = $('restoreBackupList');
    listEl.innerHTML = '<div class="empty-note">Loading backups...</div>';
    try {
      const res = await fetch('/api/controls-backups');
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to list backups.');
      }
      if (data.backupsDir) {
        $('restoreModalDir').textContent = data.backupsDir;
        $('backupModalDir').textContent = data.backupsDir;
        if (bridgeInfo) bridgeInfo.backupsDir = data.backupsDir;
      }
      const backups = data.backups || [];
      listEl.innerHTML = '';
      if (backups.length === 0) {
        listEl.innerHTML = '<div class="empty-note">No saved backups in this folder yet. Click <b>BACKUP PROFILE</b> or <b>BACKUP ALL PROFILES</b> to create one, or click <b>BROWSE OTHER FILE…</b> to restore a JSON file from another folder.</div>';
        return;
      }
      for (const item of backups) {
        const row = document.createElement('div');
        row.className = 'backup-row';

        const info = document.createElement('div');
        info.className = 'backup-row-info';

        const nameEl = document.createElement('div');
        nameEl.className = 'backup-row-name';
        if (item.summary && item.summary.valid) {
          const badge = document.createElement('span');
          badge.className = 'backup-kind-badge ' + (item.summary.kind === 'multi' ? 'multi' : 'single');
          badge.textContent = item.summary.kind === 'multi' ? 'ALL PROFILES' : 'PROFILE';
          nameEl.appendChild(badge);
        }
        nameEl.appendChild(document.createTextNode(item.filename));

        const metaEl = document.createElement('div');
        metaEl.className = 'backup-row-meta';
        const dtStr = item.modifiedAt ? new Date(item.modifiedAt).toLocaleString() : '';
        metaEl.textContent = `${dtStr}  •  ${formatFileSize(item.size)}`;

        const prevEl = document.createElement('div');
        prevEl.className = 'backup-row-preview' + (item.summary && !item.summary.valid ? ' invalid' : '');
        prevEl.textContent = formatBackupPreviewLine(item.summary);

        info.appendChild(nameEl);
        info.appendChild(metaEl);
        info.appendChild(prevEl);

        const actions = document.createElement('div');
        actions.className = 'backup-row-actions';

        const restoreBtn = document.createElement('button');
        restoreBtn.type = 'button';
        restoreBtn.className = 'btn btn-cyan btn-sm';
        restoreBtn.textContent = 'RESTORE';
        restoreBtn.addEventListener('click', () => handleSelectFolderBackup(item.filename));

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'btn btn-danger btn-sm';
        deleteBtn.textContent = 'DELETE';
        let armed = false;
        let disarmTimer = null;
        deleteBtn.addEventListener('click', async () => {
          if (!armed) {
            armed = true;
            deleteBtn.textContent = 'CONFIRM?';
            disarmTimer = setTimeout(() => {
              armed = false;
              deleteBtn.textContent = 'DELETE';
            }, 3500);
            return;
          }
          if (disarmTimer) clearTimeout(disarmTimer);
          deleteBtn.disabled = true;
          try {
            const delRes = await fetch(`/api/controls-backups?name=${encodeURIComponent(item.filename)}`, { method: 'DELETE' });
            const delData = await delRes.json();
            if (!delRes.ok || !delData.ok) throw new Error(delData.error || 'Could not delete backup.');
            showToast(`Deleted backup: ${item.filename}`, 'warn');
            await refreshBackupsList();
          } catch (err) {
            showToast(err.message, 'err');
            deleteBtn.disabled = false;
          }
        });

        actions.appendChild(restoreBtn);
        actions.appendChild(deleteBtn);

        row.appendChild(info);
        row.appendChild(actions);
        listEl.appendChild(row);
      }
    } catch (err) {
      listEl.innerHTML = '';
      const errDiv = document.createElement('div');
      errDiv.className = 'empty-note';
      errDiv.style.color = 'var(--red)';
      errDiv.textContent = `Could not load backups: ${err.message}`;
      listEl.appendChild(errDiv);
    }
  }

  function openRestoreModal() {
    showRestorePickerStep();
    $('restoreModal').classList.remove('hidden');
    refreshBackupsList();
  }

  function closeRestoreModal() {
    pendingRestore = null;
    $('restoreModal').classList.add('hidden');
  }

  function validateAndPromptRestore(filename, rawText) {
    clearImportError();
    const result = parseAndValidateBackupImport(rawText, filename);
    if (!result.ok) {
      closeRestoreModal();
      const hasDupes = Array.isArray(result.duplicates) && result.duplicates.length > 0;
      showImportError(
        hasDupes ? 'RESTORE FAILED — DUPLICATE ACTIONS DETECTED' : 'RESTORE FAILED',
        result.error,
        result.duplicates
      );
      showToast(result.error, 'err');
      return;
    }
    if (result.kind === 'multi') {
      showRestoreMultiPickStep(filename, result.profiles);
      return;
    }
    proceedToRestorePrompt(filename, result.profileName, result.layout, false, null);
  }

  async function handleSelectFolderBackup(filename) {
    try {
      const res = await fetch(`/api/controls-backups/read?name=${encodeURIComponent(filename)}`);
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not read backup file.');
      }
      validateAndPromptRestore(data.filename || filename, data.rawText);
    } catch (err) {
      closeRestoreModal();
      showImportError('RESTORE FAILED', err.message, []);
      showToast(err.message, 'err');
    }
  }

  async function executeProfileRestore({ targetProfileName, overwrite, backupTargetFirst, backupLayoutSource }) {
    if (!pendingRestore) return;
    const { filename, backupProfileName, layout } = pendingRestore;
    let backupNote = '';
    if (backupTargetFirst) {
      const saved = await saveSingleProfileBackupToDisk(targetProfileName, backupLayoutSource, 'pre-restore');
      backupNote = `Backed up "${targetProfileName}" to ${saved.filename}.`;
    }
    const savedProfile = await saveProfileToServer(targetProfileName, layout, { overwrite });
    closeRestoreModal();
    const prefix = backupNote
      ? `Restored "${backupProfileName}" into "${savedProfile.activeProfile}" (${backupNote})`
      : `Restored "${backupProfileName}" from ${filename} into "${savedProfile.activeProfile}".`;
    await syncUsbAfterProfileChange(prefix);
  }

  $('btnBackupProfile').addEventListener('click', () => openBackupModal('single'));
  $('btnBackupAllProfiles').addEventListener('click', () => openBackupModal('all'));
  $('btnCloseBackupModal').addEventListener('click', closeBackupModal);
  $('btnCancelBackup').addEventListener('click', closeBackupModal);
  $('backupModal').addEventListener('click', (e) => {
    if (e.target === $('backupModal')) closeBackupModal();
  });
  $('inputBackupLabel').addEventListener('input', updateBackupFilenamePreview);
  $('inputBackupLabel').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('btnConfirmBackup').click();
    }
  });
  $('btnBackupOpenFolder').addEventListener('click', openBackupsFolderInExplorer);
  $('btnConfirmBackup').addEventListener('click', async () => {
    const btn = $('btnConfirmBackup');
    btn.disabled = true;
    try {
      const label = $('inputBackupLabel').value;
      const saved = backupModalMode === 'all'
        ? await saveAllProfilesBackupToDisk(label)
        : await saveSingleProfileBackupToDisk(activeProfileName, draftLayout, label);
      closeBackupModal();
      showToast(`Saved backup: ${saved.filename}`, 'ok');
    } catch (err) {
      showToast(`Backup failed: ${err.message}`, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('btnRestoreProfile').addEventListener('click', openRestoreModal);
  $('btnCloseRestoreModal').addEventListener('click', closeRestoreModal);
  $('restoreModal').addEventListener('click', (e) => {
    if (e.target === $('restoreModal')) closeRestoreModal();
  });
  $('btnRestoreOpenFolder').addEventListener('click', openBackupsFolderInExplorer);
  $('btnRefreshBackups').addEventListener('click', refreshBackupsList);
  $('btnBrowseRestoreFile').addEventListener('click', () => $('inputImportJson').click());
  $('btnRestoreMultiBack').addEventListener('click', showRestorePickerStep);

  $('btnRestoreCustomBack').addEventListener('click', () => {
    if (pendingRestore && pendingRestore.fromMulti && pendingRestore.multiProfiles) {
      showRestoreMultiPickStep(pendingRestore.filename, pendingRestore.multiProfiles);
    } else {
      showRestorePickerStep();
    }
  });
  $('btnRestoreCustomCancel').addEventListener('click', closeRestoreModal);
  $('btnRestoreCustomOverwrite').addEventListener('click', async () => {
    const btn = $('btnRestoreCustomOverwrite');
    btn.disabled = true;
    try {
      await executeProfileRestore({
        targetProfileName: activeProfileName,
        overwrite: true,
        backupTargetFirst: $('chkBackupBeforeCustomOverwrite').checked,
        backupLayoutSource: draftLayout
      });
    } catch (err) {
      showToast(`Restore failed: ${err.message}`, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('btnRestoreDefaultBack').addEventListener('click', () => {
    if (pendingRestore && pendingRestore.fromMulti && pendingRestore.multiProfiles) {
      showRestoreMultiPickStep(pendingRestore.filename, pendingRestore.multiProfiles);
    } else {
      showRestorePickerStep();
    }
  });
  $('btnRestoreDefaultCancel').addEventListener('click', closeRestoreModal);
  $('inputRestoreNewName').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('btnRestoreDefaultSave').click();
    }
  });
  $('btnRestoreDefaultSave').addEventListener('click', async () => {
    const name = $('inputRestoreNewName').value.trim();
    const errEl = $('restoreNameError');
    if (!name) {
      errEl.textContent = 'Please enter a profile name.';
      errEl.classList.remove('hidden');
      return;
    }
    if (isDefaultProfile(name)) {
      errEl.textContent = 'Profile name cannot be DEFAULT. Choose another name.';
      errEl.classList.remove('hidden');
      return;
    }
    const existing = findProfileEntry(name);
    if (existing && !existing.isDefault) {
      showRestoreConflictStep(existing.name);
      return;
    }
    const btn = $('btnRestoreDefaultSave');
    btn.disabled = true;
    try {
      await executeProfileRestore({
        targetProfileName: name,
        overwrite: false,
        backupTargetFirst: false,
        backupLayoutSource: null
      });
    } catch (err) {
      if (err.conflict && err.existingName) {
        showRestoreConflictStep(err.existingName);
      } else {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    } finally {
      btn.disabled = false;
    }
  });

  $('btnRestoreConflictCancel').addEventListener('click', closeRestoreModal);
  $('btnRestoreConflictCreateNew').addEventListener('click', () => {
    if (!pendingRestore) return;
    hideAllRestoreSteps();
    $('restoreDefaultNameStep').classList.remove('hidden');
    setTimeout(() => {
      $('inputRestoreNewName').focus();
      $('inputRestoreNewName').select();
    }, 20);
  });
  $('btnRestoreConflictOverwrite').addEventListener('click', async () => {
    if (!pendingRestore || !pendingRestore.conflictName) return;
    const btn = $('btnRestoreConflictOverwrite');
    btn.disabled = true;
    try {
      const existingEntry = findProfileEntry(pendingRestore.conflictName);
      await executeProfileRestore({
        targetProfileName: pendingRestore.conflictName,
        overwrite: true,
        backupTargetFirst: $('chkBackupBeforeConflictOverwrite').checked,
        backupLayoutSource: existingEntry ? existingEntry.layout : draftLayout
      });
    } catch (err) {
      showToast(`Restore failed: ${err.message}`, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('inputImportJson').addEventListener('change', (e) => {
    const input = e.target;
    const file = input.files && input.files[0];
    if (!file) return;
    clearImportError();
    const reader = new FileReader();
    reader.onload = () => {
      validateAndPromptRestore(file.name, reader.result);
    };
    reader.onerror = () => {
      closeRestoreModal();
      const reason = (reader.error && reader.error.message) ? reader.error.message : 'Unable to read the selected file.';
      const msg = `Could not read "${file.name}": ${reason}`;
      showImportError('RESTORE FAILED — FILE READ ERROR', msg, []);
      showToast(msg, 'err');
    };
    reader.onloadend = () => {
      input.value = '';
    };
    reader.readAsText(file, 'UTF-8');
  });

  // Boot
  loadBridgeInfo();
  refreshUsbDevices();
  connectWebSocket();
  checkForUpdates(false, false);
  setInterval(() => {
    fetch('/api/health').then((r) => r.json()).then((h) => {
      if (h && typeof h.clients === 'number') $('statClients').textContent = String(h.clients);
    }).catch(() => {});
  }, 5000);
})();
