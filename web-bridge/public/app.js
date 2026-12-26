(function () {
  'use strict';

  const {
    TelemetryFormatters,
    isSeatedInVehicle,
    hasOnFootGunfire,
    resolveSituational,
    resolvePinnedActions,
    buildSections
  } = window.ScTelemetryLogic;

  const { CompassHeadingCanvas, ShieldHullCanvas } = window.MfdCanvases;
  const { WebSilhouetteRegistry } = window.ShipSilhouettes;

  const DEMO_SCENARIOS = [
    ['SCM', 'demo_mode_scm'],
    ['NAV', 'demo_mode_nav'],
    ['MISL', 'demo_mode_missile'],
    ['SCAN', 'demo_mode_scan'],
    ['MINE', 'demo_mode_mining'],
    ['SALV', 'demo_mode_salvage'],
    ['COPLT', 'demo_mode_copilot'],
    ['GUNNR', 'demo_mode_gunner'],
    ['ROVER', 'demo_mode_ground'],
    ['GRAV', 'demo_mode_gravlev'],
    ['FOOT', 'demo_mode_on_foot'],
    ['EVA', 'demo_mode_eva'],
    ['FIRE!', 'demo_gunfire_pulse']
  ];

  const DEMO_CYCLE_SEQUENCE = DEMO_SCENARIOS.map((s) => s[1]);

  const $ = (id) => document.getElementById(id);

  // Per-device UI state persisted in localStorage so iPad #1 can show MFD while iPad #2 shows CONTROLS
  let functionMode = localStorage.getItem('sc_mfd_func_mode') === 'CONTROLS' ? 'CONTROLS' : 'MFD';
  let controlsSubPage = localStorage.getItem('sc_mfd_ctrl_subpage') || 'MAIN';
  if (!['MAIN', 'EMOTES', 'ALL'].includes(controlsSubPage)) controlsSubPage = 'MAIN';

  let onFootCombatActive = false;
  let cycleModesEnabled = false;
  let cycleModeIndex = 0;
  let cycleTimer = null;

  let bridgeStatus = { type: 'DISCONNECTED' };
  let bridgeVersion = { version: '', commit: '', display: 'v---' };
  let bridgeConfig = {
    scHost: '127.0.0.1',
    scPort: 2942,
    hasPassphrase: false,
    demoCycleSeconds: 8,
    uiFpsCap: 15
  };
  let actionsState = { actions: [], loading: false, error: null };
  let controlsLayout = { schemaVersion: 1, updatedAt: '', labels: {}, situations: {} };
  let latestSnapshot = {
    frame: null,
    cachedContract: null,
    cachedContractRevision: -1,
    recentEvents: [],
    receivedFrameCount: 0,
    lastFrameArrivalMs: 0
  };

  let lastBuiltPinnedKey = '';
  let lastBuiltControlsKey = '';
  let lastEventsFingerprint = '';
  let ws = null;
  let wsRetryTimer = null;
  let wakeLock = null;

  // Silhouettes + Canvas views
  const silhouetteRegistry = new WebSilhouetteRegistry();
  const compassMfd = new CompassHeadingCanvas($('compassMfd'));
  const shieldViews = {
    combat: new ShieldHullCanvas($('shieldHullCombat'), silhouetteRegistry, { showFaceLabels: true }),
    nav: new ShieldHullCanvas($('shieldHullNav'), silhouetteRegistry, { showFaceLabels: false }),
    scan: new ShieldHullCanvas($('shieldHullScan'), silhouetteRegistry, { showFaceLabels: true }),
    mine: new ShieldHullCanvas($('shieldHullMine'), silhouetteRegistry, { showFaceLabels: true }),
    salv: new ShieldHullCanvas($('shieldHullSalv'), silhouetteRegistry, { showFaceLabels: true }),
    refuel: new ShieldHullCanvas($('shieldHullRefuel'), silhouetteRegistry, { showFaceLabels: false }),
    copilot: new ShieldHullCanvas($('shieldHullCopilot'), silhouetteRegistry, { showFaceLabels: true }),
    gunner: new ShieldHullCanvas($('shieldHullGunner'), silhouetteRegistry, { showFaceLabels: true })
  };

  silhouetteRegistry.onReady(() => {
    Object.values(shieldViews).forEach((v) => v.refreshIdentity());
  });
  silhouetteRegistry.init();

  // ===================== HELPERS =====================
  function setTone(el, tone) {
    el.classList.remove('pill-off', 'pill-cyan', 'pill-green', 'pill-amber', 'pill-red');
    el.classList.add(`pill-${tone}`);
  }

  function setBoolPill(el, active) {
    setTone(el, active ? 'green' : 'off');
  }

  function applyAvailabilityPill(el, onLabel, offLabel, avail) {
    if (!avail || !avail.enabled) {
      el.textContent = offLabel;
      setTone(el, 'off');
    } else {
      el.textContent = avail.active ? onLabel : offLabel;
      setTone(el, avail.active ? 'cyan' : 'off');
    }
  }

  function applyAnnunciator(el, state, blinkOn) {
    switch (state) {
      case 'ANNUNCIATOR_STATE_NOMINAL': setTone(el, 'green'); break;
      case 'ANNUNCIATOR_STATE_MINOR_ON': setTone(el, 'amber'); break;
      case 'ANNUNCIATOR_STATE_MINOR_FLASHING': setTone(el, blinkOn ? 'amber' : 'off'); break;
      case 'ANNUNCIATOR_STATE_MAJOR_ON': setTone(el, 'red'); break;
      case 'ANNUNCIATOR_STATE_MAJOR_FLASHING': setTone(el, blinkOn ? 'red' : 'off'); break;
      default: setTone(el, 'off'); break;
    }
  }

  function setGauge(id, label, valueText, ratio, colorVar) {
    const el = $(id);
    const pct = Math.min(100, Math.max(0, (Number(ratio) || 0) * 100));
    const fill = el.querySelector('.gauge-fill');
    const edge = el.querySelector('.gauge-fill-edge');
    fill.style.width = `${pct}%`;
    fill.style.background = colorVar;
    edge.style.width = `${pct}%`;
    edge.style.background = colorVar;
    el.querySelector('.gauge-label').textContent = label;
    el.querySelector('.gauge-value').textContent = valueText;
  }

  function gaugeRatio(cur, max) {
    return max > 0 ? Math.min(1, Math.max(0, cur / max)) : 0;
  }

  function setStripMetric(wrapId, valId, text, colorCss) {
    $(wrapId).style.color = colorCss;
    $(valId).textContent = text;
  }

  function wsSend(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  function triggerAction(actionName, holdMs) {
    wsSend({ type: 'triggerAction', actionName, holdMs: holdMs || null });
  }

  // ===================== WEBSOCKET CONNECTION =====================
  function connectWebSocket() {
    if (wsRetryTimer) {
      clearTimeout(wsRetryTimer);
      wsRetryTimer = null;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    ws = new WebSocket(url);

    ws.onopen = () => {
      renderConnectionStatus();
    };

    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      switch (msg.type) {
        case 'init':
          bridgeStatus = msg.data.status || { type: 'DISCONNECTED' };
          if (msg.data.version && msg.data.version.display) {
            bridgeVersion = msg.data.version;
            $('modalVersion').textContent = bridgeVersion.display;
          }
          actionsState = msg.data.actions || { actions: [], loading: false, error: null };
          if (msg.data.controlsLayout) controlsLayout = msg.data.controlsLayout;
          if (msg.data.snapshot) latestSnapshot = msg.data.snapshot;
          if (msg.data.config) bridgeConfig = { ...bridgeConfig, ...msg.data.config };
          renderConnectionStatus();
          updateControlsView(true);
          renderLatestSnapshot();
          break;
        case 'status':
          bridgeStatus = msg.data || { type: 'DISCONNECTED' };
          renderConnectionStatus();
          break;
        case 'config':
          bridgeConfig = { ...bridgeConfig, ...msg.data };
          if (cycleModesEnabled) scheduleNextCycleTick();
          break;
        case 'actions':
          actionsState = msg.data || { actions: [], loading: false, error: null };
          updateControlsView(true);
          break;
        case 'controlsLayout':
          controlsLayout = msg.data || { schemaVersion: 1, updatedAt: '', labels: {}, situations: {} };
          updateControlsView(true);
          break;
        case 'actionResult':
          renderActionFeedback(msg.data);
          break;
        case 'snapshot':
          latestSnapshot = msg.data;
          break;
      }
    };

    ws.onclose = () => {
      $('statusDot').style.color = 'var(--red)';
      $('connectionStatus').textContent = 'PC BRIDGE OFFLINE — RECONNECTING...';
      wsRetryTimer = setTimeout(connectWebSocket, 1500);
    };

    ws.onerror = () => {
      try { ws.close(); } catch (_) {}
    };
  }

  // ===================== CYCLE MODES =====================
  function stopCycleModes() {
    cycleModesEnabled = false;
    if (cycleTimer) {
      clearTimeout(cycleTimer);
      cycleTimer = null;
    }
    setTone($('btnCycleModes'), 'off');
  }

  function scheduleNextCycleTick() {
    if (cycleTimer) clearTimeout(cycleTimer);
    const sec = Math.min(120, Math.max(2, Number(bridgeConfig.demoCycleSeconds) || 8));
    cycleTimer = setTimeout(() => {
      if (!cycleModesEnabled || bridgeStatus.type !== 'DEMO') return;
      cycleModeIndex = (cycleModeIndex + 1) % DEMO_CYCLE_SEQUENCE.length;
      const nextAction = DEMO_CYCLE_SEQUENCE[cycleModeIndex];
      if (nextAction !== 'demo_gunfire_pulse') {
        onFootCombatActive = false;
      }
      triggerAction(nextAction, null);
      scheduleNextCycleTick();
    }, sec * 1000);
  }

  // ===================== HEADER & FUNCTION MODE =====================
  function applyFunctionMode(mode) {
    functionMode = mode;
    localStorage.setItem('sc_mfd_func_mode', mode);
    const isMfd = mode === 'MFD';
    $('viewMfd').classList.toggle('hidden', !isMfd);
    $('viewControls').classList.toggle('hidden', isMfd);
    setTone($('btnFuncMfd'), isMfd ? 'cyan' : 'off');
    setTone($('btnFuncControls'), !isMfd ? 'cyan' : 'off');
    if (isMfd) {
      renderLatestSnapshot();
    } else {
      updateControlsView(false);
    }
  }

  function selectControlsSubPage(page) {
    controlsSubPage = page;
    localStorage.setItem('sc_mfd_ctrl_subpage', page);
    $('btnCtrlMain').classList.toggle('active', page === 'MAIN');
    $('btnCtrlEmotes').classList.toggle('active', page === 'EMOTES');
    $('btnCtrlAll').classList.toggle('active', page === 'ALL');
    updateControlsView(true);
  }

  function renderConnectionStatus() {
    const isDemo = bridgeStatus.type === 'DEMO';
    $('demoScenarioBar').classList.toggle('hidden', !isDemo);
    $('btnCycleModes').classList.toggle('hidden', !isDemo);
    if (!isDemo && cycleModesEnabled) stopCycleModes();

    const dot = $('statusDot');
    const txt = $('connectionStatus');
    const btnDemo = $('btnDemo');
    const btnConnect = $('btnConnect');

    switch (bridgeStatus.type) {
      case 'CONNECTING':
        dot.style.color = 'var(--amber)';
        txt.textContent = `CONNECTING TO ${bridgeStatus.endpoint}...`;
        btnDemo.textContent = 'DEMO';
        btnConnect.textContent = 'SETUP';
        break;
      case 'CONNECTED':
        dot.style.color = 'var(--green)';
        txt.textContent = 'LIVE STAR CITIZEN TELEMETRY • LAN WIFI CONNECTION';
        btnDemo.textContent = 'DEMO';
        btnConnect.textContent = 'LINK';
        break;
      case 'DEMO':
        dot.style.color = 'var(--amber)';
        txt.textContent = 'SIMULATED DEMO STREAM (20 Hz)';
        btnDemo.textContent = 'STOP';
        btnConnect.textContent = 'CONNECT';
        break;
      case 'AUTH_FAILED':
        dot.style.color = 'var(--red)';
        txt.textContent = `AUTH FAILED: ${bridgeStatus.message}`;
        btnDemo.textContent = 'DEMO';
        btnConnect.textContent = 'CONNECT';
        break;
      case 'RECONNECTING':
        dot.style.color = 'var(--amber)';
        txt.textContent = `RETRY ${bridgeStatus.retrySeconds}s (${bridgeStatus.endpoint}): ${bridgeStatus.reason}`;
        btnDemo.textContent = 'DEMO';
        btnConnect.textContent = 'SETUP';
        break;
      default:
        dot.style.color = 'var(--text-muted)';
        txt.textContent = 'DISCONNECTED — TAP CONNECT OR DEMO';
        btnDemo.textContent = 'DEMO';
        btnConnect.textContent = 'CONNECT';
        break;
    }
  }

  function renderActionFeedback(res) {
    if (!res) return;
    const label = TelemetryFormatters.formatActionLabel(res.actionName);
    const statusTxt = TelemetryFormatters.formatTriggerStatus(res.status);
    const detail = res.message ? ` — ${res.message}` : '';
    const el = $('tvControlsFeedback');
    el.textContent = `${label}: ${statusTxt}${detail}`;
    if (res.status === 'TRIGGER_GAME_ACTION_STATUS_OK') {
      el.style.color = 'var(--green)';
    } else if ([
      'TRIGGER_GAME_ACTION_STATUS_RATE_LIMITED',
      'TRIGGER_GAME_ACTION_STATUS_FILTERED',
      'TRIGGER_GAME_ACTION_STATUS_MAP_INACTIVE'
    ].includes(res.status)) {
      el.style.color = 'var(--amber)';
    } else {
      el.style.color = 'var(--red)';
    }
  }

  // ===================== MFD RENDERING =====================
  function applyInAirAndDoorPills(inAirEl, doorOpenEl, vehicle) {
    const fState = vehicle && vehicle.flight && vehicle.flight.state ? vehicle.flight.state : null;
    const inAir = Boolean(fState && !fState.is_landed);
    inAirEl.textContent = 'IN AIR';
    setTone(inAirEl, inAir ? 'amber' : 'off');

    const doorsOpen = Boolean(vehicle && vehicle.doors && vehicle.doors.open_state === 'DOOR_OPEN_STATE_OPENED');
    doorOpenEl.textContent = 'DOOR OPEN';
    setTone(doorOpenEl, doorsOpen ? 'red' : 'off');
  }

  function updateShieldView(view, vehicle) {
    const shields = vehicle && vehicle.shields ? vehicle.shields : null;
    const hasHealth = vehicle && vehicle.health !== undefined && vehicle.health !== null;
    view.updateState({
      shieldsPresent: Boolean(shields),
      overallLevel: shields ? (shields.level || 0) : 0,
      faceValues: shields && Array.isArray(shields.faces) ? shields.faces : [],
      hullPresent: hasHealth,
      hullRatio: hasHealth ? vehicle.health : 0,
      vehicleName: (vehicle && vehicle.name) || '',
      vehicleClassName: (vehicle && vehicle.class_name) || '',
      vehicleType: (vehicle && vehicle.type) || 'VEHICLE_TYPE_UNSPECIFIED'
    });
  }

  function renderFixedPlayerStrip(actor, game) {
    const vitals = actor && actor.vitals ? actor.vitals : null;
    const aState = actor && actor.state ? actor.state : null;

    if (vitals) {
      const hp = gaugeRatio(vitals.health && vitals.health.current, vitals.health && vitals.health.max);
      const o2 = gaugeRatio(vitals.oxygen && vitals.oxygen.current, vitals.oxygen && vitals.oxygen.max);
      const hyd = gaugeRatio(vitals.thirst && vitals.thirst.current, vitals.thirst && vitals.thirst.max);
      const nut = gaugeRatio(vitals.hunger && vitals.hunger.current, vitals.hunger && vitals.hunger.max);
      const bodyTemp = (vitals.body_temperature && vitals.body_temperature.current) || 0;
      const hr = vitals.heart_rate || 0;

      setStripMetric('stripHealthWrap', 'tvStripHealth', TelemetryFormatters.formatPercent(hp),
        hp < 0.35 ? 'var(--red)' : (hp < 0.7 ? 'var(--amber)' : 'var(--green)'));
      setStripMetric('stripO2Wrap', 'tvStripO2', TelemetryFormatters.formatPercent(o2),
        o2 < 0.30 ? 'var(--red)' : 'var(--cyan)');
      setStripMetric('stripHydrationWrap', 'tvStripHydration', TelemetryFormatters.formatPercent(hyd),
        hyd < 0.25 ? 'var(--amber)' : 'var(--cyan)');
      setStripMetric('stripNutritionWrap', 'tvStripNutrition', TelemetryFormatters.formatPercent(nut),
        nut < 0.25 ? 'var(--amber)' : 'var(--green)');
      setStripMetric('stripTempWrap', 'tvStripTemp', `${bodyTemp.toFixed(1)}°`,
        (bodyTemp < 35 || bodyTemp > 39) ? 'var(--amber)' : 'var(--green)');
      setStripMetric('stripHeartWrap', 'tvStripHeart', `${Math.round(hr)}`,
        hr > 125 ? 'var(--amber)' : 'var(--cyan)');

      $('tvStripGravity').textContent = `${(vitals.gravity || 0).toFixed(1)}G`;
      const intox = vitals.intoxication_level || 0;
      const intoxEl = $('tvStripIntox');
      if (intox > 0) {
        intoxEl.classList.remove('hidden');
        intoxEl.textContent = intox === 1 ? 'MILD INTOX' : (intox === 2 ? 'INTOX' : 'OVERDOSE');
        setTone(intoxEl, intox >= 2 ? 'red' : 'amber');
      } else {
        intoxEl.classList.add('hidden');
      }
    } else {
      setStripMetric('stripHealthWrap', 'tvStripHealth', '---', 'var(--text-muted)');
      setStripMetric('stripO2Wrap', 'tvStripO2', '---', 'var(--text-muted)');
      setStripMetric('stripHydrationWrap', 'tvStripHydration', '---', 'var(--text-muted)');
      setStripMetric('stripNutritionWrap', 'tvStripNutrition', '---', 'var(--text-muted)');
      setStripMetric('stripTempWrap', 'tvStripTemp', '---', 'var(--text-muted)');
      setStripMetric('stripHeartWrap', 'tvStripHeart', '---', 'var(--text-muted)');
      $('tvStripGravity').textContent = '---G';
      $('tvStripIntox').classList.add('hidden');
    }

    if (aState) {
      setStripMetric('stripUecWrap', 'tvStripUec', TelemetryFormatters.formatCompactUec(aState.uec_balance || 0), 'var(--amber)');
      const cs = aState.crime_stat || 0;
      setStripMetric('stripCrimeStatWrap', 'tvStripCrimeStat', `CS ${cs}`,
        cs >= 3 ? 'var(--red)' : (cs > 0 ? 'var(--amber)' : 'var(--text-muted)'));

      const loc = aState.location;
      const lawEl = $('tvStripLaw');
      if (loc) {
        lawEl.textContent = loc.armistice_zone ? 'ARM' : 'FREE';
        setTone(lawEl, loc.armistice_zone ? 'green' : 'amber');
      } else {
        lawEl.textContent = '---';
        setTone(lawEl, 'off');
      }
    } else {
      setStripMetric('stripUecWrap', 'tvStripUec', '---', 'var(--text-muted)');
      setStripMetric('stripCrimeStatWrap', 'tvStripCrimeStat', 'CS -', 'var(--text-muted)');
      $('tvStripLaw').textContent = '---';
      setTone($('tvStripLaw'), 'off');
    }

    const dbg = game && game.debug ? game.debug : null;
    if (dbg) {
      const ping = dbg.network ? ` ${Math.round(dbg.network.ping_ms || 0)}ms` : '';
      $('tvStripExtra').textContent = `${Math.round(dbg.fps || 0)}FPS${ping}`;
    } else if (aState && aState.player_name) {
      $('tvStripExtra').textContent = aState.player_name;
    } else {
      $('tvStripExtra').textContent = '';
    }
  }

  function renderTopLeftQuarter(situational, vehicle, weapons, turret, actor, gunfireActive) {
    const showVitals = situational.topLeft === 'VITALS';
    const showCopilot = situational.topLeft === 'COPILOT_MFD';
    const showGunner = situational.topLeft === 'GUNNER_MFD';
    const showPilot = !showVitals && !showCopilot && !showGunner;

    $('tlVitals').classList.toggle('hidden', !showVitals);
    $('tlVehicleMfd').classList.toggle('hidden', !showPilot);
    $('tlCopilotMfd').classList.toggle('hidden', !showCopilot);
    $('tlGunnerMfd').classList.toggle('hidden', !showGunner);

    if (showCopilot) {
      renderTopLeftCopilot(situational, vehicle, actor);
      return;
    }
    if (showGunner) {
      renderTopLeftGunner(vehicle, weapons, turret, actor, gunfireActive);
      return;
    }

    if (showVitals) {
      const vitals = actor && actor.vitals ? actor.vitals : null;
      const loco = actor && actor.state ? actor.state.locomotion : null;
      $('tvVitalsLocoBadge').textContent = loco ? TelemetryFormatters.formatLocomotion(loco) : 'UNKNOWN';

      if (vitals) {
        const hp = gaugeRatio(vitals.health && vitals.health.current, vitals.health && vitals.health.max);
        const o2 = gaugeRatio(vitals.oxygen && vitals.oxygen.current, vitals.oxygen && vitals.oxygen.max);
        const thirst = gaugeRatio(vitals.thirst && vitals.thirst.current, vitals.thirst && vitals.thirst.max);
        const hunger = gaugeRatio(vitals.hunger && vitals.hunger.current, vitals.hunger && vitals.hunger.max);

        setGauge('barTlHealth', 'HEALTH', TelemetryFormatters.formatPercent(hp), hp, hp < 0.35 ? 'var(--red)' : 'var(--green)');
        setGauge('barTlOxygen', 'OXYGEN', TelemetryFormatters.formatPercent(o2), o2, o2 < 0.25 ? 'var(--red)' : 'var(--cyan)');
        setGauge('barTlHydration', 'HYDRATION', TelemetryFormatters.formatPercent(thirst), thirst, thirst < 0.25 ? 'var(--amber)' : 'var(--cyan)');
        setGauge('barTlNutrition', 'NUTRITION', TelemetryFormatters.formatPercent(hunger), hunger, hunger < 0.25 ? 'var(--amber)' : 'var(--green)');

        const hr = vitals.heart_rate || 0;
        $('pillTlHeartRate').textContent = `${Math.round(hr)} BPM`;
        setTone($('pillTlHeartRate'), hr > 125 ? 'amber' : 'cyan');

        const temp = (vitals.body_temperature && vitals.body_temperature.current) || 0;
        $('pillTlBodyTemp').textContent = `${temp.toFixed(1)}°C`;
        setTone($('pillTlBodyTemp'), (temp < 35 || temp > 39) ? 'amber' : 'green');

        const intox = vitals.intoxication_level || 0;
        $('pillTlIntox').textContent = intox === 0 ? 'SOBER' : (intox === 1 ? 'MILD INTOX' : (intox === 2 ? 'INTOX' : 'OVERDOSE'));
        setTone($('pillTlIntox'), intox >= 2 ? 'red' : (intox === 1 ? 'amber' : 'off'));

        const press = vitals.pressure || 0;
        $('pillTlPressure').textContent = `${press.toFixed(2)} ATM`;
        setTone($('pillTlPressure'), press < 0.1 ? 'amber' : 'cyan');
      } else {
        setGauge('barTlHealth', 'HEALTH', '---', 0, 'var(--text-muted)');
        setGauge('barTlOxygen', 'OXYGEN', '---', 0, 'var(--text-muted)');
        setGauge('barTlHydration', 'HYDRATION', '---', 0, 'var(--text-muted)');
        setGauge('barTlNutrition', 'NUTRITION', '---', 0, 'var(--text-muted)');
      }
      return;
    }

    const aState = actor && actor.state ? actor.state : null;
    const role = aState ? TelemetryFormatters.formatCrewRole(aState.crew_role) : '';
    const vTypeLabel = TelemetryFormatters.formatVehicleType(situational.vehicleType);
    $('tvTlMfdHeader').textContent = `${vTypeLabel} MFD`;
    $('tvTlSeatBadge').textContent = role ? `${vTypeLabel} • ${role}` : vTypeLabel;

    const flight = vehicle && vehicle.flight ? vehicle.flight : null;
    const inst = flight && flight.instruments ? flight.instruments : null;
    const fState = flight && flight.state ? flight.state : null;
    const fSet = flight && flight.settings ? flight.settings : null;

    if (inst) {
      compassMfd.setHeading(inst.heading || 0, true);
      $('tvMfdSpeed').textContent = `${Math.round(inst.speed || 0)} m/s`;
      const vsi = Math.round(inst.vertical_speed_indicator || 0);
      $('tvMfdVsi').textContent = `${vsi >= 0 ? '+' : ''}${vsi} m/s`;
      $('tvMfdAlt').textContent = inst.altitude !== undefined && inst.altitude !== null
        ? TelemetryFormatters.formatDistance(inst.altitude)
        : 'SPACE';
      $('tvMfdRadarAlt').textContent = `RDR ${TelemetryFormatters.formatDistance(inst.radar_altitude || 0)}`;

      if (inst.g_meter) {
        $('tvMfdGForce').textContent = `${(inst.g_meter.current || 0).toFixed(1)} G`;
        $('tvMfdGPeak').textContent = `PK ${(inst.g_meter.max || 0).toFixed(1)}G`;
      } else {
        $('tvMfdGForce').textContent = '--- G';
        $('tvMfdGPeak').textContent = 'PK ---';
      }

      const h2 = inst.hydrogen_fuel || 0;
      setGauge('barMfdH2', 'H2 FUEL', TelemetryFormatters.formatPercent(h2), h2, h2 < 0.2 ? 'var(--red)' : 'var(--cyan)');

      if (inst.quantum_fuel !== undefined && inst.quantum_fuel !== null) {
        setGauge('barMfdQt', 'QT FUEL', TelemetryFormatters.formatPercent(inst.quantum_fuel), inst.quantum_fuel,
          inst.quantum_fuel < 0.15 ? 'var(--amber)' : 'var(--purple)');
      } else {
        setGauge('barMfdQt', 'QT FUEL', 'N/A', 0, 'var(--text-muted)');
      }

      if (inst.boost) {
        const b = inst.boost;
        const bColor = b.critical ? 'var(--red)' : (b.engaged ? 'var(--amber)' : 'var(--green)');
        const bLabel = b.engaged ? 'BOOST [ON]' : (b.critical ? 'BOOST [CRIT]' : 'BOOST');
        setGauge('barMfdBoost', bLabel, TelemetryFormatters.formatPercent(b.reserves || 0), b.reserves || 0, bColor);
      } else {
        setGauge('barMfdBoost', 'BOOST', '---', 0, 'var(--text-muted)');
      }
    } else {
      compassMfd.setHeading(0, false);
      $('tvMfdSpeed').textContent = '--- m/s';
      $('tvMfdVsi').textContent = '---';
      $('tvMfdAlt').textContent = '---';
      $('tvMfdRadarAlt').textContent = 'RDR ---';
      $('tvMfdGForce').textContent = '--- G';
      $('tvMfdGPeak').textContent = 'PK ---';
      setGauge('barMfdH2', 'H2 FUEL', '---', 0, 'var(--text-muted)');
      setGauge('barMfdQt', 'QT FUEL', '---', 0, 'var(--text-muted)');
      setGauge('barMfdBoost', 'BOOST', '---', 0, 'var(--text-muted)');
    }

    const mm = vehicle && vehicle.master_mode ? vehicle.master_mode : null;
    if (mm) {
      $('pillMfdMode').textContent = TelemetryFormatters.formatMasterMode(mm.mode, Boolean(mm.spooled));
      setTone($('pillMfdMode'), mm.spooled ? 'cyan' : 'amber');
    } else {
      $('pillMfdMode').textContent = 'MODE ---';
      setTone($('pillMfdMode'), 'off');
    }

    const gear = fState ? fState.gear : null;
    $('pillMfdGear').textContent = `GEAR ${TelemetryFormatters.formatDeployment(gear)}`;
    setTone($('pillMfdGear'),
      gear === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED' ? 'green'
        : (gear === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING' || gear === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING' ? 'amber' : 'off'));

    const vtol = fState ? fState.vtol : null;
    $('pillMfdVtol').textContent = `VTOL ${TelemetryFormatters.formatDeployment(vtol)}`;
    setTone($('pillMfdVtol'), vtol === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED' ? 'cyan' : 'off');

    applyAvailabilityPill($('pillMfdCoupled'), 'COUPLED', 'DECPLD', fSet && fSet.ifcs_coupled);
    applyAvailabilityPill($('pillMfdCruise'), 'CRUISE', 'CRUISE', fSet && fSet.ifcs_cruise_mode);
    applyAvailabilityPill($('pillMfdSpdLim'), 'SPD LIM', 'SPD LIM', fSet && fSet.ifcs_speed_limiter);

    const lights = Boolean(vehicle && vehicle.lights_enabled);
    $('pillMfdLights').textContent = lights ? 'LIGHTS ON' : 'LIGHTS';
    setTone($('pillMfdLights'), lights ? 'amber' : 'off');

    const lampOn = Boolean(fSet && fSet.flight_light_amplification);
    $('pillMfdLamp').textContent = 'LAMP';
    setTone($('pillMfdLamp'), lampOn ? 'amber' : 'off');
  }

  function renderTopLeftCopilot(situational, vehicle, actor) {
    const aState = actor && actor.state ? actor.state : null;
    const vTypeLabel = TelemetryFormatters.formatVehicleType(situational.vehicleType);
    $('tvCopilotTlHeader').textContent = `${vTypeLabel} • COPILOT`;

    const opMode = aState && aState.operator_mode ? aState.operator_mode : null;
    const opText = opMode ? TelemetryFormatters.formatOperatorMode(opMode) : 'STANDBY';
    const opActive = Boolean(opMode && opMode !== 'ACTOR_OPERATOR_MODE_UNSPECIFIED' && opMode !== 'ACTOR_OPERATOR_MODE_INACTIVE');
    $('tvCopilotOpBadge').textContent = opText === '---' ? 'OP: STANDBY' : `OP: ${opText}`;
    setTone($('tvCopilotOpBadge'), opActive ? 'cyan' : 'off');

    const flight = vehicle && vehicle.flight ? vehicle.flight : null;
    const inst = flight && flight.instruments ? flight.instruments : null;
    const fState = flight && flight.state ? flight.state : null;
    const pwr = vehicle && vehicle.power ? vehicle.power : null;

    if (inst) {
      $('tvCopilotSpeed').textContent = `${Math.round(inst.speed || 0)} m/s`;
      const vsi = Math.round(inst.vertical_speed_indicator || 0);
      $('tvCopilotVsi').textContent = `VSI ${vsi >= 0 ? '+' : ''}${vsi}`;
      $('tvCopilotHeading').textContent = `${String(Math.round(inst.heading || 0) % 360).padStart(3, '0')}°`;
      $('tvCopilotGForce').textContent = inst.g_meter ? `${(inst.g_meter.current || 0).toFixed(1)} G` : '--- G';
      $('tvCopilotAlt').textContent = inst.altitude !== undefined && inst.altitude !== null
        ? TelemetryFormatters.formatDistance(inst.altitude)
        : 'SPACE';
      $('tvCopilotRadarAlt').textContent = `RDR ${TelemetryFormatters.formatDistance(inst.radar_altitude || 0)}`;

      const h2 = inst.hydrogen_fuel || 0;
      setGauge('barCopilotH2', 'H2 FUEL', TelemetryFormatters.formatPercent(h2), h2, h2 < 0.2 ? 'var(--red)' : 'var(--cyan)');
      if (inst.quantum_fuel !== undefined && inst.quantum_fuel !== null) {
        setGauge('barCopilotQt', 'QT FUEL', TelemetryFormatters.formatPercent(inst.quantum_fuel), inst.quantum_fuel,
          inst.quantum_fuel < 0.15 ? 'var(--amber)' : 'var(--purple)');
      } else {
        setGauge('barCopilotQt', 'QT FUEL', 'N/A', 0, 'var(--text-muted)');
      }
    } else {
      $('tvCopilotSpeed').textContent = '--- m/s';
      $('tvCopilotVsi').textContent = 'VSI ---';
      $('tvCopilotHeading').textContent = '---°';
      $('tvCopilotGForce').textContent = '--- G';
      $('tvCopilotAlt').textContent = '---';
      $('tvCopilotRadarAlt').textContent = 'RDR ---';
      setGauge('barCopilotH2', 'H2 FUEL', '---', 0, 'var(--text-muted)');
      setGauge('barCopilotQt', 'QT FUEL', '---', 0, 'var(--text-muted)');
    }

    const mm = vehicle && vehicle.master_mode ? vehicle.master_mode : null;
    if (mm) {
      $('tvCopilotMasterMode').textContent = TelemetryFormatters.formatMasterMode(mm.mode, Boolean(mm.spooled));
      $('tvCopilotMasterMode').style.color = !mm.spooled
        ? 'var(--amber)'
        : (mm.mode === 'VEHICLE_MASTER_MODE_NAVIGATION' ? 'var(--purple)' : 'var(--cyan)');
    } else {
      $('tvCopilotMasterMode').textContent = '---';
      $('tvCopilotMasterMode').style.color = 'var(--text-muted)';
    }
    $('tvCopilotSeatName').textContent = ((aState && aState.seat_name) || 'COPILOT').toUpperCase();

    const qt = vehicle && vehicle.quantum_travel ? vehicle.quantum_travel : null;
    if (qt) {
      $('tvCopilotQtState').textContent = TelemetryFormatters.formatQuantumState(qt.state);
      const tone = qt.state === 'QUANTUM_TRAVEL_STATE_TRAVELING' ? 'green'
        : (qt.state === 'QUANTUM_TRAVEL_STATE_ALIGNING' || qt.state === 'QUANTUM_TRAVEL_STATE_IDLE' ? 'cyan'
          : (qt.state === 'QUANTUM_TRAVEL_STATE_COOLDOWN' ? 'amber' : 'off'));
      setTone($('tvCopilotQtState'), tone);
      $('tvCopilotQtDest').textContent = qt.destination ? `DEST: ${qt.destination.display_name}` : 'DEST: NO TARGET';
      const parts = [
        `SPL ${TelemetryFormatters.formatPercent(qt.spool_ratio || 0)}`,
        `CAL ${TelemetryFormatters.formatPercent(qt.calibration_ratio || 0)}`
      ];
      if (qt.eta_seconds !== undefined && qt.eta_seconds !== null) parts.push(`ETA ${TelemetryFormatters.formatEta(qt.eta_seconds)}`);
      if (qt.remaining_distance_m !== undefined && qt.remaining_distance_m !== null) parts.push(TelemetryFormatters.formatDistance(qt.remaining_distance_m));
      $('tvCopilotQtProgress').textContent = parts.join(' • ');
    } else {
      $('tvCopilotQtState').textContent = 'NO QDRV';
      setTone($('tvCopilotQtState'), 'off');
      $('tvCopilotQtDest').textContent = 'DEST: NO QUANTUM DRIVE';
      $('tvCopilotQtProgress').textContent = 'QUANTUM SYSTEM UNAVAILABLE';
    }

    setBoolPill($('pillCopilotPwrPlant'), Boolean(pwr && pwr.powerplants));
    setBoolPill($('pillCopilotPwrEng'), Boolean(pwr && pwr.engines));
    setBoolPill($('pillCopilotPwrWpn'), Boolean(pwr && pwr.weapons));
    setBoolPill($('pillCopilotPwrCool'), Boolean(pwr && pwr.coolers));
    setBoolPill($('pillCopilotPwrSens'), Boolean(pwr && pwr.sensors));
    setBoolPill($('pillCopilotPwrShdGen'), Boolean(pwr && pwr.shield_generators));
    setBoolPill($('pillCopilotPwrShdEmt'), Boolean(pwr && pwr.shield_emitters));
    setBoolPill($('pillCopilotPwrLife'), Boolean(pwr && pwr.life_support));
    setBoolPill($('pillCopilotPwrGrav'), Boolean(pwr && pwr.gravity_generators));

    const gear = fState ? fState.gear : null;
    $('pillCopilotGear').textContent = `GEAR ${TelemetryFormatters.formatDeployment(gear)}`;
    setTone($('pillCopilotGear'),
      gear === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED' ? 'green'
        : (gear === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING' || gear === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING' ? 'amber' : 'off'));

    const doors = vehicle && vehicle.doors ? vehicle.doors : null;
    const doorsOpen = Boolean(doors && doors.open_state === 'DOOR_OPEN_STATE_OPENED');
    $('pillCopilotDoors').textContent = doors
      ? (doorsOpen ? 'DOORS OPEN' : (doors.open_state === 'DOOR_OPEN_STATE_CLOSED' ? 'DOORS SHUT' : 'DOORS ---'))
      : 'DOORS ---';
    setTone($('pillCopilotDoors'), doorsOpen ? 'red' : (doors ? 'green' : 'off'));

    const doorsLocked = Boolean(doors && doors.lock_state === 'DOOR_LOCK_STATE_LOCKED');
    $('pillCopilotLocks').textContent = doors
      ? (doorsLocked ? 'LOCKED' : (doors.lock_state === 'DOOR_LOCK_STATE_UNLOCKED' ? 'UNLOCKED' : 'LOCKS ---'))
      : 'LOCKS ---';
    setTone($('pillCopilotLocks'), doorsLocked ? 'cyan' : (doors ? 'amber' : 'off'));

    const lights = Boolean(vehicle && vehicle.lights_enabled);
    $('pillCopilotLights').textContent = lights ? 'LIGHTS ON' : 'LIGHTS';
    setTone($('pillCopilotLights'), lights ? 'amber' : 'off');
  }

  function renderTopLeftGunner(vehicle, weapons, turret, actor, gunfireActive) {
    const aState = actor && actor.state ? actor.state : null;
    const opMode = aState && aState.operator_mode ? aState.operator_mode : null;
    const opText = opMode ? TelemetryFormatters.formatOperatorMode(opMode) : 'TURRET';
    $('tvGunnerOpBadge').textContent = opText === '---' ? 'OP: TURRET' : `OP: ${opText}`;
    setTone($('tvGunnerOpBadge'), 'amber');

    $('tvGunnerSeatName').textContent = ((aState && aState.seat_name) || 'MANNED TURRET').toUpperCase();

    const mm = vehicle && vehicle.master_mode ? vehicle.master_mode.mode : null;
    const inNavMode = mm === 'VEHICLE_MASTER_MODE_NAVIGATION';

    if (weapons) {
      const wList = weapons.weapons || [];
      const total = wList.length;
      const ready = wList.filter((w) => w.ready_to_fire).length;
      const powered = wList.filter((w) => w.is_powered).length;

      $('tvGunnerReadyCount').textContent = `${ready} / ${total} READY`;
      $('tvGunnerReadyCount').style.color = total === 0
        ? 'var(--text-muted)'
        : (ready === total ? 'var(--green)' : ((ready > 0 || powered > 0) ? 'var(--amber)' : 'var(--red)'));
      $('tvGunnerPreset').textContent = `PRESET #${(weapons.preset_index || 0) + 1}: ${weapons.preset_name || 'TURRET'}`;

      if (gunfireActive) {
        $('tvGunnerFiringBadge').textContent = 'FIRING';
        setTone($('tvGunnerFiringBadge'), 'red');
      } else if (inNavMode) {
        $('tvGunnerFiringBadge').textContent = 'NAV SAFE';
        setTone($('tvGunnerFiringBadge'), 'amber');
      } else if (ready > 0) {
        $('tvGunnerFiringBadge').textContent = 'ARMED';
        setTone($('tvGunnerFiringBadge'), 'green');
      } else if (powered > 0) {
        $('tvGunnerFiringBadge').textContent = 'POWERED';
        setTone($('tvGunnerFiringBadge'), 'amber');
      } else {
        $('tvGunnerFiringBadge').textContent = 'OFFLINE';
        setTone($('tvGunnerFiringBadge'), 'off');
      }

      if (total > 0) {
        $('tvGunnerWeaponsList').textContent = wList.slice(0, 6).map((w) => {
          const tag = w.ready_to_fire ? '[RDY]' : (w.is_powered ? '[PWR]' : '[OFF]');
          const grp = w.contained_in_preset ? '*' : ' ';
          return `${grp}${tag} ${w.name}`;
        }).join('\n');
      } else {
        $('tvGunnerWeaponsList').textContent = 'No turret weapons reported';
      }

      const ws = weapons.settings || {};
      setBoolPill($('pillGunnerStagger'), Boolean(ws.staggered_fire));
      setBoolPill($('pillGunnerGimbal'), Boolean(ws.gimbals_locked));
      setBoolPill($('pillGunnerLagPip'), Boolean(ws.use_lag_pips));
      setBoolPill($('pillGunnerSinglePip'), Boolean(ws.use_single_pips));
      setBoolPill($('pillGunnerFadePip'), Boolean(ws.use_fading_pips));
      setBoolPill($('pillGunnerPrecLines'), Boolean(ws.precision_lines));
      setBoolPill($('pillGunnerMagUi'), Boolean(ws.magnified_ui));
    } else {
      $('tvGunnerReadyCount').textContent = '--- READY';
      $('tvGunnerReadyCount').style.color = 'var(--text-muted)';
      $('tvGunnerPreset').textContent = 'PRESET: ---';
      $('tvGunnerFiringBadge').textContent = inNavMode ? 'NAV SAFE' : 'STANDBY';
      setTone($('tvGunnerFiringBadge'), inNavMode ? 'amber' : 'off');
      $('tvGunnerWeaponsList').textContent = 'Waiting for turret weapons telemetry';
      setBoolPill($('pillGunnerStagger'), false);
      setBoolPill($('pillGunnerGimbal'), false);
      setBoolPill($('pillGunnerLagPip'), false);
      setBoolPill($('pillGunnerSinglePip'), false);
      setBoolPill($('pillGunnerFadePip'), false);
      setBoolPill($('pillGunnerPrecLines'), false);
      setBoolPill($('pillGunnerMagUi'), false);
    }

    const fSet = vehicle && vehicle.flight && vehicle.flight.settings ? vehicle.flight.settings : null;
    const lampOn = Boolean((turret && turret.light_amplification) || (fSet && fSet.flight_light_amplification));
    setTone($('pillGunnerLamp'), lampOn ? 'amber' : 'off');
  }

  function renderTopRightQuarter(situational, vehicle, weapons, turret, actor, blinkOn) {
    const mode = situational.topRight;
    const panels = {
      trOnFootExpanded: mode === 'ON_FOOT_EXPANDED',
      trNavQuantum: mode === 'VEHICLE_NAV_QUANTUM',
      trScanningMode: mode === 'VEHICLE_SCANNING',
      trMiningMode: mode === 'VEHICLE_MINING',
      trSalvageMode: mode === 'VEHICLE_SALVAGE',
      trRefuelMode: mode === 'VEHICLE_REFUEL',
      trCopilotTactical: mode === 'COPILOT_TACTICAL',
      trGunnerDefense: mode === 'GUNNER_DEFENSE'
    };
    panels.trCombatScm = !Object.values(panels).some(Boolean);

    for (const [id, visible] of Object.entries(panels)) {
      $(id).classList.toggle('hidden', !visible);
    }

    if (panels.trOnFootExpanded) renderTopRightOnFoot(actor);
    else if (panels.trNavQuantum) renderTopRightNavQuantum(vehicle, blinkOn);
    else if (panels.trScanningMode) renderTopRightScanning(vehicle, blinkOn);
    else if (panels.trMiningMode) renderTopRightMining(vehicle, actor);
    else if (panels.trSalvageMode) renderTopRightSalvage(vehicle, actor, blinkOn);
    else if (panels.trRefuelMode) renderTopRightRefuel(vehicle);
    else if (panels.trCopilotTactical) renderTopRightCopilot(vehicle, weapons, turret, actor, blinkOn);
    else if (panels.trGunnerDefense) renderTopRightGunner(vehicle, weapons, turret, blinkOn);
    else renderTopRightCombat(mode, vehicle, weapons, turret, blinkOn);
  }

  function renderTopRightOnFoot(actor) {
    const vitals = actor && actor.vitals ? actor.vitals : null;
    const env = actor && actor.environment ? actor.environment : null;
    const aState = actor && actor.state ? actor.state : null;

    if (vitals) {
      const hr = vitals.heart_rate || 0;
      $('tvExpHeartRate').textContent = `${Math.round(hr)} BPM`;
      $('tvExpHeartRate').style.color = hr > 125 ? 'var(--amber)' : 'var(--cyan)';

      const temp = (vitals.body_temperature && vitals.body_temperature.current) || 0;
      $('tvExpBodyTemp').textContent = `TEMP: ${temp.toFixed(1)}°C`;
      $('tvExpBodyTemp').style.color = (temp < 35 || temp > 39) ? 'var(--amber)' : 'var(--green)';

      const intox = vitals.intoxication_level || 0;
      $('tvExpIntox').textContent = intox === 0 ? 'SOBER' : (intox === 1 ? 'MILD INTOX' : (intox === 2 ? 'INTOXICATED' : 'OVERDOSE'));
      $('tvExpIntox').style.color = intox >= 2 ? 'var(--red)' : (intox === 1 ? 'var(--amber)' : 'var(--text-secondary)');
      $('tvExpGravity').textContent = `GRAV: ${(vitals.gravity || 0).toFixed(2)}G`;
      $('tvExpPressure').textContent = `ATM: ${(vitals.pressure || 0).toFixed(2)}`;
    }

    if (env) {
      const extT = env.external_temperature || 0;
      $('tvExpExtTemp').textContent = `${extT.toFixed(1)}°C`;
      $('tvExpExtTemp').style.color = (extT < -60 || extT > 60) ? 'var(--amber)' : 'var(--text-primary)';
      const rad = env.ambient_radiation_rate || 0;
      $('tvExpRadiation').textContent = `RADIATION: ${rad.toFixed(2)}`;
      $('tvExpRadiation').style.color = rad > 0.5 ? 'var(--red)' : 'var(--text-secondary)';
      $('tvExpBreathable').textContent = env.breathable_atmosphere ? 'BREATHABLE' : 'HELMET REQ';
      $('tvExpBreathable').style.color = env.breathable_atmosphere ? 'var(--green)' : 'var(--amber)';
    }

    if (aState) {
      $('tvExpHandle').textContent = aState.player_name || 'CITIZEN';
      $('tvExpUec').textContent = TelemetryFormatters.formatUec(aState.uec_balance || 0);
      const cs = aState.crime_stat || 0;
      $('tvExpCrimeStat').textContent = `CRIMESTAT: ${cs}`;
      $('tvExpCrimeStat').style.color = cs > 0 ? 'var(--red)' : 'var(--text-secondary)';

      const loc = aState.location;
      if (loc) {
        $('tvExpArmistice').textContent = loc.armistice_zone ? 'ARMISTICE ZONE' : 'WEAPONS FREE';
        $('tvExpArmistice').style.color = loc.armistice_zone ? 'var(--green)' : 'var(--amber)';
        $('tvExpJurisdiction').textContent = loc.jurisdiction ? loc.jurisdiction.display_name : 'UNMONITORED';
      } else {
        $('tvExpArmistice').textContent = 'UNKNOWN ZONE';
        $('tvExpArmistice').style.color = 'var(--text-muted)';
        $('tvExpJurisdiction').textContent = '---';
      }
    }
  }

  function renderTopRightCombat(mode, vehicle, weapons, turret, blinkOn) {
    let header = 'SCM • SHIELDS & WEAPONS';
    if (mode === 'VEHICLE_MISSILE') header = 'SCM • MISSILE & ORDNANCE OPS';
    else if (mode === 'VEHICLE_TURRET') header = 'TURRET • SHIELDS & WEAPONS';
    else if (vehicle && vehicle.master_mode && vehicle.master_mode.mode === 'VEHICLE_MASTER_MODE_STEALTH') {
      header = 'STEALTH • DEFENSE & WEAPONS';
    }
    $('tvTrCombatHeader').textContent = header;

    updateShieldView(shieldViews.combat, vehicle);

    const shields = vehicle && vehicle.shields ? vehicle.shields : null;
    const shTxt = shields ? TelemetryFormatters.formatPercent(shields.level || 0) : 'N/A';
    const hlTxt = vehicle && vehicle.health !== undefined && vehicle.health !== null
      ? TelemetryFormatters.formatPercent(vehicle.health)
      : 'N/A';
    $('tvTrShieldSummary').textContent = `SHD ${shTxt}   HULL ${hlTxt}`;

    if (weapons) {
      $('tvTrWeaponPreset').textContent = `PRESET #${(weapons.preset_index || 0) + 1}: ${weapons.preset_name || 'DEFAULT'}`;
      let decoys = 0, noise = 0;
      for (const cm of (weapons.countermeasures || [])) {
        if (cm.type === 'COUNTERMEASURE_TYPE_DECOY') decoys += (cm.amount || 0);
        else if (cm.type === 'COUNTERMEASURE_TYPE_NOISE') noise += (cm.amount || 0);
      }
      $('tvTrCountermeasures').textContent = `DECOY:${decoys}  NOISE:${noise}`;

      const ws = weapons.settings || {};
      setBoolPill($('pillTrStagger'), Boolean(ws.staggered_fire));
      setBoolPill($('pillTrGimbal'), Boolean(ws.gimbals_locked));
      setBoolPill($('pillTrLagPip'), Boolean(ws.use_lag_pips));
      if (mode === 'VEHICLE_TURRET' && turret) {
        $('pillTrTurretNvg').textContent = 'LAMP';
        setTone($('pillTrTurretNvg'), turret.light_amplification ? 'amber' : 'off');
      } else {
        $('pillTrTurretNvg').textContent = '1-PIP';
        setBoolPill($('pillTrTurretNvg'), Boolean(ws.use_single_pips));
      }

      const wList = weapons.weapons || [];
      if (wList.length > 0) {
        $('tvTrWeaponsList').textContent = wList.slice(0, 5).map((w) => {
          const tag = w.ready_to_fire ? '[RDY]' : (w.is_powered ? '[PWR]' : '[OFF]');
          const grp = w.contained_in_preset ? '*' : ' ';
          return `${grp}${tag} ${w.name}`;
        }).join('\n');
      } else {
        $('tvTrWeaponsList').textContent = 'No weapons reported';
      }
    } else {
      $('tvTrWeaponPreset').textContent = 'PRESET: ---';
      $('tvTrCountermeasures').textContent = 'D:-- N:--';
      $('tvTrWeaponsList').textContent = 'Weapons telemetry inactive';
    }

    const ann = vehicle && vehicle.annunciators ? vehicle.annunciators : null;
    applyAnnunciator($('annPwr'), ann && ann.pwr, blinkOn);
    applyAnnunciator($('annWpn'), ann && ann.wpn, blinkOn);
    applyAnnunciator($('annThr'), ann && ann.thr, blinkOn);
    applyAnnunciator($('annShld'), ann && ann.shld, blinkOn);
    applyAnnunciator($('annCool'), ann && ann.cool, blinkOn);
    applyAnnunciator($('annRadr'), ann && ann.radr, blinkOn);
    applyAnnunciator($('annProx'), ann && ann.prox, blinkOn);
    applyAnnunciator($('annHit'), ann && ann.hit, blinkOn);
    applyAnnunciator($('annMisl'), ann && ann.misl, blinkOn);
    applyInAirAndDoorPills($('annScmInAir'), $('annScmDoorOpen'), vehicle);
  }

  function renderTopRightNavQuantum(vehicle, blinkOn) {
    updateShieldView(shieldViews.nav, vehicle);
    const qt = vehicle && vehicle.quantum_travel ? vehicle.quantum_travel : null;
    const flight = vehicle && vehicle.flight ? vehicle.flight : null;
    const inst = flight && flight.instruments ? flight.instruments : null;
    const fSet = flight && flight.settings ? flight.settings : null;
    const ann = vehicle && vehicle.annunciators ? vehicle.annunciators : null;

    if (qt) {
      $('tvNavQtStateBadge').textContent = TelemetryFormatters.formatQuantumState(qt.state);
      const tone = qt.state === 'QUANTUM_TRAVEL_STATE_TRAVELING' ? 'green'
        : (qt.state === 'QUANTUM_TRAVEL_STATE_ALIGNING' || qt.state === 'QUANTUM_TRAVEL_STATE_IDLE' ? 'cyan'
          : (qt.state === 'QUANTUM_TRAVEL_STATE_COOLDOWN' ? 'amber' : 'off'));
      setTone($('tvNavQtStateBadge'), tone);
      $('tvNavQtDest').textContent = qt.destination ? `DEST: ${qt.destination.display_name}` : 'DEST: NO TARGET LOCKED';
      setGauge('barNavSpool', 'QT SPOOL', TelemetryFormatters.formatPercent(qt.spool_ratio || 0), qt.spool_ratio || 0, 'var(--cyan)');
      setGauge('barNavCalib', 'CALIBRATION', TelemetryFormatters.formatPercent(qt.calibration_ratio || 0), qt.calibration_ratio || 0, 'var(--green)');
      $('tvNavEta').textContent = qt.eta_seconds !== undefined && qt.eta_seconds !== null ? TelemetryFormatters.formatEta(qt.eta_seconds) : '---';
      $('tvNavDist').textContent = qt.remaining_distance_m !== undefined && qt.remaining_distance_m !== null ? TelemetryFormatters.formatDistance(qt.remaining_distance_m) : '---';
    } else {
      $('tvNavQtStateBadge').textContent = 'NO QDRV';
      setTone($('tvNavQtStateBadge'), 'off');
      $('tvNavQtDest').textContent = 'DEST: NO QUANTUM DRIVE';
      setGauge('barNavSpool', 'QT SPOOL', '---', 0, 'var(--text-muted)');
      setGauge('barNavCalib', 'CALIBRATION', '---', 0, 'var(--text-muted)');
      $('tvNavEta').textContent = '---';
      $('tvNavDist').textContent = '---';
    }

    $('tvNavQtFuel').textContent = (inst && inst.quantum_fuel !== undefined && inst.quantum_fuel !== null)
      ? TelemetryFormatters.formatPercent(inst.quantum_fuel)
      : 'N/A';

    applyAvailabilityPill($('pillNavGSafe'), 'G-SAFE', 'G-SAFE', fSet && fSet.ifcs_g_safe);
    applyAvailabilityPill($('pillNavEsp'), 'ESP', 'ESP', fSet && fSet.ifcs_esp);
    applyAvailabilityPill($('pillNavGrav'), 'GRAV CMP', 'GRAV CMP', fSet && fSet.ifcs_gravity_compensation);
    applyAvailabilityPill($('pillNavProx'), 'PROX AST', 'PROX AST', fSet && fSet.ifcs_proximity_assist);
    applyAvailabilityPill($('pillNavWind'), 'WIND CMP', 'WIND CMP', fSet && fSet.ifcs_wind_compensation);
    applyAvailabilityPill($('pillNavStab'), 'STAB', 'STAB', fSet && fSet.ifcs_stability);
    applyAnnunciator($('pillNavQtAnn'), ann && ann.qdrv, blinkOn);
    applyInAirAndDoorPills($('pillNavInAir'), $('pillNavDoorOpen'), vehicle);
  }

  function renderTopRightScanning(vehicle, blinkOn) {
    updateShieldView(shieldViews.scan, vehicle);
    const pwr = vehicle && vehicle.power ? vehicle.power : null;
    const ann = vehicle && vehicle.annunciators ? vehicle.annunciators : null;
    const flight = vehicle && vehicle.flight ? vehicle.flight : null;
    const inst = flight && flight.instruments ? flight.instruments : null;
    const fSet = flight && flight.settings ? flight.settings : null;

    const sensorsOn = Boolean(pwr && pwr.sensors);
    const pinging = ann && (ann.radr === 'ANNUNCIATOR_STATE_MINOR_FLASHING' || ann.radr === 'ANNUNCIATOR_STATE_MAJOR_FLASHING');
    $('tvScanRadarStatus').textContent = !sensorsOn ? 'OFFLINE' : (pinging ? 'PINGING' : 'ACTIVE');
    $('tvScanRadarStatus').style.color = !sensorsOn ? 'var(--red)' : (pinging ? 'var(--amber)' : 'var(--cyan)');

    if (inst) {
      $('tvScanHeading').textContent = `HDG ${String(Math.round(inst.heading || 0) % 360).padStart(3, '0')}°`;
      $('tvScanRadarAlt').textContent = TelemetryFormatters.formatDistance(inst.radar_altitude || 0);
      $('tvScanAslAlt').textContent = inst.altitude !== undefined && inst.altitude !== null
        ? `ASL ${TelemetryFormatters.formatDistance(inst.altitude)}`
        : 'ASL SPACE';
      $('tvScanAtmo').textContent = (inst.atmospheric_density || 0) > 0.001
        ? `${inst.atmospheric_density.toFixed(2)} kg/m³`
        : 'VACUUM';
      $('tvScanSpeed').textContent = `SPD ${Math.round(inst.speed || 0)} m/s`;
    } else {
      $('tvScanHeading').textContent = 'HDG ---°';
      $('tvScanRadarAlt').textContent = '---';
      $('tvScanAslAlt').textContent = 'ASL ---';
      $('tvScanAtmo').textContent = '---';
      $('tvScanSpeed').textContent = 'SPD ---';
    }

    setBoolPill($('pillScanSensPwr'), sensorsOn);
    applyAnnunciator($('pillScanRadrAnn'), ann && ann.radr, blinkOn);
    applyAnnunciator($('pillScanProxAnn'), ann && ann.prox, blinkOn);
    applyAnnunciator($('pillScanHitAnn'), ann && ann.hit, blinkOn);
    applyAnnunciator($('pillScanMislAnn'), ann && ann.misl, blinkOn);
    setTone($('pillScanAdvHud'), (fSet && fSet.advanced_hud_labels) ? 'cyan' : 'off');
    applyAvailabilityPill($('pillScanCoupled'), 'COUPLED', 'DECPLD', fSet && fSet.ifcs_coupled);
    applyInAirAndDoorPills($('pillScanInAir'), $('pillScanDoorOpen'), vehicle);
  }

  function renderTopRightMining(vehicle, actor) {
    updateShieldView(shieldViews.mine, vehicle);
    const flight = vehicle && vehicle.flight ? vehicle.flight : null;
    const inst = flight && flight.instruments ? flight.instruments : null;
    const fState = flight && flight.state ? flight.state : null;
    const fSet = flight && flight.settings ? flight.settings : null;
    const pwr = vehicle && vehicle.power ? vehicle.power : null;
    const vitals = actor && actor.vitals ? actor.vitals : null;

    if (inst) {
      $('tvMineSpeed').textContent = `${(inst.speed || 0).toFixed(1)} m/s`;
      const vsi = inst.vertical_speed_indicator || 0;
      $('tvMineVsi').textContent = `VSI ${vsi >= 0 ? '+' : ''}${vsi.toFixed(1)} m/s`;
      $('tvMineRadarAlt').textContent = TelemetryFormatters.formatDistance(inst.radar_altitude || 0);
      $('tvMineBoost').textContent = inst.boost ? `BOOST ${TelemetryFormatters.formatPercent(inst.boost.reserves || 0)}` : 'BOOST ---';
    } else {
      $('tvMineSpeed').textContent = '--- m/s';
      $('tvMineVsi').textContent = 'VSI ---';
      $('tvMineRadarAlt').textContent = '---';
      $('tvMineBoost').textContent = 'BOOST ---';
    }

    $('tvMineSurface').textContent = (fState && fState.is_landed) ? 'LANDED' : 'HOVERING';
    $('tvMineGravity').textContent = vitals ? `${(vitals.gravity || 0).toFixed(2)} G` : '--- G';

    const vtol = fState ? fState.vtol : null;
    $('pillMineVtol').textContent = `VTOL ${TelemetryFormatters.formatDeployment(vtol)}`;
    setTone($('pillMineVtol'), vtol === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED' ? 'cyan' : 'off');
    applyAvailabilityPill($('pillMineGravCmp'), 'GRAV CMP', 'GRAV CMP', fSet && fSet.ifcs_gravity_compensation);
    applyAvailabilityPill($('pillMineCoupled'), 'COUPLED', 'DECPLD', fSet && fSet.ifcs_coupled);
    applyAvailabilityPill($('pillMineProx'), 'PROX AST', 'PROX AST', fSet && fSet.ifcs_proximity_assist);
    applyAvailabilityPill($('pillMineStab'), 'STAB', 'STAB', fSet && fSet.ifcs_stability);

    setBoolPill($('pillMinePwrPlant'), Boolean(pwr && pwr.powerplants));
    setBoolPill($('pillMinePwrEng'), Boolean(pwr && pwr.engines));
    setBoolPill($('pillMinePwrLaser'), Boolean(pwr && pwr.weapons));
    setBoolPill($('pillMinePwrCool'), Boolean(pwr && pwr.coolers));
    setBoolPill($('pillMinePwrShld'), Boolean(pwr && pwr.shield_generators));
    setBoolPill($('pillMinePwrSens'), Boolean(pwr && pwr.sensors));
    applyInAirAndDoorPills($('pillMineInAir'), $('pillMineDoorOpen'), vehicle);
  }

  function renderTopRightSalvage(vehicle, actor, blinkOn) {
    updateShieldView(shieldViews.salv, vehicle);
    const flight = vehicle && vehicle.flight ? vehicle.flight : null;
    const inst = flight && flight.instruments ? flight.instruments : null;
    const fState = flight && flight.state ? flight.state : null;
    const fSet = flight && flight.settings ? flight.settings : null;
    const pwr = vehicle && vehicle.power ? vehicle.power : null;
    const ann = vehicle && vehicle.annunciators ? vehicle.annunciators : null;
    const vitals = actor && actor.vitals ? actor.vitals : null;

    if (inst) {
      $('tvSalvSpeed').textContent = `${(inst.speed || 0).toFixed(1)} m/s`;
      $('tvSalvRadarAlt').textContent = `RDR ${TelemetryFormatters.formatDistance(inst.radar_altitude || 0)}`;
    } else {
      $('tvSalvSpeed').textContent = '--- m/s';
      $('tvSalvRadarAlt').textContent = 'RDR ---';
    }

    const doorsOpen = Boolean(vehicle && vehicle.doors && vehicle.doors.open_state === 'DOOR_OPEN_STATE_OPENED');
    $('tvSalvDoors').textContent = (vehicle && vehicle.doors) ? (doorsOpen ? 'BAY OPEN' : 'BAY SHUT') : '---';
    $('tvSalvDoors').style.color = doorsOpen ? 'var(--amber)' : 'var(--green)';
    $('tvSalvGravity').textContent = vitals ? `GRAV ${(vitals.gravity || 0).toFixed(2)} G` : 'GRAV ---';

    const lights = Boolean(vehicle && vehicle.lights_enabled);
    const nvg = Boolean(fSet && fSet.flight_light_amplification);
    $('tvSalvOptics').textContent = (lights && nvg) ? 'LTS + LAMP' : (lights ? 'LIGHTS ON' : (nvg ? 'LAMP' : 'LIGHTS OFF'));
    $('tvSalvOptics').style.color = (lights || nvg) ? 'var(--amber)' : 'var(--text-muted)';

    const coupledActive = fSet && fSet.ifcs_coupled ? fSet.ifcs_coupled.active : null;
    $('tvSalvFlightMode').textContent = coupledActive === true ? 'COUPLED' : (coupledActive === false ? 'DECOUPLED' : 'IFCS ---');

    applyAvailabilityPill($('pillSalvCoupled'), 'COUPLED', 'DECPLD', fSet && fSet.ifcs_coupled);
    const vtol = fState ? fState.vtol : null;
    $('pillSalvVtol').textContent = `VTOL ${TelemetryFormatters.formatDeployment(vtol)}`;
    setTone($('pillSalvVtol'), vtol === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED' ? 'cyan' : 'off');
    applyAnnunciator($('pillSalvProx'), ann && ann.prox, blinkOn);
    setBoolPill($('pillSalvLife'), Boolean(pwr && pwr.life_support));
    setBoolPill($('pillSalvGravGen'), Boolean(pwr && pwr.gravity_generators));
    setBoolPill($('pillSalvPwrPlant'), Boolean(pwr && pwr.powerplants));
    setBoolPill($('pillSalvPwrEng'), Boolean(pwr && pwr.engines));
    setBoolPill($('pillSalvPwrBeam'), Boolean(pwr && pwr.weapons));
    setBoolPill($('pillSalvPwrCool'), Boolean(pwr && pwr.coolers));
    setBoolPill($('pillSalvPwrShld'), Boolean(pwr && pwr.shield_generators));
    setBoolPill($('pillSalvPwrSens'), Boolean(pwr && pwr.sensors));
    applyInAirAndDoorPills($('pillSalvInAir'), $('pillSalvDoorOpen'), vehicle);
  }

  function renderTopRightRefuel(vehicle) {
    updateShieldView(shieldViews.refuel, vehicle);
    const flight = vehicle && vehicle.flight ? vehicle.flight : null;
    const inst = flight && flight.instruments ? flight.instruments : null;
    const fSet = flight && flight.settings ? flight.settings : null;

    if (inst) {
      setGauge('barRefuelH2', 'HYDROGEN FUEL', TelemetryFormatters.formatPercent(inst.hydrogen_fuel || 0), inst.hydrogen_fuel || 0, 'var(--cyan)');
      if (inst.quantum_fuel !== undefined && inst.quantum_fuel !== null) {
        setGauge('barRefuelQt', 'QUANTUM FUEL', TelemetryFormatters.formatPercent(inst.quantum_fuel), inst.quantum_fuel, 'var(--purple)');
      } else {
        setGauge('barRefuelQt', 'QUANTUM FUEL', 'N/A', 0, 'var(--text-muted)');
      }
      $('tvRefuelStatus').textContent = `SPD ${(inst.speed || 0).toFixed(1)} m/s  •  RDR ALT ${TelemetryFormatters.formatDistance(inst.radar_altitude || 0)}`;
    } else {
      setGauge('barRefuelH2', 'HYDROGEN FUEL', '---', 0, 'var(--text-muted)');
      setGauge('barRefuelQt', 'QUANTUM FUEL', '---', 0, 'var(--text-muted)');
      $('tvRefuelStatus').textContent = 'SPD --- m/s  •  RDR ALT ---';
    }

    applyAvailabilityPill($('pillRefuelCoupled'), 'COUPLED', 'DECPLD', fSet && fSet.ifcs_coupled);
    applyAvailabilityPill($('pillRefuelProx'), 'PROX AST', 'PROX AST', fSet && fSet.ifcs_proximity_assist);
    applyInAirAndDoorPills($('pillRefuelInAir'), $('pillRefuelDoorOpen'), vehicle);
  }

  function renderTopRightCopilot(vehicle, weapons, turret, actor, blinkOn) {
    updateShieldView(shieldViews.copilot, vehicle);

    const shields = vehicle && vehicle.shields ? vehicle.shields : null;
    const shTxt = shields ? TelemetryFormatters.formatPercent(shields.level || 0) : 'N/A';
    const hlTxt = vehicle && vehicle.health !== undefined && vehicle.health !== null
      ? TelemetryFormatters.formatPercent(vehicle.health)
      : 'N/A';
    $('tvCopilotShieldSummary').textContent = `SHD ${shTxt}   HULL ${hlTxt}`;

    const flight = vehicle && vehicle.flight ? vehicle.flight : null;
    const inst = flight && flight.instruments ? flight.instruments : null;
    const fState = flight && flight.state ? flight.state : null;
    const fSet = flight && flight.settings ? flight.settings : null;
    const aState = actor && actor.state ? actor.state : null;

    applyAvailabilityPill($('pillCopilotCoupled'), 'CPLD', 'DCPL', fSet && fSet.ifcs_coupled);
    const vtol = fState ? fState.vtol : null;
    $('pillCopilotVtol').textContent = `VTOL ${TelemetryFormatters.formatDeployment(vtol)}`;
    setTone($('pillCopilotVtol'), vtol === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED' ? 'cyan' : 'off');

    if (inst && inst.boost) {
      const b = inst.boost;
      $('pillCopilotBoost').textContent = `BST ${TelemetryFormatters.formatPercent(b.reserves || 0)}`;
      setTone($('pillCopilotBoost'), b.critical ? 'red' : (b.engaged ? 'amber' : 'green'));
    } else {
      $('pillCopilotBoost').textContent = 'BST ---';
      setTone($('pillCopilotBoost'), 'off');
    }

    const lampOn = Boolean((turret && turret.light_amplification) || (fSet && fSet.flight_light_amplification));
    setTone($('pillCopilotLamp'), lampOn ? 'amber' : 'off');

    if (weapons) {
      let decoys = 0, noise = 0;
      for (const cm of (weapons.countermeasures || [])) {
        if (cm.type === 'COUNTERMEASURE_TYPE_DECOY') decoys += (cm.amount || 0);
        else if (cm.type === 'COUNTERMEASURE_TYPE_NOISE') noise += (cm.amount || 0);
      }
      $('tvCopilotCountermeasures').textContent = `DECOY:${decoys}  NOISE:${noise}`;
    } else {
      $('tvCopilotCountermeasures').textContent = 'D:-- N:--';
    }

    const wList = weapons && Array.isArray(weapons.weapons) ? weapons.weapons : [];
    if (wList.length > 0) {
      $('tvCopilotPresetOrSeat').textContent = `PRESET #${(weapons.preset_index || 0) + 1}: ${weapons.preset_name || 'STATION'}`;
      $('tvCopilotWeaponsOrSystems').textContent = wList.slice(0, 6).map((w) => {
        const tag = w.ready_to_fire ? '[RDY]' : (w.is_powered ? '[PWR]' : '[OFF]');
        const grp = w.contained_in_preset ? '*' : ' ';
        return `${grp}${tag} ${w.name}`;
      }).join('\n');
    } else {
      const seatLabel = ((aState && aState.seat_name) || 'COPILOT').toUpperCase();
      $('tvCopilotPresetOrSeat').textContent = `SEAT: ${seatLabel}`;
      const coreStr = (fSet && fSet.ifcs_core && fSet.ifcs_core.active) ? 'ON' : 'OFF';
      const gSafeStr = (fSet && fSet.ifcs_g_safe && fSet.ifcs_g_safe.active) ? 'ON' : 'OFF';
      const espStr = (fSet && fSet.ifcs_esp && fSet.ifcs_esp.active) ? 'ON' : 'OFF';
      const proxStr = (fSet && fSet.ifcs_proximity_assist && fSet.ifcs_proximity_assist.active) ? 'ON' : 'OFF';
      const gravStr = (fSet && fSet.ifcs_gravity_compensation && fSet.ifcs_gravity_compensation.active) ? 'ON' : 'OFF';
      const stabStr = (fSet && fSet.ifcs_stability && fSet.ifcs_stability.active) ? 'ON' : 'OFF';
      const atmoStr = inst
        ? ((inst.atmospheric_density || 0) > 0.001 ? `${inst.atmospheric_density.toFixed(2)} kg/m³` : 'VACUUM')
        : '---';
      const peakGStr = (inst && inst.g_meter) ? `${(inst.g_meter.max || 0).toFixed(1)}G` : '---';
      $('tvCopilotWeaponsOrSystems').textContent = [
        `IFCS: CORE ${coreStr} • G-SAFE ${gSafeStr} • ESP ${espStr}`,
        `ASSIST: PROX ${proxStr} • GRAV ${gravStr} • STAB ${stabStr}`,
        `ATMO: ${atmoStr} • PEAK G: ${peakGStr}`,
        'STATION WEAPONS: NONE ASSIGNED'
      ].join('\n');
    }

    const ann = vehicle && vehicle.annunciators ? vehicle.annunciators : null;
    applyAnnunciator($('annCopilotPwr'), ann && ann.pwr, blinkOn);
    applyAnnunciator($('annCopilotWpn'), ann && ann.wpn, blinkOn);
    applyAnnunciator($('annCopilotThr'), ann && ann.thr, blinkOn);
    applyAnnunciator($('annCopilotShld'), ann && ann.shld, blinkOn);
    applyAnnunciator($('annCopilotCool'), ann && ann.cool, blinkOn);
    applyAnnunciator($('annCopilotQdrv'), ann && ann.qdrv, blinkOn);
    applyAnnunciator($('annCopilotRadr'), ann && ann.radr, blinkOn);
    applyAnnunciator($('annCopilotProx'), ann && ann.prox, blinkOn);
    applyAnnunciator($('annCopilotHit'), ann && ann.hit, blinkOn);
    applyAnnunciator($('annCopilotMisl'), ann && ann.misl, blinkOn);
    applyInAirAndDoorPills($('annCopilotInAir'), $('annCopilotDoorOpen'), vehicle);
  }

  function renderTopRightGunner(vehicle, weapons, turret, blinkOn) {
    updateShieldView(shieldViews.gunner, vehicle);

    if (weapons) {
      let decoys = 0, noise = 0;
      for (const cm of (weapons.countermeasures || [])) {
        if (cm.type === 'COUNTERMEASURE_TYPE_DECOY') decoys += (cm.amount || 0);
        else if (cm.type === 'COUNTERMEASURE_TYPE_NOISE') noise += (cm.amount || 0);
      }
      $('tvGunnerCountermeasures').textContent = `DECOY:${decoys}  NOISE:${noise}`;
    } else {
      $('tvGunnerCountermeasures').textContent = 'D:-- N:--';
    }

    const mm = vehicle && vehicle.master_mode ? vehicle.master_mode : null;
    if (mm) {
      $('tvGunnerMasterMode').textContent = TelemetryFormatters.formatMasterMode(mm.mode, Boolean(mm.spooled));
      setTone($('tvGunnerMasterMode'), (!mm.spooled || mm.mode === 'VEHICLE_MASTER_MODE_NAVIGATION') ? 'amber' : 'cyan');
    } else {
      $('tvGunnerMasterMode').textContent = 'MODE ---';
      setTone($('tvGunnerMasterMode'), 'off');
    }

    const shields = vehicle && vehicle.shields ? vehicle.shields : null;
    if (shields) {
      const lvl = shields.level || 0;
      $('tvGunnerShieldPct').textContent = `SHD ${TelemetryFormatters.formatPercent(lvl)}`;
      $('tvGunnerShieldPct').style.color = lvl < 0.25 ? 'var(--red)' : (lvl < 0.6 ? 'var(--amber)' : 'var(--cyan)');
    } else {
      $('tvGunnerShieldPct').textContent = 'SHD N/A';
      $('tvGunnerShieldPct').style.color = 'var(--text-muted)';
    }

    if (vehicle && vehicle.health !== undefined && vehicle.health !== null) {
      const hl = vehicle.health;
      $('tvGunnerHullPct').textContent = `HULL ${TelemetryFormatters.formatPercent(hl)}`;
      $('tvGunnerHullPct').style.color = hl < 0.35 ? 'var(--red)' : (hl < 0.7 ? 'var(--amber)' : 'var(--green)');
    } else {
      $('tvGunnerHullPct').textContent = 'HULL N/A';
      $('tvGunnerHullPct').style.color = 'var(--text-muted)';
    }

    const ann = vehicle && vehicle.annunciators ? vehicle.annunciators : null;
    const isAlert = (st) => st === 'ANNUNCIATOR_STATE_MAJOR_FLASHING' || st === 'ANNUNCIATOR_STATE_MAJOR_ON' || st === 'ANNUNCIATOR_STATE_MINOR_FLASHING';
    const isProx = (st) => isAlert(st) || st === 'ANNUNCIATOR_STATE_MINOR_ON';

    if (ann && isAlert(ann.misl)) {
      $('tvGunnerThreatStatus').textContent = 'MISSILE LOCK!';
      $('tvGunnerThreatStatus').style.color = blinkOn ? 'var(--red)' : 'var(--amber)';
    } else if (ann && isAlert(ann.hit)) {
      $('tvGunnerThreatStatus').textContent = 'TAKING FIRE!';
      $('tvGunnerThreatStatus').style.color = blinkOn ? 'var(--red)' : 'var(--amber)';
    } else if (ann && isProx(ann.prox)) {
      $('tvGunnerThreatStatus').textContent = 'PROXIMITY';
      $('tvGunnerThreatStatus').style.color = 'var(--amber)';
    } else {
      $('tvGunnerThreatStatus').textContent = 'ALL CLEAR';
      $('tvGunnerThreatStatus').style.color = 'var(--green)';
    }

    const flight = vehicle && vehicle.flight ? vehicle.flight : null;
    const inst = flight && flight.instruments ? flight.instruments : null;
    const fSet = flight && flight.settings ? flight.settings : null;
    const lampOn = Boolean((turret && turret.light_amplification) || (fSet && fSet.flight_light_amplification));
    $('tvGunnerLampStatus').textContent = lampOn ? 'LAMP ON' : 'LAMP OFF';
    $('tvGunnerLampStatus').style.color = lampOn ? 'var(--amber)' : 'var(--text-muted)';

    if (inst) {
      $('tvGunnerHostSpeed').textContent = `${Math.round(inst.speed || 0)} m/s`;
      $('tvGunnerHostHeading').textContent = `HDG ${String(Math.round(inst.heading || 0) % 360).padStart(3, '0')}°`;
      const gText = inst.g_meter ? `${(inst.g_meter.current || 0).toFixed(1)} G` : '--- G';
      const boostOrRdr = (inst.boost && inst.boost.engaged)
        ? 'BOOST ON'
        : `RDR ${TelemetryFormatters.formatDistance(inst.radar_altitude || 0)}`;
      $('tvGunnerHostGForce').textContent = `${gText}  •  ${boostOrRdr}`;
    } else {
      $('tvGunnerHostSpeed').textContent = '--- m/s';
      $('tvGunnerHostHeading').textContent = 'HDG ---°';
      $('tvGunnerHostGForce').textContent = '--- G  •  RDR ---';
    }

    applyAnnunciator($('annGunnerWpn'), ann && ann.wpn, blinkOn);
    applyAnnunciator($('annGunnerShld'), ann && ann.shld, blinkOn);
    applyAnnunciator($('annGunnerPwr'), ann && ann.pwr, blinkOn);
    applyAnnunciator($('annGunnerCool'), ann && ann.cool, blinkOn);
    applyAnnunciator($('annGunnerRadr'), ann && ann.radr, blinkOn);
    applyAnnunciator($('annGunnerHit'), ann && ann.hit, blinkOn);
    applyAnnunciator($('annGunnerMisl'), ann && ann.misl, blinkOn);
    applyAnnunciator($('annGunnerProx'), ann && ann.prox, blinkOn);
    applyAnnunciator($('annGunnerThr'), ann && ann.thr, blinkOn);
    applyInAirAndDoorPills($('annGunnerInAir'), $('annGunnerDoorOpen'), vehicle);
  }

  function renderBottomPanel(snapshot, vehicle, actor, game) {
    // Col 1: Active Mission
    const contract = snapshot.cachedContract;
    if (contract) {
      $('tvMissionTitle').textContent = contract.title || 'ACTIVE CONTRACT';
      $('tvMissionProgress').textContent = `${contract.objectives_completed || 0}/${contract.objectives_total || 0}`;
      setTone($('tvMissionProgress'), 'cyan');
      $('tvMissionObjective').textContent = (contract.current_objective && contract.current_objective.text)
        ? contract.current_objective.text
        : 'No active objective text';
      $('tvMissionGiver').textContent = contract.giver_name || '';

      if (contract.ends_at_unix_ms !== undefined && contract.ends_at_unix_ms !== null) {
        const nowMs = (snapshot.frame && snapshot.frame.header && snapshot.frame.header.game_time_unix_ms) || Date.now();
        $('tvMissionTimer').classList.remove('hidden');
        $('tvMissionTimer').textContent = `⏱ ${TelemetryFormatters.formatCountdown(contract.ends_at_unix_ms, nowMs)}`;
      } else {
        $('tvMissionTimer').classList.add('hidden');
      }
    } else {
      $('tvMissionTitle').textContent = 'NO TRACKED CONTRACT';
      $('tvMissionProgress').textContent = '0/0';
      setTone($('tvMissionProgress'), 'off');
      $('tvMissionTimer').classList.add('hidden');
      $('tvMissionObjective').textContent = 'Track a mission in mobiGlas to display live objectives.';
      $('tvMissionGiver').textContent = '';
    }

    // Col 2: Location, Jurisdiction & bottom-justified 6-line events (latest bold)
    const aState = actor && actor.state ? actor.state : null;
    const loc = aState && aState.location ? aState.location : null;
    if (loc && Array.isArray(loc.hierarchy) && loc.hierarchy.length > 0) {
      $('tvBottomLocation').textContent = loc.hierarchy.map((h) => h.display_name || h.id).join(' › ');
      const jur = loc.jurisdiction ? loc.jurisdiction.display_name : 'UNMONITORED';
      const arm = loc.armistice_zone ? 'ARMISTICE' : 'WEAPONS FREE';
      $('tvBottomJurisdiction').textContent = `${jur}  •  ${arm}`;
    } else {
      $('tvBottomLocation').textContent = 'DEEP SPACE / UNKNOWN';
      $('tvBottomJurisdiction').textContent = 'UNMONITORED';
    }

    const recentEvents = snapshot.recentEvents || [];
    const evFp = recentEvents.map((e) => `${e.timestampMs}:${e.type}:${e.detail}`).join('|');
    if (evFp !== lastEventsFingerprint) {
      lastEventsFingerprint = evFp;
      const evContainer = $('tvBottomEvents');
      evContainer.innerHTML = '';
      const last6 = recentEvents.slice(-6).reverse();
      last6.forEach((ev, idx) => {
        const div = document.createElement('div');
        div.className = idx === 0 ? 'event-line latest' : 'event-line';
        div.textContent = TelemetryFormatters.formatEvent(ev.type, ev.detail);
        evContainer.appendChild(div);
      });
    }

    // Col 3: ATMO & Environment
    const inst = vehicle && vehicle.flight && vehicle.flight.instruments ? vehicle.flight.instruments : null;
    const vitals = actor && actor.vitals ? actor.vitals : null;
    const env = actor && actor.environment ? actor.environment : null;

    let inAtmo = false;
    let atmoLabel = 'ATMO ---';
    if (inst) {
      inAtmo = (inst.atmospheric_density || 0) > 0.001;
      atmoLabel = inAtmo ? `ATMO ${inst.atmospheric_density.toFixed(2)}` : 'VACUUM';
    } else if (vitals) {
      inAtmo = (vitals.pressure || 0) > 0.01;
      atmoLabel = inAtmo ? `ATMO ${vitals.pressure.toFixed(1)}` : 'VACUUM';
    }
    $('pillBottomAtmo').textContent = atmoLabel;
    setTone($('pillBottomAtmo'), inAtmo ? 'cyan' : 'off');

    if (env) {
      $('pillBottomBreathable').textContent = env.breathable_atmosphere ? 'BREATHABLE' : 'NO O2';
      setTone($('pillBottomBreathable'), env.breathable_atmosphere ? 'green' : 'amber');
      const extT = env.external_temperature || 0;
      $('pillBottomExtTemp').textContent = `EXT ${Math.round(extT)}°C`;
      setTone($('pillBottomExtTemp'), (extT < -60 || extT > 60) ? 'amber' : 'off');
      const rad = env.ambient_radiation_rate || 0;
      $('pillBottomRad').textContent = `RAD ${rad.toFixed(2)}`;
      setTone($('pillBottomRad'), rad > 0.5 ? 'red' : 'off');
    } else {
      $('pillBottomBreathable').textContent = 'O2 ---';
      setTone($('pillBottomBreathable'), 'off');
      $('pillBottomExtTemp').textContent = 'EXT ---';
      setTone($('pillBottomExtTemp'), 'off');
      $('pillBottomRad').textContent = 'RAD ---';
      setTone($('pillBottomRad'), 'off');
    }

    const dbg = game && game.debug ? game.debug : null;
    if (dbg) {
      const srv = dbg.server ? ` | SRV ${Math.round(dbg.server.fps || 0)}` : '';
      const ping = dbg.network ? ` | ${Math.round(dbg.network.ping_ms || 0)}ms` : '';
      const shard = dbg.shard_name ? ` | ${dbg.shard_name}` : '';
      $('tvBottomPerf').textContent = `FPS ${Math.round(dbg.fps || 0)}${srv}${ping}${shard}`;
    } else {
      const gm = (game && game.game_mode) || 'SC';
      $('tvBottomPerf').textContent = `${gm}  •  SEQ #${snapshot.receivedFrameCount || 0}`;
    }
  }

  // ===================== CONTROLS RENDERING =====================
  function bindActionButton(btn, spec) {
    let holdTimer = null;
    let heldFired = false;

    const clearHold = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      heldFired = false;
      if (spec.holdable) {
        holdTimer = setTimeout(() => {
          heldFired = true;
          triggerAction(spec.actionName, 1500);
        }, 450);
      }
    });

    btn.addEventListener('pointerup', () => {
      clearHold();
      if (!heldFired) {
        triggerAction(spec.actionName, null);
      }
    });

    btn.addEventListener('pointercancel', clearHold);
    btn.addEventListener('pointerleave', clearHold);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  function updateControlsView(forceRebuild) {
    const frame = latestSnapshot.frame;
    const situational = resolveSituational(frame, onFootCombatActive);

    $('tvControlsSituation').textContent = situational.situationBadge;
    setTone($('tvControlsSituation'), situational.controlsSituation === 'ON_FOOT_COMBAT' ? 'red' : 'cyan');

    const showCombatToggle = situational.isOnFootOrUnknown && controlsSubPage === 'MAIN';
    const combatBtn = $('btnOnFootCombatToggle');
    combatBtn.classList.toggle('hidden', !showCombatToggle);
    if (showCombatToggle) {
      combatBtn.textContent = onFootCombatActive ? 'COMBAT: ON' : 'COMBAT: OFF';
      setTone(combatBtn, onFootCombatActive ? 'red' : 'off');
    }

    const actionsKey = `${actionsState.loading}|${actionsState.error || ''}|${(actionsState.actions || []).length}|${controlsLayout.updatedAt || ''}`;
    const pinnedKey = `${situational.controlsSituation}|${situational.seatRole}|${actionsKey}`;
    if (forceRebuild || pinnedKey !== lastBuiltPinnedKey) {
      lastBuiltPinnedKey = pinnedKey;
      const pinned = resolvePinnedActions(actionsState.actions || [], situational.controlsSituation, controlsLayout, situational.seatRole);
      const container = $('pinnedActionsContainer');
      container.innerHTML = '';
      for (const spec of pinned) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pinned-btn' + (spec.highlighted ? ' highlighted' : '') + (spec.holdable ? ' holdable' : '');
        btn.textContent = spec.holdable ? `${spec.label} [H]` : spec.label;
        bindActionButton(btn, spec);
        container.appendChild(btn);
      }
    }

    const gridKey = `${controlsSubPage}|${situational.controlsSituation}|${situational.seatRole}|${actionsKey}`;
    if (forceRebuild || gridKey !== lastBuiltControlsKey) {
      lastBuiltControlsKey = gridKey;
      const container = $('controlsGridContainer');
      container.innerHTML = '';

      if (actionsState.loading) {
        container.innerHTML = '<div class="ctrl-empty-msg">Loading triggerable actions from Star Citizen...</div>';
        return;
      }
      if (actionsState.error) {
        const div = document.createElement('div');
        div.className = 'ctrl-empty-msg';
        div.textContent = `Actions unavailable: ${actionsState.error}\n\nEnable 'Game Telemetry Actions' in Star Citizen Options.`;
        container.appendChild(div);
        return;
      }

      const sections = buildSections(controlsSubPage, actionsState.actions || [], situational.controlsSituation, controlsLayout, situational.seatRole);
      if (sections.length === 0) {
        const div = document.createElement('div');
        div.className = 'ctrl-empty-msg';
        div.textContent = controlsSubPage === 'EMOTES'
          ? "No emotes reported by Star Citizen yet.\n\nTap DEMO to preview character emotes, or CONNECT with 'Game Telemetry Actions' enabled."
          : "No actions loaded yet.\n\nTap DEMO to try interactive situational controls, or CONNECT to Star Citizen with 'Game Telemetry Actions' enabled.";
        container.appendChild(div);
        return;
      }

      for (const section of sections) {
        const h = document.createElement('div');
        h.className = 'ctrl-section-title';
        h.textContent = section.title;
        container.appendChild(h);

        const grid = document.createElement('div');
        grid.className = 'ctrl-grid';
        for (const spec of section.buttons) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ctrl-action-btn' + (spec.holdable ? ' holdable' : '');
          btn.textContent = spec.holdable ? `${spec.label}\n[HOLD]` : spec.label;
          bindActionButton(btn, spec);
          grid.appendChild(btn);
        }
        container.appendChild(grid);
      }
    }
  }

  function buildDemoScenarioBar() {
    const bar = $('demoScenarioBar');
    bar.innerHTML = '<span class="demo-bar-label">DEMO:</span>';
    for (const [title, actionName] of DEMO_SCENARIOS) {
      const isFire = actionName === 'demo_gunfire_pulse';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `demo-btn pill ${isFire ? 'pill-red' : 'pill-amber'}`;
      btn.textContent = title;
      btn.addEventListener('click', () => {
        if (!isFire) onFootCombatActive = false;
        triggerAction(actionName, null);
      });
      bar.appendChild(btn);
    }
  }

  // ===================== MAIN RENDER LOOP =====================
  function renderLatestSnapshot() {
    const frame = latestSnapshot.frame;
    if (!frame) return;

    if (isSeatedInVehicle(frame)) {
      onFootCombatActive = false;
    } else if (hasOnFootGunfire(frame)) {
      onFootCombatActive = true;
    }

    const situational = resolveSituational(frame, onFootCombatActive);
    const blinkOn = (Math.floor(performance.now() / 350) % 2) === 0;
    const vehicle = frame.vehicle && frame.vehicle.state ? frame.vehicle.state : null;
    const actor = frame.actor || null;
    const weapons = frame.weapons || null;
    const turret = frame.turret || null;
    const game = frame.game || null;

    if (!situational.isOnFootOrUnknown && vehicle && vehicle.name) {
      $('vehicleHeader').textContent = vehicle.name.toUpperCase();
    } else if (actor && actor.state) {
      const handle = actor.state.player_name || 'CITIZEN';
      $('vehicleHeader').textContent = `${handle} • ${TelemetryFormatters.formatLocomotion(actor.state.locomotion)}`;
    } else if (game) {
      $('vehicleHeader').textContent = TelemetryFormatters.formatGameState(game.state);
    } else {
      $('vehicleHeader').textContent = 'SC TELEMETRY MFD';
    }

    const badge = $('headerModeBadge');
    badge.textContent = situational.situationBadge;
    if (['VEHICLE_MINING', 'VEHICLE_SALVAGE', 'VEHICLE_SCANNING', 'GUNNER_DEFENSE'].includes(situational.topRight)) {
      setTone(badge, 'amber');
    } else if (situational.topRight === 'ON_FOOT_EXPANDED') {
      setTone(badge, onFootCombatActive ? 'red' : 'green');
    } else {
      setTone(badge, 'cyan');
    }

    const gunfireActive = Boolean(frame.force_feedback && (frame.force_feedback.gunfire || 0) > 0.05);

    if (functionMode === 'MFD') {
      renderFixedPlayerStrip(actor, game);
      renderTopLeftQuarter(situational, vehicle, weapons, turret, actor, gunfireActive);
      renderTopRightQuarter(situational, vehicle, weapons, turret, actor, blinkOn);
      renderBottomPanel(latestSnapshot, vehicle, actor, game);
    } else {
      updateControlsView(false);
    }
  }

  function scheduleRenderLoop() {
    renderLatestSnapshot();
    const fps = Math.min(30, Math.max(5, Number(bridgeConfig.uiFpsCap) || 15));
    setTimeout(scheduleRenderLoop, Math.max(33, Math.round(1000 / fps)));
  }

  // ===================== CONNECT / SETTINGS MODAL =====================
  function openConnectModal() {
    const inDemo = bridgeStatus.type === 'DEMO';
    $('modalVersion').textContent = bridgeVersion.display || 'v---';
    $('inputScHost').value = bridgeConfig.scHost || '127.0.0.1';
    $('inputScPort').value = String(bridgeConfig.scPort || 2942);
    $('inputPassphrase').value = '';
    $('inputPassphrase').placeholder = bridgeConfig.hasPassphrase
      ? 'Saved on PC bridge (leave blank to keep, or enter new)'
      : 'Paste passphrase from SC Options > Comms';
    $('inputFpsCap').value = String(bridgeConfig.uiFpsCap || 15);
    $('inputCycleSec').value = String(bridgeConfig.demoCycleSeconds || 8);
    $('btnModalNeutral').textContent = inDemo ? 'SAVE SETTINGS' : 'DISCONNECT';
    $('modalError').classList.add('hidden');
    $('connectModal').classList.remove('hidden');
  }

  function closeConnectModal() {
    $('connectModal').classList.add('hidden');
  }

  function readModalForm() {
    const host = $('inputScHost').value.trim();
    const port = Number($('inputScPort').value);
    const passphrase = $('inputPassphrase').value.trim();
    const uiFpsCap = Number($('inputFpsCap').value);
    const demoCycleSeconds = Number($('inputCycleSec').value);
    const errEl = $('modalError');

    if (!host) {
      errEl.textContent = 'Enter Star Citizen PC host (127.0.0.1 when bridge runs on the gaming PC).';
      errEl.classList.remove('hidden');
      return null;
    }
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      errEl.textContent = 'Port must be between 1024 and 65535 (default 2942).';
      errEl.classList.remove('hidden');
      return null;
    }
    if (!Number.isInteger(demoCycleSeconds) || demoCycleSeconds < 2 || demoCycleSeconds > 120) {
      errEl.textContent = 'Cycle Modes interval must be between 2 and 120 seconds.';
      errEl.classList.remove('hidden');
      return null;
    }
    if (!Number.isInteger(uiFpsCap) || uiFpsCap < 5 || uiFpsCap > 30) {
      errEl.textContent = 'UI FPS cap must be between 5 and 30.';
      errEl.classList.remove('hidden');
      return null;
    }
    errEl.classList.add('hidden');
    return { host, port, passphrase, uiFpsCap, demoCycleSeconds };
  }

  // ===================== FULLSCREEN & WAKE LOCK =====================
  function setupFullscreenAndWakeLock() {
    const isStandalone = window.matchMedia('(display-mode: fullscreen)').matches ||
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
    const canFullscreen = Boolean(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
    if (isStandalone || !canFullscreen) {
      $('btnFullscreen').classList.add('hidden');
    } else {
      $('btnFullscreen').addEventListener('click', () => {
        if (!document.fullscreenElement && !document.webkitFullscreenElement) {
          const el = document.documentElement;
          (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
        } else {
          (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        }
      });
    }

    async function requestWakeLock() {
      try {
        if ('wakeLock' in navigator && !wakeLock) {
          wakeLock = await navigator.wakeLock.request('screen');
          wakeLock.addEventListener('release', () => { wakeLock = null; });
        }
      } catch (_) {}
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') requestWakeLock();
    });
    document.addEventListener('pointerdown', requestWakeLock, { once: true });
  }

  // ===================== EVENT WIRING =====================
  $('btnFuncMfd').addEventListener('click', () => applyFunctionMode('MFD'));
  $('btnFuncControls').addEventListener('click', () => applyFunctionMode('CONTROLS'));

  $('btnCycleModes').addEventListener('click', () => {
    if (bridgeStatus.type !== 'DEMO') return;
    cycleModesEnabled = !cycleModesEnabled;
    setTone($('btnCycleModes'), cycleModesEnabled ? 'green' : 'off');
    if (cycleModesEnabled) scheduleNextCycleTick();
    else stopCycleModes();
  });

  $('btnDemo').addEventListener('click', () => {
    if (bridgeStatus.type === 'DEMO') {
      stopCycleModes();
      wsSend({ type: 'disconnect' });
    } else {
      cycleModeIndex = 0;
      wsSend({ type: 'startDemo' });
    }
  });

  $('btnConnect').addEventListener('click', openConnectModal);
  $('btnModalCancel').addEventListener('click', closeConnectModal);
  $('connectModal').addEventListener('click', (e) => {
    if (e.target === $('connectModal')) closeConnectModal();
  });

  $('btnPresetLocal').addEventListener('click', () => {
    $('inputScHost').value = '127.0.0.1';
    $('inputScPort').value = '2942';
  });
  $('btnPresetLan').addEventListener('click', () => {
    if ($('inputScHost').value === '127.0.0.1' || !$('inputScHost').value.trim()) {
      $('inputScHost').value = '192.168.1.';
    }
    $('inputScPort').value = '2942';
    $('inputScHost').focus();
  });

  $('btnModalConnect').addEventListener('click', () => {
    const form = readModalForm();
    if (!form) return;
    stopCycleModes();
    wsSend({ type: 'connect', ...form });
    closeConnectModal();
  });

  $('btnModalNeutral').addEventListener('click', () => {
    if (bridgeStatus.type === 'DEMO') {
      const form = readModalForm();
      if (!form) return;
      wsSend({ type: 'saveSettings', ...form });
      closeConnectModal();
    } else {
      stopCycleModes();
      wsSend({ type: 'disconnect' });
      closeConnectModal();
    }
  });

  $('btnCtrlMain').addEventListener('click', () => selectControlsSubPage('MAIN'));
  $('btnCtrlEmotes').addEventListener('click', () => selectControlsSubPage('EMOTES'));
  $('btnCtrlAll').addEventListener('click', () => selectControlsSubPage('ALL'));
  $('btnRefreshActions').addEventListener('click', () => wsSend({ type: 'refreshActions' }));
  $('btnOnFootCombatToggle').addEventListener('click', () => {
    onFootCombatActive = !onFootCombatActive;
    updateControlsView(true);
  });

  window.addEventListener('resize', () => {
    compassMfd.draw();
    Object.values(shieldViews).forEach((v) => v.draw());
  });

  // Boot
  buildDemoScenarioBar();
  setupFullscreenAndWakeLock();
  applyFunctionMode(functionMode);
  selectControlsSubPage(controlsSubPage);
  connectWebSocket();
  scheduleRenderLoop();
})();
