(function () {
  'use strict';

  const {
    TelemetryFormatters,
    resolveSituational,
    resolvePinnedActions,
    buildSections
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

  let draftLayout = { schemaVersion: 1, updatedAt: '', labels: {}, situations: {} };
  let isDirty = false;
  let activeSitId = 'VEHICLE_SCM_COMBAT';
  let activeSectionIdx = 0;
  let latestUpdateInfo = null;
  let updateBannerDismissed = false;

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
    return JSON.parse(JSON.stringify(layout || { schemaVersion: 1, updatedAt: '', labels: {}, situations: {} }));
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
    if (liveActionsState.actions && liveActionsState.actions.length > 0) {
      return { source: 'DEMO', label: `DEMO ACTIONS (${liveActionsState.actions.length})`, tone: 'amber', actions: liveActionsState.actions };
    }
    return { source: 'EMPTY', label: 'NO ACTIONS LOADED (CONNECT SC OR DEMO)', tone: 'off', actions: [] };
  }

  function getLabelForAction(actionName) {
    const custom = draftLayout.labels && draftLayout.labels[actionName];
    if (custom && custom.trim()) return custom.trim();
    return TelemetryFormatters.formatActionLabel(actionName);
  }

  function computeDefaultSituationLayout(sitId, actions) {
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
      if (bridgeInfo.controlsLayout && !isDirty) {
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
        let metaText = 'Up to date — ready for instant controls layout sync & adb reverse';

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
            <span class="usb-serial">${escapeHtml(dev.serial)}</span>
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

  async function saveControlsLayoutToServer() {
    const res = await fetch('/api/controls-layout', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draftLayout)
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Failed to save controls layout');
    }
    draftLayout = cloneLayout(data.layout);
    markDirty(false);
    return data.layout;
  }

  async function saveAndSyncAll() {
    const saveBtn = $('btnSaveAndSync');
    const quickBtn = $('btnQuickSyncUsb');
    const panelBtn = $('btnSyncUsbPanel');
    if (saveBtn) saveBtn.disabled = true;
    if (quickBtn) quickBtn.disabled = true;
    if (panelBtn) panelBtn.disabled = true;
    try {
      await saveControlsLayoutToServer();

      // Also push to any connected USB Android tablets without failing the save when none are attached
      let usbData = null;
      try {
        const res = await fetch('/api/usb/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
        usbData = await res.json();
      } catch (_) {}

      if (usbData && usbData.ok && usbData.syncedCount > 0) {
        const msg = `Saved & synced live to Wi-Fi clients + ${usbData.syncedCount} USB tablet(s)!`;
        showUsbBanner(`Synced controls layout & adb reverse to ${usbData.syncedCount} USB tablet(s)!`, 'ok', 10000);
        showToast(msg, 'ok');
        await refreshUsbDevices();
      } else if (usbData && usbData.error && /unauthorized|failed/i.test(usbData.error)) {
        showUsbBanner(usbData.error, 'warn', 10000);
        showToast(`Saved & synced live to Wi-Fi clients (USB: ${usbData.error})`, 'warn');
        await refreshUsbDevices();
      } else {
        showToast('Saved & synced live to all connected clients!', 'ok');
      }
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
      if (quickBtn) quickBtn.disabled = false;
      if (panelBtn) panelBtn.disabled = false;
    }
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
    $('demoCycleSec').value = String(cfg.demoCycleSeconds || 8);
  }

  function renderConnectionStatus() {
    const dot = $('statusDot');
    const sub = $('statusSubtitle');
    const pill = $('connStatusPill');
    const demoBtn = $('btnToggleDemo');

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
        demoBtn.textContent = 'START DEMO';
        break;
      }
      case 'CONNECTING':
        dot.style.color = 'var(--amber)';
        sub.textContent = `CONNECTING TO ${bridgeStatus.endpoint}...`;
        pill.textContent = 'CONNECTING';
        setPillTone(pill, 'amber');
        demoBtn.textContent = 'START DEMO';
        break;
      case 'RECONNECTING':
        dot.style.color = 'var(--amber)';
        sub.textContent = `RETRYING ${bridgeStatus.endpoint} (${bridgeStatus.retrySeconds}s): ${bridgeStatus.reason}`;
        pill.textContent = 'RECONNECTING';
        setPillTone(pill, 'amber');
        demoBtn.textContent = 'START DEMO';
        break;
      case 'DEMO':
        dot.style.color = 'var(--amber)';
        sub.textContent = 'SIMULATED DEMO STREAM (20 Hz)';
        pill.textContent = 'DEMO MODE';
        setPillTone(pill, 'amber');
        demoBtn.textContent = 'STOP DEMO';
        break;
      case 'AUTH_FAILED':
        dot.style.color = 'var(--red)';
        sub.textContent = `AUTH FAILED: ${bridgeStatus.message}`;
        pill.textContent = 'AUTH FAILED';
        setPillTone(pill, 'red');
        demoBtn.textContent = 'START DEMO';
        break;
      default:
        dot.style.color = 'var(--text-muted)';
        sub.textContent = 'DISCONNECTED — ENTER PASSPHRASE OR START DEMO';
        pill.textContent = 'DISCONNECTED';
        setPillTone(pill, 'off');
        demoBtn.textContent = 'START DEMO';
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
    copySel.innerHTML = '<option value="">Copy from...</option>';
    for (const s of ALL_SITUATIONS) {
      if (s.id === activeSitId) continue;
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.title;
      copySel.appendChild(opt);
    }
    copySel.value = prevCopy;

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
        listEl.innerHTML = '<div class="empty-note">No actions loaded yet. Connect to Star Citizen (with <b>Game Telemetry Actions = Yes</b>) or click <b>START DEMO</b> on the Overview &amp; Setup tab.</div>';
      } else {
        listEl.innerHTML = '<div class="empty-note">No actions match your current search/filter.</div>';
      }
      return;
    }

    for (const a of filtered) {
      const inPin = pinnedSet.has(a.action_name);
      const inMain = mainSet.has(a.action_name);
      const row = document.createElement('div');
      row.className = 'action-row' + (inPin ? ' is-pinned' : '') + (inMain ? ' is-main' : '');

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

      btns.appendChild(btnPin);
      btns.appendChild(btnMain);

      row.appendChild(info);
      row.appendChild(btns);
      listEl.appendChild(row);
    }
  }

  function renderActiveLayoutPreview(eff) {
    const pinnedList = $('pinnedEditorList');
    const sectionsList = $('sectionsEditorList');
    const pinned = eff.data.pinned || [];
    const sections = eff.data.sections || [];

    $('pinnedCountBadge').textContent = `${pinned.length} items`;
    pinnedList.innerHTML = '';
    if (pinned.length === 0) {
      pinnedList.innerHTML = '<span class="empty-note">No pinned actions. Click PIN on any action to add.</span>';
    } else {
      pinned.forEach((actionName, idx) => {
        pinnedList.appendChild(createActionChip(actionName, true, idx, pinned.length,
          () => movePinned(idx, -1),
          () => movePinned(idx, 1),
          () => removePinned(actionName)
        ));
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
        chips.innerHTML = '<span class="empty-note">Empty section — select this section and click MAIN on actions to add.</span>';
      } else {
        sec.actions.forEach((actionName, aIdx) => {
          chips.appendChild(createActionChip(actionName, false, aIdx, sec.actions.length,
            () => moveActionInSection(sIdx, aIdx, -1),
            () => moveActionInSection(sIdx, aIdx, 1),
            () => removeActionFromSection(sIdx, actionName)
          ));
        });
      }

      card.appendChild(hdr);
      card.appendChild(chips);
      sectionsList.appendChild(card);
    });
  }

  function createActionChip(actionName, isPinned, idx, total, onLeft, onRight, onRemove) {
    const chip = document.createElement('span');
    chip.className = 'layout-chip' + (isPinned ? ' pinned' : '');
    chip.title = actionName;

    const lbl = document.createElement('span');
    lbl.textContent = getLabelForAction(actionName);
    chip.appendChild(lbl);

    if (idx > 0) {
      const left = document.createElement('button');
      left.type = 'button';
      left.className = 'chip-ctrl';
      left.textContent = '◀';
      left.addEventListener('click', (e) => { e.stopPropagation(); onLeft(); });
      chip.appendChild(left);
    }
    if (idx < total - 1) {
      const right = document.createElement('button');
      right.type = 'button';
      right.className = 'chip-ctrl';
      right.textContent = '▶';
      right.addEventListener('click', (e) => { e.stopPropagation(); onRight(); });
      chip.appendChild(right);
    }
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'chip-ctrl remove';
    del.textContent = '✕';
    del.addEventListener('click', (e) => { e.stopPropagation(); onRemove(); });
    chip.appendChild(del);

    return chip;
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

  function movePinned(idx, delta) {
    const sit = ensureCustomEnabledForActive();
    const next = idx + delta;
    if (next < 0 || next >= sit.pinned.length) return;
    const [item] = sit.pinned.splice(idx, 1);
    sit.pinned.splice(next, 0, item);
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

  function moveActionInSection(sIdx, aIdx, delta) {
    const sit = ensureCustomEnabledForActive();
    const sec = sit.sections[sIdx];
    if (!sec) return;
    const next = aIdx + delta;
    if (next < 0 || next >= sec.actions.length) return;
    const [item] = sec.actions.splice(aIdx, 1);
    sec.actions.splice(next, 0, item);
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
    ws = new WebSocket(`${proto}//${window.location.host}/ws`);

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
          if (msg.data.controlsLayout && !isDirty) draftLayout = cloneLayout(msg.data.controlsLayout);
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
    if (e.key === 'Escape' && !$('helpModal').classList.contains('hidden')) closeHelpModal();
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

  $('btnQuitBridge').addEventListener('click', async () => {
    if (!window.confirm('Stop the SC Telemetry MFD Web Bridge server?')) return;
    try {
      await fetch('/api/shutdown', { method: 'POST' });
      showToast('Bridge server stopped. You can close this window.', 'warn');
      setTimeout(() => { try { window.close(); } catch (_) {} }, 350);
    } catch (err) {
      showToast(`Could not stop bridge: ${err.message}`, 'err');
    }
  });

  function readConnForm() {
    return {
      host: $('scHost').value.trim() || '127.0.0.1',
      port: Number($('scPort').value) || 2942,
      passphrase: $('scPassphrase').value.trim(),
      uiFpsCap: Number($('uiFpsCap').value) || 15,
      demoCycleSeconds: Number($('demoCycleSec').value) || 8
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

  $('btnToggleDemo').addEventListener('click', () => {
    if (bridgeStatus.type === 'DEMO') {
      wsSend({ type: 'disconnect' });
    } else {
      wsSend({ type: 'startDemo' });
    }
  });

  $('btnDisconnect').addEventListener('click', () => wsSend({ type: 'disconnect' }));

  // Editor toolbar & filters
  $('btnEditorRefreshActions').addEventListener('click', () => {
    wsSend({ type: 'refreshActions' });
    showToast('Requested fresh ListTriggerableActions from Star Citizen.', 'ok');
  });

  $('btnSaveAndSync').addEventListener('click', saveAndSyncAll);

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

  $('btnResetSituation').addEventListener('click', () => {
    if (draftLayout.situations && draftLayout.situations[activeSitId]) {
      delete draftLayout.situations[activeSitId];
      markDirty(true);
      renderEditorAll();
      showToast(`Reset ${activeSitId} back to automatic defaults.`, 'warn');
    }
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

  $('btnExportJson').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(draftLayout, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'controls-layout.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  $('btnImportJson').addEventListener('click', () => $('inputImportJson').click());
  $('inputImportJson').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!parsed || typeof parsed !== 'object' || !parsed.situations) {
          throw new Error('JSON must contain a "situations" object.');
        }
        draftLayout = cloneLayout(parsed);
        markDirty(true);
        renderEditorAll();
        showToast('Imported controls layout — click SAVE & SYNC ALL to apply.', 'ok');
      } catch (err) {
        showToast(`Invalid JSON: ${err.message}`, 'err');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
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
