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
    const hasVehicleOrTurret = Boolean((frame.vehicle && frame.vehicle.state) || frame.turret);
    // During seat enter/exit animations (and non-vehicle seats like chairs/beds),
    // Star Citizen reports SEATED with no vehicle/turret attached (and a transient bogus operator_mode).
    // Keep On-Foot screens active until vehicle/turret telemetry is actually attached.
    if (!hasVehicleOrTurret) return false;
    switch (actorState && actorState.locomotion) {
      case 'ACTOR_LOCOMOTION_STATE_SEATED': return true;
      case 'ACTOR_LOCOMOTION_STATE_ON_FOOT':
      case 'ACTOR_LOCOMOTION_STATE_EVA': return false;
      default: return true;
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
      else if (actorState && (actorState.locomotion === 'ACTOR_LOCOMOTION_STATE_ON_FOOT' || actorState.locomotion === 'ACTOR_LOCOMOTION_STATE_SEATED')) locoLabel = 'ON FOOT';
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

  const DEFAULT_IMPORTANT_ACTIONS = [
    'v_eject',
    'v_flightready',
    'v_atc_request',
    'v_toggle_landing_system',
    'v_emergency_exit',
    'v_self_destruct',
    'v_jettison_volatile_cargo'
  ];

  function resolveImportantActionsSet(customLayout) {
    if (customLayout && Array.isArray(customLayout.important)) {
      return new Set(customLayout.important.map((s) => String(s || '').trim()).filter(Boolean));
    }
    return new Set(DEFAULT_IMPORTANT_ACTIONS);
  }

  /**
   * Returns live binary ON/OFF (or UP/DOWN / OPEN/CLOSED / LOCKED/UNLOCKED) state
   * for toggle actions that report continuous state in telemetry.
   * Returns:
   *   true  -> currently ON / active / deployed / open / locked (illuminate button)
   *   false -> currently OFF / inactive / retracted / closed / unlocked
   *   null  -> not a binary ON/OFF or UP/DOWN toggle (e.g. cycle, A/B mode switch, momentary, or no telemetry)
   */
  function resolveActionToggleState(actionName, frame) {
    if (!actionName || !frame) return null;
    const n = lc(actionName);
    const vehicle = frame.vehicle && frame.vehicle.state ? frame.vehicle.state : null;
    const fState = vehicle && vehicle.flight && vehicle.flight.state ? vehicle.flight.state : null;
    const fSet = vehicle && vehicle.flight && vehicle.flight.settings ? vehicle.flight.settings : null;
    const pwr = vehicle && vehicle.power ? vehicle.power : null;
    const doors = vehicle && vehicle.doors ? vehicle.doors : null;
    const wSet = frame.weapons && frame.weapons.settings ? frame.weapons.settings : null;
    const turret = frame.turret || null;

    switch (n) {
      // External lights
      case 'v_lights':
      case 'v_lights_on':
        return vehicle ? Boolean(vehicle.lights_enabled) : null;

      // Light amplification / night vision (LAMP)
      case 'v_light_amplification_toggle':
      case 'v_light_amplification_on':
      case 'v_toggle_night_vision':
        if (!turret && !fSet) return null;
        return Boolean((turret && turret.light_amplification) || (fSet && fSet.flight_light_amplification));

      // Vehicle doors open/closed & lock/unlock
      case 'v_toggle_all_doors':
      case 'v_open_all_doors':
      case 'v_doors_toggle_all':
        if (!doors || !doors.open_state || doors.open_state === 'DOOR_OPEN_STATE_UNSPECIFIED') return null;
        return doors.open_state === 'DOOR_OPEN_STATE_OPENED';

      case 'v_toggle_all_doorlocks':
      case 'v_lock_all_doors':
      case 'v_doors_toggle_lock_all':
        if (!doors || !doors.lock_state || doors.lock_state === 'DOOR_LOCK_STATE_UNSPECIFIED') return null;
        return doors.lock_state === 'DOOR_LOCK_STATE_LOCKED';

      // Mechanical deployables (UP/DOWN, DEPLOYED/RETRACTED)
      case 'v_toggle_landing_system':
      case 'v_deploy_landing_system':
        if (!fState || !fState.gear || fState.gear === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_UNSPECIFIED') return null;
        return fState.gear === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED';

      case 'v_vtol_toggle':
      case 'v_vtol_on':
        if (!fState || !fState.vtol || fState.vtol === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_UNSPECIFIED') return null;
        return fState.vtol === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED';

      case 'v_transform_cycle':
      case 'v_transform_deploy':
        if (!fState || !fState.transformation || fState.transformation === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_UNSPECIFIED') return null;
        return fState.transformation === 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED';

      // Ship power groups
      case 'v_power_toggle':
      case 'v_power_set_on':
        return pwr ? Boolean(pwr.powerplants) : null;

      case 'v_power_toggle_thrusters':
      case 'v_power_set_thrusters_on':
        return pwr ? Boolean(pwr.engines) : null;

      case 'v_power_toggle_weapons':
      case 'v_power_set_weapons_on':
        return pwr ? Boolean(pwr.weapons) : null;

      case 'v_power_toggle_shields':
      case 'v_power_set_shields_on':
        return pwr ? Boolean(pwr.shield_generators || pwr.shield_emitters) : null;

      // IFCS flight assists (ON/OFF)
      case 'v_ifcs_toggle_gforce_safety':
      case 'v_ifcs_gsafe_on':
        return (fSet && fSet.ifcs_g_safe) ? Boolean(fSet.ifcs_g_safe.active) : null;

      case 'v_ifcs_toggle_esp':
        return (fSet && fSet.ifcs_esp) ? Boolean(fSet.ifcs_esp.active) : null;

      case 'v_ifcs_vector_decoupling_toggle':
      case 'v_ifcs_vector_decoupling_on':
        if (!fSet || !fSet.ifcs_coupled) return null;
        return Boolean(fSet.ifcs_coupled.enabled && (!fSet.ifcs_core || fSet.ifcs_core.active) && !fSet.ifcs_coupled.active);

      case 'v_ifcs_gravity_compensation_toggle':
      case 'v_ifcs_gravity_compensation_on':
        return (fSet && fSet.ifcs_gravity_compensation) ? Boolean(fSet.ifcs_gravity_compensation.active) : null;

      case 'v_ifcs_wind_compensation_toggle':
      case 'v_ifcs_wind_compensation_on':
        return (fSet && fSet.ifcs_wind_compensation) ? Boolean(fSet.ifcs_wind_compensation.active) : null;

      case 'v_ifcs_speed_limiter_toggle':
      case 'v_ifcs_speed_limiter_on':
        return (fSet && fSet.ifcs_speed_limiter) ? Boolean(fSet.ifcs_speed_limiter.active) : null;

      case 'v_ifcs_proximity_assist_toggle':
      case 'v_ifcs_proximity_assist_on':
        if (!fSet || (!fSet.ifcs_proximity_assist && !fSet.ifcs_proximity_assist_landing)) return null;
        return Boolean((fSet.ifcs_proximity_assist && fSet.ifcs_proximity_assist.active) ||
          (fSet.ifcs_proximity_assist_landing && fSet.ifcs_proximity_assist_landing.active));

      case 'v_ifcs_stability_toggle':
      case 'v_ifcs_stability_on':
        return (fSet && fSet.ifcs_stability) ? Boolean(fSet.ifcs_stability.active) : null;

      case 'v_ifcs_core_toggle':
      case 'v_ifcs_core_on':
        return (fSet && fSet.ifcs_core) ? Boolean(fSet.ifcs_core.active) : null;

      case 'v_ifcs_command_toggle':
      case 'v_ifcs_command_on':
        return (fSet && fSet.ifcs_command_behaviour) ? Boolean(fSet.ifcs_command_behaviour.active) : null;

      case 'v_ifcs_toggle_cruise_control':
      case 'v_ifcs_cruise_mode_toggle':
        return (fSet && fSet.ifcs_cruise_mode) ? Boolean(fSet.ifcs_cruise_mode.active) : null;

      // Advanced HUD (SCM vs NAV)
      case 'v_flight_advanced_hud_toggle':
      case 'v_flight_advanced_hud_on':
        if (!fSet) return null;
        return (vehicle && vehicle.master_mode && vehicle.master_mode.mode === 'VEHICLE_MASTER_MODE_NAVIGATION')
          ? Boolean(fSet.advanced_hud_enabled_nav)
          : Boolean(fSet.advanced_hud_enabled_scm);

      // Weapon binary ON/OFF settings (excludes A/B mode switches like lead/lag and single/combined)
      case 'v_weapon_staggered_fire_toggle':
      case 'v_weapon_staggered_fire_on':
        return wSet ? Boolean(wSet.staggered_fire) : null;

      case 'v_weapon_gimbals_state_toggle':
      case 'v_weapon_gimbals_state_set_locked':
        return wSet ? Boolean(wSet.gimbals_locked) : null;

      case 'v_weapon_pip_fade_toggle':
      case 'v_weapon_pip_fade_on':
        return wSet ? Boolean(wSet.use_fading_pips) : null;

      case 'v_weapon_pip_prec_line_toggle':
      case 'v_weapon_pip_prec_line_on':
        return wSet ? Boolean(wSet.precision_lines) : null;

      case 'v_weapon_ui_scale_toggle':
      case 'v_weapon_ui_scale_on':
        return wSet ? Boolean(wSet.magnified_ui) : null;

      default:
        return null;
    }
  }

  const SELF_DESTRUCT_ACTION = 'v_self_destruct';
  const SELF_DESTRUCT_HOLD_MS = 1500;

  function resolveRequireHoldMs(actionName) {
    return lc(actionName) === SELF_DESTRUCT_ACTION ? SELF_DESTRUCT_HOLD_MS : 0;
  }

  function toSpec(a, labelOverrides, importantSet) {
    const custom = labelOverrides && typeof labelOverrides[a.action_name] === 'string' && labelOverrides[a.action_name].trim()
      ? labelOverrides[a.action_name].trim()
      : null;
    return {
      actionName: a.action_name,
      label: custom || TelemetryFormatters.formatActionLabel(a.action_name),
      holdable: Boolean(a.holdable),
      requireHoldMs: resolveRequireHoldMs(a.action_name),
      highlighted: false,
      important: Boolean(importantSet && importantSet.has(a.action_name))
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
    const importantSet = resolveImportantActionsSet(customLayout);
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
          requireHoldMs: resolveRequireHoldMs(actionName),
          highlighted: false,
          important: importantSet.has(actionName)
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
          requireHoldMs: resolveRequireHoldMs(matched.action_name),
          highlighted: Boolean(opts.highlighted),
          important: importantSet.has(matched.action_name)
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
          requireHoldMs: resolveRequireHoldMs(fallbackName),
          highlighted: Boolean(opts.highlighted),
          important: importantSet.has(fallbackName)
        });
      }
    }

    const isOnFoot = situation === 'ON_FOOT_EXPLORE' || situation === 'ON_FOOT_COMBAT';
    if (isOnFoot) {
      addMatch(null, 'WIPE VISOR', (a) => {
        const n = lc(a.action_name);
        return n === ACTION_WIPE_VISOR || (n.includes('visor') && n.includes('wipe'));
      });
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

  function buildEmoteSections(actions, labelOverrides, importantSet) {
    const emotes = actions.filter(isEmoteAction);
    if (emotes.length === 0) return [];
    const tactical = [], social = [], other = [];
    for (const a of emotes) {
      const n = lc(a.action_name);
      const spec = toSpec(a, labelOverrides, importantSet);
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

  function buildAllSections(actions, labelOverrides, importantSet) {
    if (!actions.length) return [];
    const groups = new Map();
    for (const a of actions) {
      const cat = (a.category || 'GENERAL').trim().toUpperCase() || 'GENERAL';
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(toSpec(a, labelOverrides, importantSet));
    }
    return [...groups.entries()].map(([title, buttons]) => ({ title, buttons }));
  }

  function buildMainSections(actions, situation, customLayout, seatRole) {
    if (!actions.length) return [];
    const labelOverrides = customLayout && customLayout.labels ? customLayout.labels : null;
    const importantSet = resolveImportantActionsSet(customLayout);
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
          buttons.push(toSpec(raw, labelOverrides, importantSet));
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
        sections.push({ title, buttons: matched.map((a) => toSpec(a, labelOverrides, importantSet)) });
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
    const list = actions || [];
    const labelOverrides = customLayout && customLayout.labels ? customLayout.labels : null;
    const importantSet = resolveImportantActionsSet(customLayout);
    if (subPage === 'EMOTES') return buildEmoteSections(list, labelOverrides, importantSet);
    if (subPage === 'ALL') return buildAllSections(list, labelOverrides, importantSet);
    return buildMainSections(list, situation, customLayout, seatRole);
  }

  function findDuplicateActionsInLayout(layout) {
    const groups = [];
    if (!layout || typeof layout !== 'object' || !layout.situations || typeof layout.situations !== 'object') {
      return groups;
    }
    for (const [sitId, entry] of Object.entries(layout.situations)) {
      if (!entry || typeof entry !== 'object') continue;
      const occurrences = new Map();
      const record = (rawAction, locLabel) => {
        if (typeof rawAction !== 'string') return;
        const action = rawAction.trim();
        if (!action) return;
        let locMap = occurrences.get(action);
        if (!locMap) {
          locMap = new Map();
          occurrences.set(action, locMap);
        }
        locMap.set(locLabel, (locMap.get(locLabel) || 0) + 1);
      };

      if (Array.isArray(entry.pinned)) {
        for (const a of entry.pinned) {
          record(a, 'PINNED FAVOURITES BAR');
        }
      }

      if (Array.isArray(entry.sections)) {
        const titleCounts = new Map();
        entry.sections.forEach((sec, idx) => {
          if (!sec || typeof sec !== 'object' || !Array.isArray(sec.actions)) return;
          const baseTitle = (typeof sec.title === 'string' && sec.title.trim()) || `SECTION ${idx + 1}`;
          titleCounts.set(baseTitle, (titleCounts.get(baseTitle) || 0) + 1);
        });
        const titleSeen = new Map();
        entry.sections.forEach((sec, idx) => {
          if (!sec || typeof sec !== 'object' || !Array.isArray(sec.actions)) return;
          const baseTitle = (typeof sec.title === 'string' && sec.title.trim()) || `SECTION ${idx + 1}`;
          const nth = (titleSeen.get(baseTitle) || 0) + 1;
          titleSeen.set(baseTitle, nth);
          const displayTitle = titleCounts.get(baseTitle) > 1 ? `${baseTitle} #${nth}` : baseTitle;
          const locLabel = `Section "${displayTitle}"`;
          for (const a of sec.actions) {
            record(a, locLabel);
          }
        });
      }

      const items = [];
      for (const [action, locMap] of occurrences.entries()) {
        let total = 0;
        const locations = [];
        for (const [locLabel, count] of locMap.entries()) {
          total += count;
          locations.push(count > 1 ? `${locLabel} (×${count})` : locLabel);
        }
        if (total > 1) {
          items.push({ action, count: total, locations });
        }
      }

      if (items.length > 0) {
        groups.push({ sitId, items });
      }
    }
    return groups;
  }

  function parseAndValidateControlsLayoutImport(rawText) {
    if (typeof rawText !== 'string') {
      return { ok: false, error: 'File could not be read as text.', layout: null, duplicates: [] };
    }
    const cleaned = rawText.replace(/^\uFEFF/, '');
    if (!cleaned.trim()) {
      return { ok: false, error: 'File is empty.', layout: null, duplicates: [] };
    }
    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (err) {
      return { ok: false, error: `Invalid JSON: ${err.message}`, layout: null, duplicates: [] };
    }
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      !parsed.situations ||
      typeof parsed.situations !== 'object' ||
      Array.isArray(parsed.situations)
    ) {
      return { ok: false, error: 'Invalid JSON: JSON must contain a "situations" object.', layout: null, duplicates: [] };
    }
    const duplicates = findDuplicateActionsInLayout(parsed);
    if (duplicates.length > 0) {
      const totalDupes = duplicates.reduce((sum, g) => sum + g.items.length, 0);
      return {
        ok: false,
        error: `Import blocked: ${totalDupes} duplicate action(s) found within the same situation. Remove the duplicates below and try again.`,
        layout: null,
        duplicates
      };
    }
    return { ok: true, error: null, layout: parsed, duplicates: [] };
  }

  function validateSingleProfileObject(obj) {
    if (
      !obj ||
      typeof obj !== 'object' ||
      Array.isArray(obj) ||
      !obj.situations ||
      typeof obj.situations !== 'object' ||
      Array.isArray(obj.situations)
    ) {
      return { ok: false, error: 'Invalid JSON: JSON must contain a "situations" object.', layout: null, duplicates: [] };
    }
    const duplicates = findDuplicateActionsInLayout(obj);
    if (duplicates.length > 0) {
      const totalDupes = duplicates.reduce((sum, g) => sum + g.items.length, 0);
      return {
        ok: false,
        error: `Restore blocked: ${totalDupes} duplicate action(s) found within the same situation. Remove the duplicates below and try again.`,
        layout: null,
        duplicates
      };
    }
    const cleanLayout = {
      schemaVersion: 1,
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
      labels: (obj.labels && typeof obj.labels === 'object' && !Array.isArray(obj.labels)) ? obj.labels : {},
      important: Array.isArray(obj.important) ? obj.important : [...DEFAULT_IMPORTANT_ACTIONS],
      situations: obj.situations
    };
    return { ok: true, error: null, layout: cleanLayout, duplicates: [] };
  }

  function parseAndValidateBackupImport(rawText, fallbackFilename = '') {
    if (typeof rawText !== 'string') {
      return { ok: false, kind: 'invalid', error: 'File could not be read as text.', duplicates: [] };
    }
    const cleaned = rawText.replace(/^\uFEFF/, '');
    if (!cleaned.trim()) {
      return { ok: false, kind: 'invalid', error: 'File is empty.', duplicates: [] };
    }
    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (err) {
      return { ok: false, kind: 'invalid', error: `Invalid JSON: ${err.message}`, duplicates: [] };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, kind: 'invalid', error: 'Invalid JSON: JSON root must be an object.', duplicates: [] };
    }

    // Multi-profile backup file
    if (
      parsed.backupType === 'all_profiles' ||
      (parsed.profiles && typeof parsed.profiles === 'object' && !Array.isArray(parsed.profiles) && !parsed.situations)
    ) {
      const profiles = [];
      for (const [rawName, entry] of Object.entries(parsed.profiles || {})) {
        const name = String(rawName || '').trim();
        if (!name) continue;
        const rawLayout = (entry && entry.layout && typeof entry.layout === 'object') ? entry.layout : entry;
        const sitCount = (rawLayout && rawLayout.situations && typeof rawLayout.situations === 'object' && !Array.isArray(rawLayout.situations))
          ? Object.keys(rawLayout.situations).length
          : 0;
        const lblCount = (rawLayout && rawLayout.labels && typeof rawLayout.labels === 'object' && !Array.isArray(rawLayout.labels))
          ? Object.keys(rawLayout.labels).length
          : 0;
        const impCount = (rawLayout && Array.isArray(rawLayout.important)) ? rawLayout.important.length : DEFAULT_IMPORTANT_ACTIONS.length;
        profiles.push({
          name,
          rawLayout,
          summary: { situationCount: sitCount, labelCount: lblCount, importantCount: impCount }
        });
      }
      if (profiles.length === 0) {
        return { ok: false, kind: 'multi', error: 'Multi-profile backup file contains no profiles.', duplicates: [] };
      }
      profiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
      return { ok: true, kind: 'multi', error: null, profiles, duplicates: [] };
    }

    // Single-profile (or legacy controls-layout.json) backup file
    const single = validateSingleProfileObject(parsed);
    if (!single.ok) {
      return { ok: false, kind: 'single', error: single.error, layout: null, duplicates: single.duplicates };
    }
    const fallbackName = String(fallbackFilename || '').replace(/\.json$/i, '').trim() || 'Imported Profile';
    const profileName = (typeof parsed.profileName === 'string' && parsed.profileName.trim())
      ? parsed.profileName.trim()
      : fallbackName;
    return {
      ok: true,
      kind: 'single',
      error: null,
      profileName,
      layout: single.layout,
      duplicates: []
    };
  }

  const exported = {
    TelemetryFormatters,
    DEFAULT_IMPORTANT_ACTIONS,
    SELF_DESTRUCT_HOLD_MS,
    resolveRequireHoldMs,
    resolveImportantActionsSet,
    resolveActionToggleState,
    isSeatedInVehicle,
    hasOnFootGunfire,
    resolveSeatRole,
    resolveSituational,
    resolveEffectiveControlsKey,
    resolvePinnedActions,
    buildSections,
    findDuplicateActionsInLayout,
    parseAndValidateControlsLayoutImport,
    validateSingleProfileObject,
    parseAndValidateBackupImport
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    global.ScTelemetryLogic = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
