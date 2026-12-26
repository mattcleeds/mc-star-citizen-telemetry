(function (global) {
  'use strict';

  // ===================== FORMATTERS =====================
  const TelemetryFormatters = {
    formatDistance(meters) {
      const m = Number(meters) || 0;
      const absM = Math.abs(m);
      if (absM >= 1e9) return `${(m / 1e9).toFixed(2)} Gm`;
      if (absM >= 1e6) return `${(m / 1e6).toFixed(1)} Mm`;
      if (absM >= 1e4) return `${(m / 1e3).toFixed(1)} km`;
      if (absM >= 1e3) return `${(m / 1e3).toFixed(2)} km`;
      return `${Math.round(m)} m`;
    },

    formatEta(seconds) {
      const total = Math.max(0, Math.round(Number(seconds) || 0));
      const mins = Math.floor(total / 60);
      const secs = total % 60;
      return mins > 0 ? `${mins}m ${String(secs).padStart(2, '0')}s` : `${secs}s`;
    },

    formatCountdown(endsAtUnixMs, nowUnixMs) {
      const remainingSec = Math.floor((endsAtUnixMs - nowUnixMs) / 1000);
      if (remainingSec <= 0) return 'EXPIRED';
      const hours = Math.floor(remainingSec / 3600);
      const mins = Math.floor((remainingSec % 3600) / 60);
      const secs = remainingSec % 60;
      if (hours > 0) return `${hours}h ${String(mins).padStart(2, '0')}m`;
      if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
      return `${secs}s`;
    },

    formatUec(uec) {
      return `${Math.round(Number(uec) || 0).toLocaleString('en-US')} aUEC`;
    },

    formatCompactUec(uec) {
      const n = Number(uec) || 0;
      const absU = Math.abs(n);
      if (absU >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
      if (absU >= 1e7) return `${(n / 1e6).toFixed(2)}M`;
      return Math.round(n).toLocaleString('en-US');
    },

    formatPercent(ratio) {
      const r = Math.min(1, Math.max(0, Number(ratio) || 0));
      return `${Math.round(r * 100)}%`;
    },

    formatMasterMode(mode, spooled) {
      let base = '---';
      if (mode === 'VEHICLE_MASTER_MODE_NAVIGATION') base = 'NAV';
      else if (mode === 'VEHICLE_MASTER_MODE_SCM') base = 'SCM';
      else if (mode === 'VEHICLE_MASTER_MODE_STEALTH') base = 'STLTH';
      return !spooled && base !== '---' ? `${base} [SPOOL]` : base;
    },

    formatVehicleType(type) {
      switch (type) {
        case 'VEHICLE_TYPE_SPACESHIP': return 'SHIP';
        case 'VEHICLE_TYPE_GROUND': return 'GROUND';
        case 'VEHICLE_TYPE_GRAVLEV': return 'GRAVLEV';
        case 'VEHICLE_TYPE_BOAT': return 'BOAT';
        default: return 'VEHICLE';
      }
    },

    formatDeployment(state) {
      switch (state) {
        case 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED': return 'DOWN';
        case 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING': return 'DEPLOY';
        case 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING': return 'RETRACT';
        case 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED': return 'UP';
        default: return 'N/A';
      }
    },

    formatQuantumState(state) {
      switch (state) {
        case 'QUANTUM_TRAVEL_STATE_OFF': return 'OFF';
        case 'QUANTUM_TRAVEL_STATE_IDLE': return 'READY';
        case 'QUANTUM_TRAVEL_STATE_ALIGNING': return 'ALIGNING';
        case 'QUANTUM_TRAVEL_STATE_TRAVELING': return 'QUANTUM TRAVEL';
        case 'QUANTUM_TRAVEL_STATE_COOLDOWN': return 'COOLDOWN';
        default: return '---';
      }
    },

    formatLocomotion(state) {
      switch (state) {
        case 'ACTOR_LOCOMOTION_STATE_ON_FOOT': return 'ON FOOT';
        case 'ACTOR_LOCOMOTION_STATE_EVA': return 'EVA';
        case 'ACTOR_LOCOMOTION_STATE_SEATED': return 'SEATED';
        default: return 'UNKNOWN';
      }
    },

    formatCrewRole(role) {
      switch (role) {
        case 'ACTOR_CREW_ROLE_PILOT': return 'PILOT';
        case 'ACTOR_CREW_ROLE_GUNNER': return 'GUNNER';
        case 'ACTOR_CREW_ROLE_CREW': return 'CREW';
        default: return '';
      }
    },

    formatOperatorMode(mode) {
      switch (mode) {
        case 'ACTOR_OPERATOR_MODE_INACTIVE': return 'INACTIVE';
        case 'ACTOR_OPERATOR_MODE_FLIGHT': return 'FLIGHT';
        case 'ACTOR_OPERATOR_MODE_COMBAT': return 'GUNNERY';
        case 'ACTOR_OPERATOR_MODE_TURRET': return 'TURRET';
        case 'ACTOR_OPERATOR_MODE_MISSILE': return 'MISSILE';
        case 'ACTOR_OPERATOR_MODE_SCANNING': return 'SCAN';
        case 'ACTOR_OPERATOR_MODE_MINING': return 'MINING';
        case 'ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION': return 'QT NAV';
        case 'ACTOR_OPERATOR_MODE_REFUEL': return 'REFUEL';
        case 'ACTOR_OPERATOR_MODE_SALVAGE': return 'SALVAGE';
        default: return '---';
      }
    },

    formatGameState(state) {
      switch (state) {
        case 'GAME_STATE_FRONT_END': return 'MENU';
        case 'GAME_STATE_LOADING': return 'LOADING';
        case 'GAME_STATE_IN_GAME': return 'IN GAME';
        default: return '---';
      }
    },

    formatEvent(type, detail) {
      let base = 'EVENT';
      switch (type) {
        case 'GAME_EVENT_TYPE_ACTOR_SPAWN': base = 'SPAWN'; break;
        case 'GAME_EVENT_TYPE_ACTOR_DEAD': base = 'DEAD'; break;
        case 'GAME_EVENT_TYPE_ACTOR_ENTER_SEAT': base = 'SEATED'; break;
        case 'GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT': base = 'LEFT SEAT'; break;
        case 'GAME_EVENT_TYPE_ACTOR_RESPAWN': base = 'RESPAWN'; break;
        case 'GAME_EVENT_TYPE_ACTOR_DOWNED': base = 'DOWNED'; break;
      }
      return detail && String(detail).trim() ? `${base} (${detail})` : base;
    },

    formatActionLabel(actionName) {
      const lower = String(actionName || '').toLowerCase();
      if (lower === 'v_toggle_night_vision' || lower.includes('night_vision') || lower.includes('light_amplification')) {
        return 'LAMP';
      }
      if (lower === 'v_doors_toggle_all') return 'DOORS';
      if (lower === 'v_doors_toggle_lock_all') return 'DOOR LOCKS';

      let cleaned = String(actionName || '')
        .replace(/^v_/, '')
        .replace(/^pc_/, '')
        .replace(/^emote_/, '')
        .replace(/^demo_/, '')
        .replace(/^ifcs_/, '')
        .replace(/toggle_/g, '')
        .replace(/weapon_countermeasure_/g, '')
        .replace(/_/g, ' ')
        .trim();

      const upper = (cleaned || String(actionName || '')).toUpperCase();
      if (upper === 'NIGHT VISION') return 'LAMP';
      if (upper === 'DOORS ALL') return 'DOORS';
      if (upper === 'DOORS LOCK ALL') return 'DOOR LOCKS';
      return upper;
    },

    formatTriggerStatus(status) {
      switch (status) {
        case 'TRIGGER_GAME_ACTION_STATUS_OK': return 'OK';
        case 'TRIGGER_GAME_ACTION_STATUS_RATE_LIMITED': return 'RATE LIMITED';
        case 'TRIGGER_GAME_ACTION_STATUS_FILTERED': return 'BLOCKED BY GAME';
        case 'TRIGGER_GAME_ACTION_STATUS_MAP_INACTIVE': return 'INACTIVE IN CURRENT MODE';
        case 'TRIGGER_GAME_ACTION_STATUS_HOLD_NOT_ALLOWED': return 'HOLD NOT SUPPORTED';
        case 'TRIGGER_GAME_ACTION_STATUS_UNKNOWN_ACTION': return 'UNKNOWN ACTION';
        default: return 'FAILED';
      }
    }
  };

  // ===================== SITUATIONAL CONTEXT =====================
  const GUNFIRE_COMBAT_THRESHOLD = 0.05;

  function isSeatedInVehicle(frame) {
    if (!frame) return false;
    const actorState = frame.actor && frame.actor.state ? frame.actor.state : null;
    const hasVehicle = Boolean(frame.vehicle && frame.vehicle.state);
    switch (actorState && actorState.locomotion) {
      case 'ACTOR_LOCOMOTION_STATE_SEATED': return true;
      case 'ACTOR_LOCOMOTION_STATE_ON_FOOT':
      case 'ACTOR_LOCOMOTION_STATE_EVA': return false;
      default: return hasVehicle;
    }
  }

  function hasOnFootGunfire(frame) {
    if (!frame || isSeatedInVehicle(frame)) return false;
    return Boolean(frame.force_feedback && (frame.force_feedback.gunfire || 0) > GUNFIRE_COMBAT_THRESHOLD);
  }

  function resolveSeatRole(frame) {
    if (!isSeatedInVehicle(frame)) return 'NONE';
    const actorState = frame && frame.actor && frame.actor.state ? frame.actor.state : null;
    switch (actorState && actorState.crew_role) {
      case 'ACTOR_CREW_ROLE_PILOT': return 'PILOT';
      case 'ACTOR_CREW_ROLE_GUNNER': return 'GUNNER';
      case 'ACTOR_CREW_ROLE_CREW': return 'COPILOT';
      default: {
        const seat = String((actorState && actorState.seat_name) || '').toLowerCase();
        if (seat.includes('gunner') || seat.includes('turret')) return 'GUNNER';
        if (seat.includes('copilot') || seat.includes('co-pilot') || seat.includes('co_pilot') ||
            seat.includes('crew') || seat.includes('engineer')) return 'COPILOT';
        if (frame && frame.turret) return 'GUNNER';
        return 'PILOT';
      }
    }
  }

  function resolveSituational(frame, onFootCombatActive) {
    const actorState = frame && frame.actor && frame.actor.state ? frame.actor.state : null;
    const vehicleState = frame && frame.vehicle && frame.vehicle.state ? frame.vehicle.state : null;
    const seated = isSeatedInVehicle(frame);

    if (!seated) {
      let locoLabel = 'ON FOOT / UNKNOWN';
      if (actorState && actorState.locomotion === 'ACTOR_LOCOMOTION_STATE_EVA') locoLabel = 'EVA';
      else if (actorState && actorState.locomotion === 'ACTOR_LOCOMOTION_STATE_ON_FOOT') locoLabel = 'ON FOOT';
      return {
        topLeft: 'VITALS',
        topRight: 'ON_FOOT_EXPANDED',
        controlsSituation: onFootCombatActive ? 'ON_FOOT_COMBAT' : 'ON_FOOT_EXPLORE',
        isOnFootOrUnknown: true,
        vehicleType: 'VEHICLE_TYPE_UNSPECIFIED',
        seatRole: 'NONE',
        situationBadge: onFootCombatActive ? `${locoLabel} • TEAM COMBAT` : locoLabel
      };
    }

    const vType = (vehicleState && vehicleState.type) || 'VEHICLE_TYPE_UNSPECIFIED';
    const seatRole = resolveSeatRole(frame);
    const opMode = (actorState && actorState.operator_mode) || 'ACTOR_OPERATOR_MODE_UNSPECIFIED';
    const masterMode = (vehicleState && vehicleState.master_mode && vehicleState.master_mode.mode) || 'VEHICLE_MASTER_MODE_UNSPECIFIED';

    let pilotTopRight;
    switch (opMode) {
      case 'ACTOR_OPERATOR_MODE_MINING': pilotTopRight = 'VEHICLE_MINING'; break;
      case 'ACTOR_OPERATOR_MODE_SALVAGE': pilotTopRight = 'VEHICLE_SALVAGE'; break;
      case 'ACTOR_OPERATOR_MODE_SCANNING': pilotTopRight = 'VEHICLE_SCANNING'; break;
      case 'ACTOR_OPERATOR_MODE_MISSILE': pilotTopRight = 'VEHICLE_MISSILE'; break;
      case 'ACTOR_OPERATOR_MODE_REFUEL': pilotTopRight = 'VEHICLE_REFUEL'; break;
      case 'ACTOR_OPERATOR_MODE_TURRET': pilotTopRight = 'VEHICLE_TURRET'; break;
      case 'ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION': pilotTopRight = 'VEHICLE_NAV_QUANTUM'; break;
      case 'ACTOR_OPERATOR_MODE_COMBAT':
        pilotTopRight = masterMode === 'VEHICLE_MASTER_MODE_NAVIGATION' ? 'VEHICLE_NAV_QUANTUM' : 'VEHICLE_SCM_COMBAT';
        break;
      default:
        pilotTopRight = masterMode === 'VEHICLE_MASTER_MODE_NAVIGATION' ? 'VEHICLE_NAV_QUANTUM' : 'VEHICLE_SCM_COMBAT';
        break;
    }

    let controlsSituation;
    if (seatRole === 'GUNNER') {
      switch (opMode) {
        case 'ACTOR_OPERATOR_MODE_MISSILE': controlsSituation = 'VEHICLE_MISSILE'; break;
        case 'ACTOR_OPERATOR_MODE_SCANNING': controlsSituation = 'VEHICLE_SCANNING'; break;
        case 'ACTOR_OPERATOR_MODE_MINING': controlsSituation = 'VEHICLE_MINING'; break;
        case 'ACTOR_OPERATOR_MODE_SALVAGE': controlsSituation = 'VEHICLE_SALVAGE'; break;
        default: controlsSituation = 'VEHICLE_TURRET'; break;
      }
    } else {
      switch (pilotTopRight) {
        case 'VEHICLE_MINING': controlsSituation = 'VEHICLE_MINING'; break;
        case 'VEHICLE_SALVAGE': controlsSituation = 'VEHICLE_SALVAGE'; break;
        case 'VEHICLE_SCANNING': controlsSituation = 'VEHICLE_SCANNING'; break;
        case 'VEHICLE_MISSILE': controlsSituation = 'VEHICLE_MISSILE'; break;
        case 'VEHICLE_REFUEL': controlsSituation = 'VEHICLE_REFUEL'; break;
        case 'VEHICLE_TURRET': controlsSituation = 'VEHICLE_TURRET'; break;
        case 'VEHICLE_NAV_QUANTUM': controlsSituation = 'VEHICLE_NAV'; break;
        default:
          if (vType === 'VEHICLE_TYPE_GROUND') controlsSituation = 'VEHICLE_GROUND';
          else if (vType === 'VEHICLE_TYPE_GRAVLEV') controlsSituation = 'VEHICLE_GRAVLEV';
          else controlsSituation = 'VEHICLE_SCM_COMBAT';
          break;
      }
    }

    const vehiclePrefix = TelemetryFormatters.formatVehicleType(vType);

    if (seatRole === 'COPILOT') {
      return {
        topLeft: 'COPILOT_MFD',
        topRight: 'COPILOT_TACTICAL',
        controlsSituation,
        isOnFootOrUnknown: false,
        vehicleType: vType,
        seatRole: 'COPILOT',
        situationBadge: `${vehiclePrefix} • COPILOT`
      };
    }

    if (seatRole === 'GUNNER') {
      return {
        topLeft: 'GUNNER_MFD',
        topRight: 'GUNNER_DEFENSE',
        controlsSituation,
        isOnFootOrUnknown: false,
        vehicleType: vType,
        seatRole: 'GUNNER',
        situationBadge: `${vehiclePrefix} • GUNNER`
      };
    }

    let opLabel = 'OPS';
    switch (pilotTopRight) {
      case 'VEHICLE_MINING': opLabel = 'MINING'; break;
      case 'VEHICLE_SALVAGE': opLabel = 'SALVAGE'; break;
      case 'VEHICLE_SCANNING': opLabel = 'SCANNING'; break;
      case 'VEHICLE_MISSILE': opLabel = 'MISSILE'; break;
      case 'VEHICLE_REFUEL': opLabel = 'REFUEL'; break;
      case 'VEHICLE_TURRET': opLabel = 'TURRET'; break;
      case 'VEHICLE_NAV_QUANTUM': opLabel = 'NAV / QT'; break;
      case 'VEHICLE_SCM_COMBAT':
        if (masterMode === 'VEHICLE_MASTER_MODE_STEALTH') opLabel = 'STEALTH';
        else if (masterMode === 'VEHICLE_MASTER_MODE_SCM') opLabel = 'SCM COMBAT';
        break;
    }

    return {
      topLeft: 'VEHICLE_MFD',
      topRight: pilotTopRight,
      controlsSituation,
      isOnFootOrUnknown: false,
      vehicleType: vType,
      seatRole: 'PILOT',
      situationBadge: `${vehiclePrefix} • ${opLabel}`
    };
  }

  // ===================== CONTROLS CATALOG =====================
  const ACTION_WIPE_VISOR = 'visor_wipe';
  const TACTICAL_EMOTE_KEYWORDS = [
    'point', 'attention', 'salute', 'wait', 'stop', 'forward', 'advance',
    'agree', 'disagree', 'threaten', 'gloat', 'signal', 'halt', 'go', 'hold'
  ];
  const SOCIAL_EMOTE_KEYWORDS = [
    'wave', 'greet', 'hello', 'bow', 'cheer', 'clap', 'thank', 'welcome', 'come'
  ];

  const lc = (s) => String(s || '').toLowerCase();
  const isEmoteAction = (a) => lc(a.action_name).startsWith('emote_') || lc(a.category).includes('emote');
  const isTacticalEmote = (a) => isEmoteAction(a) && TACTICAL_EMOTE_KEYWORDS.some((k) => lc(a.action_name).includes(k));
  const isSocialEmote = (a) => isEmoteAction(a) && SOCIAL_EMOTE_KEYWORDS.some((k) => lc(a.action_name).includes(k));

  function isOnFootCombatAction(a) {
    if (isEmoteAction(a)) return false;
    const n = lc(a.action_name);
    const c = lc(a.category);
    if (n.startsWith('v_')) return false;
    return c.includes('combat') || c.includes('weapon') || c.includes('fps') ||
      n.includes('weapon') || n.includes('reload') || n.includes('firemode') ||
      n.includes('grenade') || n.includes('underbarrel') || n.includes('holster') ||
      n.includes('medpen') || n.includes('prone') || n.includes('crouch') || n.includes('melee');
  }

  function isOnFootUtilityAction(a) {
    if (isEmoteAction(a) || isOnFootCombatAction(a)) return false;
    const n = lc(a.action_name);
    const c = lc(a.category);
    if (n.startsWith('v_')) return false;
    return c.includes('player') || c.includes('suit') || c.includes('eva') ||
      n.startsWith('pc_') || n === ACTION_WIPE_VISOR || n.includes('visor') ||
      n.includes('helmet') || n.includes('mobiglas') || n.includes('flashlight') ||
      n.includes('camera') || n.includes('interact');
  }

  const isMissileAction = (a) => lc(a.category).includes('missile') || lc(a.action_name).includes('missile') || lc(a.action_name).includes('salvo');
  const isMiningAction = (a) => lc(a.category).includes('mining') || lc(a.action_name).includes('mining') || lc(a.action_name).includes('mine_');
  const isSalvageAction = (a) => lc(a.category).includes('salvage') || lc(a.action_name).includes('salvage');
  const isRefuelAction = (a) => lc(a.category).includes('refuel') || lc(a.action_name).includes('refuel');
  const isMasterModeAction = (a) => lc(a.category).includes('master') || lc(a.action_name).includes('master_mode');
  const isPowerAction = (a) => lc(a.category).includes('power') || lc(a.action_name).includes('power');
  const isScanningAction = (a) => lc(a.category).includes('scan') || lc(a.category).includes('radar') || lc(a.action_name).includes('ping') || lc(a.action_name).includes('scan');

  function isVehicleCombatAction(a) {
    if (isEmoteAction(a) || isOnFootCombatAction(a) || isSalvageAction(a) || isMiningAction(a) || isMissileAction(a)) return false;
    const n = lc(a.action_name);
    const c = lc(a.category);
    if (!n.startsWith('v_')) return false;
    return c.includes('combat') || c.includes('weapon') || c.includes('turret') ||
      n.includes('countermeasure') || n.includes('decoy') || n.includes('noise') ||
      n.includes('weapon') || n.includes('gimbal') || n.includes('stagger') || n.includes('target');
  }

  function isNavQuantumAction(a) {
    const n = lc(a.action_name);
    const c = lc(a.category);
    return c.includes('nav') || c.includes('quantum') ||
      n.includes('quantum') || n.includes('qt_') || n.includes('atc') ||
      n.includes('landing') || n.includes('cruise');
  }

  function isSensorPowerAction(a) {
    const n = lc(a.action_name);
    if (!n.startsWith('v_')) return false;
    return n.includes('sensor') || n.includes('radar') || n.includes('night_vision') || n.includes('light');
  }

  function isFlightAction(a) {
    const n = lc(a.action_name);
    const c = lc(a.category);
    return c.includes('flight') || n.includes('ifcs') || n.includes('landing') || n.includes('vtol') || n.includes('atc');
  }

  function isGroundFlightAction(a) {
    const n = lc(a.action_name);
    return n.includes('cruise') || n.includes('speed_limiter') || n.includes('brake') || n.includes('horn');
  }

  function isShipSystemAction(a) {
    const n = lc(a.action_name);
    const c = lc(a.category);
    if (!n.startsWith('v_')) return false;
    return c.includes('ship system') || c.includes('vehicle') ||
      n.includes('lights') || n.includes('door') || n.includes('night_vision') || n.includes('flightready');
  }

  function isExcludedInSituation(action, situation) {
    const n = lc(action.action_name);
    const isOnFoot = situation === 'ON_FOOT_EXPLORE' || situation === 'ON_FOOT_COMBAT';
    if (isOnFoot) return n.startsWith('v_');

    if (isOnFootCombatAction(action) || n.includes('flashlight') || n.includes('headlamp')) return true;
    if (n.startsWith('pc_') && !n.includes('mobiglas') && !n.includes('camera')) return true;

    const isQuantum = n.includes('quantum') || n.includes('qt_');
    const isWeaponStaggerOrGimbal = n.includes('stagger') || (n.includes('gimbal') && !isSalvageAction(action));
    const isPowerWeapons = n.includes('power') && n.includes('weapon');

    switch (situation) {
      case 'VEHICLE_SCM_COMBAT':
      case 'VEHICLE_TURRET':
        return n.includes('master_mode_set_scm') || isQuantum || isMissileAction(action) || isMiningAction(action) || isSalvageAction(action);
      case 'VEHICLE_NAV':
        return n.includes('master_mode_set_nav') || isPowerWeapons || isWeaponStaggerOrGimbal || isMissileAction(action) || isMiningAction(action) || isSalvageAction(action);
      case 'VEHICLE_MISSILE':
        return n.includes('master_mode_set_scm') || isWeaponStaggerOrGimbal || isQuantum || isMiningAction(action) || isSalvageAction(action);
      case 'VEHICLE_SCANNING':
        return isQuantum || isWeaponStaggerOrGimbal || isMissileAction(action) || isMiningAction(action) || isSalvageAction(action);
      case 'VEHICLE_MINING':
        return isQuantum || isWeaponStaggerOrGimbal || isMissileAction(action) || isSalvageAction(action);
      case 'VEHICLE_SALVAGE':
        return isQuantum || isWeaponStaggerOrGimbal || isMissileAction(action) || isMiningAction(action);
      case 'VEHICLE_REFUEL':
        return isWeaponStaggerOrGimbal || isMissileAction(action) || isMiningAction(action) || isSalvageAction(action);
      case 'VEHICLE_GROUND':
        return isQuantum || n.includes('vtol') || n.includes('decoupling') || n.includes('gforce') || n.includes('gmeter') || isMasterModeAction(action) || isMiningAction(action) || isSalvageAction(action);
      case 'VEHICLE_GRAVLEV':
        return isQuantum || isMasterModeAction(action) || isMiningAction(action) || isSalvageAction(action);
      default:
        return false;
    }
  }

  function toSpec(a, labelOverrides) {
    const custom = labelOverrides && typeof labelOverrides[a.action_name] === 'string' && labelOverrides[a.action_name].trim()
      ? labelOverrides[a.action_name].trim()
      : null;
    return {
      actionName: a.action_name,
      label: custom || TelemetryFormatters.formatActionLabel(a.action_name),
      holdable: Boolean(a.holdable),
      highlighted: false
    };
  }

  function resolveEffectiveControlsKey(situation, seatRole, customLayout) {
    const situationsMap = customLayout && customLayout.situations ? customLayout.situations : null;
    if (situationsMap) {
      if (seatRole === 'COPILOT') {
        const cp = situationsMap.VEHICLE_COPILOT;
        if (cp && cp.enabled) return 'VEHICLE_COPILOT';
      } else if (seatRole === 'GUNNER') {
        const gn = situationsMap.VEHICLE_GUNNER;
        if (gn && gn.enabled) return 'VEHICLE_GUNNER';
      }
    }
    return situation;
  }

  function getActiveCustomSituation(situation, seatRole, customLayout) {
    if (!customLayout || !customLayout.situations) return null;
    const key = resolveEffectiveControlsKey(situation, seatRole, customLayout);
    const entry = customLayout.situations[key];
    if (entry && entry.enabled) return entry;
    return null;
  }

  function resolvePinnedActions(actions, situation, customLayout, seatRole) {
    const labelOverrides = customLayout && customLayout.labels ? customLayout.labels : null;
    const customSit = getActiveCustomSituation(situation, seatRole, customLayout);
    if (customSit && Array.isArray(customSit.pinned)) {
      const byName = new Map((actions || []).map((a) => [a.action_name, a]));
      const result = [];
      const used = new Set();
      for (const actionName of customSit.pinned) {
        if (!actionName || used.has(actionName)) continue;
        used.add(actionName);
        const matched = byName.get(actionName);
        const customLabel = labelOverrides && typeof labelOverrides[actionName] === 'string' && labelOverrides[actionName].trim()
          ? labelOverrides[actionName].trim()
          : null;
        const isWipe = lc(actionName) === ACTION_WIPE_VISOR || (lc(actionName).includes('visor') && lc(actionName).includes('wipe'));
        result.push({
          actionName,
          label: customLabel || (isWipe ? 'WIPE VISOR' : TelemetryFormatters.formatActionLabel(actionName)),
          holdable: matched ? Boolean(matched.holdable) : false,
          highlighted: isWipe
        });
      }
      return result;
    }

    const result = [];
    const used = new Set();

    function addMatch(fallbackName, fallbackLabel, matcher, opts = {}) {
      const matched = actions.find((a) => !used.has(a.action_name) && matcher(a));
      if (matched) {
        used.add(matched.action_name);
        const customLabel = labelOverrides && typeof labelOverrides[matched.action_name] === 'string' && labelOverrides[matched.action_name].trim()
          ? labelOverrides[matched.action_name].trim()
          : null;
        result.push({
          actionName: matched.action_name,
          label: customLabel || fallbackLabel,
          holdable: Boolean(matched.holdable),
          highlighted: Boolean(opts.highlighted)
        });
      } else if (fallbackName && !used.has(fallbackName)) {
        used.add(fallbackName);
        const customLabel = labelOverrides && typeof labelOverrides[fallbackName] === 'string' && labelOverrides[fallbackName].trim()
          ? labelOverrides[fallbackName].trim()
          : null;
        result.push({
          actionName: fallbackName,
          label: customLabel || fallbackLabel,
          holdable: Boolean(opts.holdable),
          highlighted: Boolean(opts.highlighted)
        });
      }
    }

    // 1. Wipe Visor always pinned first
    addMatch(ACTION_WIPE_VISOR, 'WIPE VISOR', (a) => {
      const n = lc(a.action_name);
      return n === ACTION_WIPE_VISOR || (n.includes('visor') && n.includes('wipe'));
    }, { highlighted: true });

    const isOnFoot = situation === 'ON_FOOT_EXPLORE' || situation === 'ON_FOOT_COMBAT';
    if (isOnFoot) {
      addMatch(null, 'FLASHLIGHT', (a) => { const n = lc(a.action_name); return n.includes('flashlight') || n.includes('headlamp') || n === 'pc_lights'; });
      addMatch(null, 'HELMET', (a) => lc(a.action_name).includes('helmet'));
      addMatch(null, 'MEDPEN', (a) => { const n = lc(a.action_name); return n.includes('medpen') || n.includes('heal'); });
      addMatch(null, 'MOBIGLAS', (a) => lc(a.action_name).includes('mobiglas'));
      addMatch(null, 'CAMERA', (a) => lc(a.action_name).includes('camera'));
    } else {
      const isGroundOrGrav = situation === 'VEHICLE_GROUND' || situation === 'VEHICLE_GRAVLEV';
      addMatch(null, 'LIGHTS', (a) => { const n = lc(a.action_name); return n === 'v_lights' || (n.startsWith('v_') && n.includes('light') && !n.includes('night_vision')); });
      addMatch(null, 'PING', (a) => { const n = lc(a.action_name); return n.includes('invoke_ping') || n.includes('ping'); });
      if (!isGroundOrGrav) {
        addMatch(null, 'GEAR', (a) => { const n = lc(a.action_name); return n.includes('landing_system') || n.includes('landing_gear'); });
      }
      addMatch(null, 'DOORS', (a) => { const n = lc(a.action_name); return n === 'v_doors_toggle_all' || (n.includes('door') && !n.includes('lock')); });
      addMatch(null, 'DOOR LOCKS', (a) => { const n = lc(a.action_name); return n === 'v_doors_toggle_lock_all' || (n.includes('door') && n.includes('lock')); });
      addMatch(null, 'MOBIGLAS', (a) => lc(a.action_name).includes('mobiglas'));
      addMatch(null, 'CAMERA', (a) => lc(a.action_name).includes('camera'));
    }

    return result;
  }

  function buildEmoteSections(actions, labelOverrides) {
    const emotes = actions.filter(isEmoteAction);
    if (emotes.length === 0) return [];
    const tactical = [], social = [], other = [];
    for (const a of emotes) {
      const n = lc(a.action_name);
      const spec = toSpec(a, labelOverrides);
      if (TACTICAL_EMOTE_KEYWORDS.some((k) => n.includes(k))) tactical.push(spec);
      else if (SOCIAL_EMOTE_KEYWORDS.some((k) => n.includes(k))) social.push(spec);
      else other.push(spec);
    }
    const out = [];
    if (tactical.length) out.push({ title: 'TACTICAL & TEAM SIGNALS', buttons: tactical });
    if (social.length) out.push({ title: 'SOCIAL & GREETINGS', buttons: social });
    if (other.length) out.push({ title: 'EXPRESSIONS & ACTIONS', buttons: other });
    return out;
  }

  function buildAllSections(actions, labelOverrides) {
    if (!actions.length) return [];
    const groups = new Map();
    for (const a of actions) {
      const cat = (a.category || 'GENERAL').trim().toUpperCase() || 'GENERAL';
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(toSpec(a, labelOverrides));
    }
    return [...groups.entries()].map(([title, buttons]) => ({ title, buttons }));
  }

  function buildMainSections(actions, situation, customLayout, seatRole) {
    if (!actions.length) return [];
    const labelOverrides = customLayout && customLayout.labels ? customLayout.labels : null;
    const pinnedNames = new Set(resolvePinnedActions(actions, situation, customLayout, seatRole).map((p) => p.actionName));
    const customSit = getActiveCustomSituation(situation, seatRole, customLayout);
    if (customSit && Array.isArray(customSit.sections)) {
      const byName = new Map(actions.map((a) => [a.action_name, a]));
      const out = [];
      const placed = new Set(pinnedNames);
      for (const sec of customSit.sections) {
        if (!sec || !Array.isArray(sec.actions)) continue;
        const buttons = [];
        for (const name of sec.actions) {
          if (!name || placed.has(name)) continue;
          const raw = byName.get(name);
          if (!raw) continue;
          placed.add(name);
          buttons.push(toSpec(raw, labelOverrides));
        }
        if (buttons.length) {
          out.push({ title: String(sec.title || 'CONTROLS').toUpperCase(), buttons });
        }
      }
      return out;
    }

    const eligible = actions.filter((a) => !pinnedNames.has(a.action_name) && !isExcludedInSituation(a, situation));
    if (!eligible.length) return [];

    const sections = [];
    const placed = new Set();
    function addSection(title, predicate) {
      const matched = eligible.filter((a) => !placed.has(a.action_name) && predicate(a));
      if (matched.length) {
        matched.forEach((a) => placed.add(a.action_name));
        sections.push({ title, buttons: matched.map((a) => toSpec(a, labelOverrides)) });
      }
    }

    switch (situation) {
      case 'ON_FOOT_COMBAT':
        addSection('TEAM COMBAT ACTIONS', isOnFootCombatAction);
        addSection('TACTICAL TEAM EMOTES', isTacticalEmote);
        addSection('SUIT & FIELD UTILITY', isOnFootUtilityAction);
        break;
      case 'ON_FOOT_EXPLORE':
        addSection('SUIT & UTILITY', isOnFootUtilityAction);
        addSection('QUICK SOCIAL EMOTES', (a) => isSocialEmote(a) || isTacticalEmote(a));
        addSection('PERSONAL COMBAT READINESS', isOnFootCombatAction);
        break;
      case 'VEHICLE_SCM_COMBAT':
      case 'VEHICLE_TURRET':
      case 'VEHICLE_COPILOT':
      case 'VEHICLE_GUNNER':
        addSection('WEAPONS & COUNTERMEASURES', isVehicleCombatAction);
        addSection('POWER & MASTER MODES', (a) => isPowerAction(a) || isMasterModeAction(a));
        addSection('FLIGHT & SHIP SYSTEMS', (a) => isFlightAction(a) || isShipSystemAction(a) || isScanningAction(a));
        break;
      case 'VEHICLE_MISSILE':
        addSection('MISSILE & ORDNANCE OPS', (a) => isMissileAction(a) || isVehicleCombatAction(a));
        addSection('POWER & MASTER MODES', (a) => isPowerAction(a) || isMasterModeAction(a));
        addSection('SHIP SYSTEMS', (a) => isShipSystemAction(a) || isFlightAction(a));
        break;
      case 'VEHICLE_NAV':
        addSection('NAVIGATION & QUANTUM', (a) => isNavQuantumAction(a) || isMasterModeAction(a));
        addSection('FLIGHT & IFCS', isFlightAction);
        addSection('SHIP SYSTEMS & POWER', (a) => isShipSystemAction(a) || isPowerAction(a));
        break;
      case 'VEHICLE_SCANNING':
        addSection('SCANNING & SENSORS', (a) => isScanningAction(a) || isSensorPowerAction(a));
        addSection('FLIGHT & SHIP SYSTEMS', (a) => isFlightAction(a) || isShipSystemAction(a) || isMasterModeAction(a));
        addSection('POWER', isPowerAction);
        break;
      case 'VEHICLE_MINING':
        addSection('MINING OPERATIONS', isMiningAction);
        addSection('SCANNING & STATION-KEEPING', (a) => isScanningAction(a) || isFlightAction(a));
        addSection('SHIP SYSTEMS & POWER', (a) => isShipSystemAction(a) || isPowerAction(a) || isMasterModeAction(a));
        break;
      case 'VEHICLE_SALVAGE':
        addSection('SALVAGE OPERATIONS', isSalvageAction);
        addSection('HOVER & SHIP SYSTEMS', (a) => isFlightAction(a) || isShipSystemAction(a));
        addSection('POWER & MASTER MODES', (a) => isPowerAction(a) || isMasterModeAction(a));
        break;
      case 'VEHICLE_REFUEL':
        addSection('REFUEL & FLIGHT', (a) => isRefuelAction(a) || isFlightAction(a));
        addSection('SHIP SYSTEMS & POWER', (a) => isShipSystemAction(a) || isPowerAction(a));
        break;
      case 'VEHICLE_GROUND':
        addSection('GROUND VEHICLE SYSTEMS', (a) => isShipSystemAction(a) || isGroundFlightAction(a));
        addSection('WEAPONS & TURRET', (a) => isVehicleCombatAction(a) || isScanningAction(a));
        addSection('POWER', isPowerAction);
        break;
      case 'VEHICLE_GRAVLEV':
        addSection('GRAVLEV SYSTEMS & FLIGHT', (a) => isShipSystemAction(a) || isFlightAction(a) || isGroundFlightAction(a));
        addSection('WEAPONS & SENSORS', (a) => isVehicleCombatAction(a) || isScanningAction(a));
        addSection('POWER', isPowerAction);
        break;
    }

    const isOnFoot = situation === 'ON_FOOT_EXPLORE' || situation === 'ON_FOOT_COMBAT';
    addSection('OTHER CONTEXT ACTIONS', (a) => {
      if (isEmoteAction(a)) return false;
      const n = lc(a.action_name);
      return isOnFoot ? !n.startsWith('v_') : n.startsWith('v_');
    });

    return sections;
  }

  function buildSections(subPage, actions, situation, customLayout, seatRole) {
    const realActions = (actions || []).filter((a) => !String(a.action_name || '').startsWith('demo_'));
    const labelOverrides = customLayout && customLayout.labels ? customLayout.labels : null;
    if (subPage === 'EMOTES') return buildEmoteSections(realActions, labelOverrides);
    if (subPage === 'ALL') return buildAllSections(realActions, labelOverrides);
    return buildMainSections(realActions, situation, customLayout, seatRole);
  }

  const exported = {
    TelemetryFormatters,
    isSeatedInVehicle,
    hasOnFootGunfire,
    resolveSeatRole,
    resolveSituational,
    resolveEffectiveControlsKey,
    resolvePinnedActions,
    buildSections
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    global.ScTelemetryLogic = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
