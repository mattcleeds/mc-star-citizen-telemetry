'use strict';

/**
 * Interactive local telemetry simulator emitting realistic 20Hz sc.game.telemetry.v1
 * frames (in exact proto3 snake_case JSON shape matching @grpc/proto-loader)
 * across all 11 vehicle, operator-mode, ground, gravlev, on-foot, EVA, and gunfire scenarios.
 */
class DemoTelemetrySimulator {
  constructor() {
    this.sequence = 0;
    this.gearDeployed = false;
    this.vtolDeployed = false;
    this.lightsOn = true;
    this.doorsLocked = true;
    this.doorsOpen = false;
    this.coupled = true;
    this.cruiseMode = false;
    this.speedLimiter = true;
    this.gSafe = true;
    this.esp = true;
    this.nvgEnabled = false;
    this.staggeredFire = false;
    this.gimbalsLocked = false;
    this.masterMode = 'VEHICLE_MASTER_MODE_SCM';
    this.operatorMode = 'ACTOR_OPERATOR_MODE_COMBAT';
    this.vehicleType = 'VEHICLE_TYPE_SPACESHIP';
    this.vehicleName = 'Anvil F7C-M Super Hornet Mk II';
    this.vehicleClassName = 'ANVL_Hornet_F7CM_Mk2';
    this.vehicleManufacturer = 'Anvil Aerospace';
    this.powerWeapons = true;
    this.powerShields = true;
    this.powerEngines = true;
    this.powerSensors = true;
    this.decoyCount = 36;
    this.noiseCount = 6;
    this.peakG = 2.4;
    this.pendingPingUntilMs = 0;
    this.pendingGunfireUntilMs = 0;
    this.pendingEvent = 'GAME_EVENT_TYPE_ACTOR_ENTER_SEAT';
    this.locomotion = 'ACTOR_LOCOMOTION_STATE_SEATED';
    this.crewRole = 'ACTOR_CREW_ROLE_PILOT';
    this.seatName = 'Pilot Seat';
    this.contractDeadlineMs = Date.now() + 24 * 60 * 1000;
  }

  listActions() {
    const a = (action_name, category, holdable = false) => ({ action_name, category, holdable });
    return [
      // Universal & On-Foot Player utilities
      a('visor_wipe', 'player', false),
      a('pc_flashlight', 'player', false),
      a('pc_toggle_helmet', 'player', false),
      a('pc_mobiglas', 'player', false),
      a('pc_medpen', 'player', false),
      a('pc_interaction_mode', 'player', false),
      a('pc_camera_toggle', 'player', false),
      // On-Foot Combat
      a('pc_weapon_reload', 'fps_combat', false),
      a('pc_weapon_firemode', 'fps_combat', false),
      a('pc_weapon_underbarrel', 'fps_combat', false),
      a('pc_throw_grenade', 'fps_combat', false),
      a('pc_holster_weapon', 'fps_combat', false),
      a('pc_toggle_prone', 'fps_combat', false),
      // Flight & Navigation
      a('v_quantum_drive_engage', 'Navigation', true),
      a('v_atc_request', 'Flight', false),
      a('v_toggle_landing_system', 'Flight', false),
      a('v_toggle_vtol', 'Flight', false),
      a('v_ifcs_toggle_vector_decoupling', 'Flight', false),
      a('v_ifcs_toggle_cruise_control', 'Flight', false),
      a('v_ifcs_toggle_speed_limiter', 'Flight', false),
      a('v_ifcs_toggle_gforce_safety', 'Flight', false),
      a('v_ifcs_reset_gmeter_max', 'Flight', false),
      // Ship Systems & Master Modes
      a('v_lights', 'Ship Systems', false),
      a('v_doors_toggle_all', 'Ship Systems', false),
      a('v_doors_toggle_lock_all', 'Ship Systems', false),
      a('v_toggle_night_vision', 'Ship Systems', false),
      a('v_master_mode_set_scm', 'Master Modes', false),
      a('v_master_mode_set_nav', 'Master Modes', false),
      a('v_master_mode_set_stealth', 'Master Modes', false),
      // Power
      a('v_power_toggle_weapons', 'Power', false),
      a('v_power_toggle_shields', 'Power', false),
      a('v_power_toggle_thrusters', 'Power', false),
      a('v_power_toggle_sensors', 'Power', false),
      // Combat & Missiles
      a('v_weapon_countermeasure_decoy_launch', 'Combat', false),
      a('v_weapon_countermeasure_noise_launch', 'Combat', false),
      a('v_weapon_staggered_fire', 'Combat', false),
      a('v_weapon_cycle_gimbal_mode', 'Combat', false),
      a('v_missile_arm', 'Missiles', false),
      a('v_missile_cycle', 'Missiles', false),
      a('v_missile_salvo_increase', 'Missiles', false),
      // Scanning
      a('v_invoke_ping', 'Scanning', true),
      a('v_scanning_mode', 'Scanning', false),
      // Mining
      a('v_mining_toggle_laser', 'Mining', false),
      a('v_mining_switch_mode', 'Mining', false),
      a('v_mining_module_1', 'Mining', false),
      a('v_mining_module_2', 'Mining', false),
      a('v_mining_jettison_cargo', 'Mining', true),
      // Salvage
      a('v_salvage_toggle_beam', 'Salvage', false),
      a('v_salvage_toggle_fracture', 'Salvage', false),
      a('v_salvage_toggle_gimbal', 'Salvage', false),
      a('v_salvage_cycle_modifiers', 'Salvage', false),
      // Character Emotes
      a('emote_point', 'player_emotes', false),
      a('emote_attention', 'player_emotes', false),
      a('emote_salute', 'player_emotes', false),
      a('emote_wait', 'player_emotes', false),
      a('emote_forward', 'player_emotes', false),
      a('emote_agree', 'player_emotes', false),
      a('emote_disagree', 'player_emotes', false),
      a('emote_threaten', 'player_emotes', false),
      a('emote_wave', 'player_emotes', false),
      a('emote_cheer', 'player_emotes', false),
      a('emote_bow', 'player_emotes', false),
      a('emote_clap', 'player_emotes', false),
      a('emote_dance', 'player_emotes', false),
      a('emote_sit', 'player_emotes', false),
      a('emote_laugh', 'player_emotes', false),
      a('emote_bored', 'player_emotes', false),
      a('emote_gloat', 'player_emotes', false),
      a('emote_rude', 'player_emotes', false)
    ];
  }

  setShipScenario(name, cls, mfg, mm, op) {
    this.locomotion = 'ACTOR_LOCOMOTION_STATE_SEATED';
    this.crewRole = 'ACTOR_CREW_ROLE_PILOT';
    this.seatName = 'Pilot Seat';
    this.vehicleType = 'VEHICLE_TYPE_SPACESHIP';
    this.vehicleName = name;
    this.vehicleClassName = cls;
    this.vehicleManufacturer = mfg;
    this.masterMode = mm;
    this.operatorMode = op;
    this.pendingEvent = 'GAME_EVENT_TYPE_ACTOR_ENTER_SEAT';
  }

  triggerAction(actionName, holdMs) {
    switch (actionName) {
      case 'v_toggle_landing_system': this.gearDeployed = !this.gearDeployed; break;
      case 'v_toggle_vtol': this.vtolDeployed = !this.vtolDeployed; break;
      case 'v_ifcs_toggle_vector_decoupling': this.coupled = !this.coupled; break;
      case 'v_ifcs_toggle_cruise_control': this.cruiseMode = !this.cruiseMode; break;
      case 'v_ifcs_toggle_speed_limiter': this.speedLimiter = !this.speedLimiter; break;
      case 'v_ifcs_toggle_gforce_safety': this.gSafe = !this.gSafe; break;
      case 'v_ifcs_reset_gmeter_max': this.peakG = 1.0; break;
      case 'v_lights': this.lightsOn = !this.lightsOn; break;
      case 'v_doors_toggle_all': this.doorsOpen = !this.doorsOpen; break;
      case 'v_doors_toggle_lock_all': this.doorsLocked = !this.doorsLocked; break;
      case 'v_toggle_night_vision': this.nvgEnabled = !this.nvgEnabled; break;
      case 'v_master_mode_set_scm':
        this.masterMode = 'VEHICLE_MASTER_MODE_SCM';
        this.operatorMode = 'ACTOR_OPERATOR_MODE_COMBAT';
        break;
      case 'v_master_mode_set_nav':
        this.masterMode = 'VEHICLE_MASTER_MODE_NAVIGATION';
        this.operatorMode = 'ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION';
        break;
      case 'v_master_mode_set_stealth':
        this.masterMode = 'VEHICLE_MASTER_MODE_STEALTH';
        this.operatorMode = 'ACTOR_OPERATOR_MODE_COMBAT';
        break;
      case 'v_power_toggle_weapons': this.powerWeapons = !this.powerWeapons; break;
      case 'v_power_toggle_shields': this.powerShields = !this.powerShields; break;
      case 'v_power_toggle_thrusters': this.powerEngines = !this.powerEngines; break;
      case 'v_power_toggle_sensors': this.powerSensors = !this.powerSensors; break;
      case 'v_weapon_countermeasure_decoy_launch': if (this.decoyCount > 0) this.decoyCount--; break;
      case 'v_weapon_countermeasure_noise_launch': if (this.noiseCount > 0) this.noiseCount--; break;
      case 'v_weapon_staggered_fire': this.staggeredFire = !this.staggeredFire; break;
      case 'v_weapon_cycle_gimbal_mode': this.gimbalsLocked = !this.gimbalsLocked; break;
      case 'v_invoke_ping': this.pendingPingUntilMs = Date.now() + (holdMs || 400); break;
      case 'v_scanning_mode':
        this.operatorMode = this.operatorMode === 'ACTOR_OPERATOR_MODE_SCANNING'
          ? 'ACTOR_OPERATOR_MODE_COMBAT'
          : 'ACTOR_OPERATOR_MODE_SCANNING';
        break;
      case 'v_missile_arm':
        this.masterMode = 'VEHICLE_MASTER_MODE_SCM';
        this.operatorMode = 'ACTOR_OPERATOR_MODE_MISSILE';
        break;

      // Demo scenarios
      case 'demo_mode_scm':
        this.setShipScenario('Anvil F7C-M Super Hornet Mk II', 'ANVL_Hornet_F7CM_Mk2', 'Anvil Aerospace',
          'VEHICLE_MASTER_MODE_SCM', 'ACTOR_OPERATOR_MODE_COMBAT');
        break;
      case 'demo_mode_nav':
        this.setShipScenario('Anvil F7C-M Super Hornet Mk II', 'ANVL_Hornet_F7CM_Mk2', 'Anvil Aerospace',
          'VEHICLE_MASTER_MODE_NAVIGATION', 'ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION');
        break;
      case 'demo_mode_missile':
        this.setShipScenario('Anvil F7C-M Super Hornet Mk II', 'ANVL_Hornet_F7CM_Mk2', 'Anvil Aerospace',
          'VEHICLE_MASTER_MODE_SCM', 'ACTOR_OPERATOR_MODE_MISSILE');
        break;
      case 'demo_mode_scan':
        this.setShipScenario('Anvil Terrapin', 'ANVL_Terrapin', 'Anvil Aerospace',
          'VEHICLE_MASTER_MODE_SCM', 'ACTOR_OPERATOR_MODE_SCANNING');
        this.vtolDeployed = false;
        this.doorsOpen = false;
        this.nvgEnabled = true;
        this.lightsOn = true;
        this.pendingPingUntilMs = Date.now() + 5000;
        break;
      case 'demo_mode_mining':
        this.setShipScenario('MISC Prospector', 'MISC_Prospector', 'Musashi Industrial & Starflight Concern',
          'VEHICLE_MASTER_MODE_SCM', 'ACTOR_OPERATOR_MODE_MINING');
        this.vtolDeployed = true;
        this.doorsOpen = false;
        this.lightsOn = true;
        this.coupled = true;
        break;
      case 'demo_mode_salvage':
        this.setShipScenario('Drake Vulture', 'DRAK_Vulture', 'Drake Interplanetary',
          'VEHICLE_MASTER_MODE_SCM', 'ACTOR_OPERATOR_MODE_SALVAGE');
        this.vtolDeployed = false;
        this.doorsOpen = true;
        this.lightsOn = true;
        this.coupled = true;
        break;
      case 'demo_mode_copilot':
        this.locomotion = 'ACTOR_LOCOMOTION_STATE_SEATED';
        this.crewRole = 'ACTOR_CREW_ROLE_CREW';
        this.seatName = 'Copilot Seat';
        this.vehicleType = 'VEHICLE_TYPE_SPACESHIP';
        this.vehicleName = 'RSI Constellation Andromeda';
        this.vehicleClassName = 'RSI_Constellation_Andromeda';
        this.vehicleManufacturer = 'Roberts Space Industries';
        this.masterMode = 'VEHICLE_MASTER_MODE_SCM';
        this.operatorMode = 'ACTOR_OPERATOR_MODE_MISSILE';
        this.vtolDeployed = false;
        this.doorsOpen = false;
        this.doorsLocked = true;
        this.lightsOn = true;
        this.nvgEnabled = false;
        this.pendingEvent = 'GAME_EVENT_TYPE_ACTOR_ENTER_SEAT';
        break;
      case 'demo_mode_gunner':
        this.locomotion = 'ACTOR_LOCOMOTION_STATE_SEATED';
        this.crewRole = 'ACTOR_CREW_ROLE_GUNNER';
        this.seatName = 'Top Manned Turret';
        this.vehicleType = 'VEHICLE_TYPE_SPACESHIP';
        this.vehicleName = 'Aegis Redeemer';
        this.vehicleClassName = 'AEGS_Redeemer';
        this.vehicleManufacturer = 'Aegis Dynamics';
        this.masterMode = 'VEHICLE_MASTER_MODE_SCM';
        this.operatorMode = 'ACTOR_OPERATOR_MODE_TURRET';
        this.vtolDeployed = false;
        this.doorsOpen = false;
        this.doorsLocked = true;
        this.lightsOn = true;
        this.nvgEnabled = true;
        this.pendingEvent = 'GAME_EVENT_TYPE_ACTOR_ENTER_SEAT';
        break;
      case 'demo_mode_ground':
        this.locomotion = 'ACTOR_LOCOMOTION_STATE_SEATED';
        this.crewRole = 'ACTOR_CREW_ROLE_PILOT';
        this.seatName = 'Driver Seat';
        this.vehicleType = 'VEHICLE_TYPE_GROUND';
        this.vehicleName = 'RSI Ursa Rover';
        this.vehicleClassName = 'RSI_Ursa_Rover';
        this.vehicleManufacturer = 'Roberts Space Industries';
        this.masterMode = 'VEHICLE_MASTER_MODE_UNSPECIFIED';
        this.operatorMode = 'ACTOR_OPERATOR_MODE_FLIGHT';
        this.pendingEvent = 'GAME_EVENT_TYPE_ACTOR_ENTER_SEAT';
        break;
      case 'demo_mode_gravlev':
        this.locomotion = 'ACTOR_LOCOMOTION_STATE_SEATED';
        this.crewRole = 'ACTOR_CREW_ROLE_PILOT';
        this.seatName = 'Rider Seat';
        this.vehicleType = 'VEHICLE_TYPE_GRAVLEV';
        this.vehicleName = 'Drake Dragonfly Black';
        this.vehicleClassName = 'DRAK_Dragonfly';
        this.vehicleManufacturer = 'Drake Interplanetary';
        this.masterMode = 'VEHICLE_MASTER_MODE_SCM';
        this.operatorMode = 'ACTOR_OPERATOR_MODE_FLIGHT';
        this.pendingEvent = 'GAME_EVENT_TYPE_ACTOR_ENTER_SEAT';
        break;
      case 'demo_mode_on_foot':
        this.locomotion = 'ACTOR_LOCOMOTION_STATE_ON_FOOT';
        this.crewRole = 'ACTOR_CREW_ROLE_UNSPECIFIED';
        this.seatName = '';
        this.operatorMode = 'ACTOR_OPERATOR_MODE_UNSPECIFIED';
        this.pendingEvent = 'GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT';
        break;
      case 'demo_mode_eva':
        this.locomotion = 'ACTOR_LOCOMOTION_STATE_EVA';
        this.crewRole = 'ACTOR_CREW_ROLE_UNSPECIFIED';
        this.seatName = '';
        this.operatorMode = 'ACTOR_OPERATOR_MODE_UNSPECIFIED';
        this.pendingEvent = 'GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT';
        break;
      case 'demo_gunfire_pulse':
        if (this.locomotion === 'ACTOR_LOCOMOTION_STATE_SEATED') {
          this.locomotion = 'ACTOR_LOCOMOTION_STATE_ON_FOOT';
          this.crewRole = 'ACTOR_CREW_ROLE_UNSPECIFIED';
          this.seatName = '';
        }
        this.pendingGunfireUntilMs = Date.now() + 600;
        break;

      case 'visor_wipe':
      case 'pc_flashlight':
      case 'pc_toggle_helmet':
      case 'pc_mobiglas':
      case 'pc_medpen':
      case 'pc_interaction_mode':
      case 'pc_camera_toggle':
      case 'pc_weapon_reload':
      case 'pc_weapon_firemode':
      case 'pc_weapon_underbarrel':
      case 'pc_throw_grenade':
      case 'pc_holster_weapon':
      case 'pc_toggle_prone':
      case 'v_quantum_drive_engage':
      case 'v_atc_request':
      case 'v_missile_cycle':
      case 'v_missile_salvo_increase':
      case 'v_mining_toggle_laser':
      case 'v_mining_switch_mode':
      case 'v_mining_module_1':
      case 'v_mining_module_2':
      case 'v_mining_jettison_cargo':
      case 'v_salvage_toggle_beam':
      case 'v_salvage_toggle_fracture':
      case 'v_salvage_toggle_gimbal':
      case 'v_salvage_cycle_modifiers':
        break;

      default:
        if (!String(actionName).startsWith('emote_')) {
          return {
            actionName,
            status: 'TRIGGER_GAME_ACTION_STATUS_UNKNOWN_ACTION',
            message: 'Unknown demo action'
          };
        }
    }

    const message = holdMs && holdMs > 0 ? `Demo held ${holdMs}ms` : 'Demo OK';
    return {
      actionName,
      status: 'TRIGGER_GAME_ACTION_STATUS_OK',
      message
    };
  }

  nextFrame() {
    const seq = ++this.sequence;
    const now = Date.now();
    const t = seq * 0.05;

    const isSpaceship = this.vehicleType === 'VEHICLE_TYPE_SPACESHIP';
    const isEva = this.locomotion === 'ACTOR_LOCOMOTION_STATE_EVA';
    const isMining = this.operatorMode === 'ACTOR_OPERATOR_MODE_MINING';
    const isSalvage = this.operatorMode === 'ACTOR_OPERATOR_MODE_SALVAGE';

    let baseSpeed = 210;
    if (this.vehicleType === 'VEHICLE_TYPE_GROUND') baseSpeed = 22;
    else if (this.vehicleType === 'VEHICLE_TYPE_GRAVLEV') baseSpeed = 48;
    else if (this.masterMode === 'VEHICLE_MASTER_MODE_NAVIGATION') baseSpeed = 940;
    else if (this.masterMode === 'VEHICLE_MASTER_MODE_STEALTH') baseSpeed = 145;
    else if (isMining) baseSpeed = 5.2;
    else if (isSalvage) baseSpeed = 3.8;

    const speedAmp = (isMining || isSalvage) ? 1.6 : (isSpaceship ? 55 : 8);
    const speed = Math.max(0, baseSpeed + speedAmp * Math.sin(t * 0.55));
    const heading = (((t * 8.0) % 360.0) + 360.0) % 360.0;

    let altitude;
    if (this.vehicleType === 'VEHICLE_TYPE_GROUND') altitude = 142;
    else if (isMining) altitude = 680 + 4 * Math.sin(t * 0.3);
    else altitude = Math.max(120, 4250 + 420 * Math.sin(t * 0.22));

    let radarAlt;
    if (this.vehicleType === 'VEHICLE_TYPE_GROUND') radarAlt = 0.5;
    else if (this.vehicleType === 'VEHICLE_TYPE_GRAVLEV') radarAlt = 2.1;
    else if (isMining) radarAlt = Math.max(8, 22 + 2.5 * Math.sin(t * 0.4));
    else if (isSalvage) radarAlt = Math.max(10, 34 + 3.0 * Math.cos(t * 0.35));
    else radarAlt = Math.max(18, altitude - 3850);

    let vsi;
    if (this.vehicleType === 'VEHICLE_TYPE_GROUND') vsi = 0;
    else if (isMining || isSalvage) vsi = 0.8 * Math.cos(t * 0.4);
    else vsi = 92 * Math.cos(t * 0.22);

    const gForce = isSpaceship ? (1.0 + 2.8 * Math.abs(Math.sin(t * 0.48))) : 1.0;
    if (gForce > this.peakG) this.peakG = gForce;

    const boostEngaged = isSpaceship && Math.sin(t * 0.65) > 0.55;
    const boostReserves = Math.min(1.0, Math.max(0.08, 0.62 + 0.34 * Math.cos(t * 0.32)));
    const boostCritical = boostReserves < 0.16;

    const h2Fuel = Math.min(1.0, Math.max(0.05, 0.86 - ((t * 0.0005) % 0.35)));
    const qtFuel = 0.74;

    const isGunner = this.crewRole === 'ACTOR_CREW_ROLE_GUNNER';
    const hitActive = isSpaceship && (this.operatorMode === 'ACTOR_OPERATOR_MODE_COMBAT' || isGunner) && (seq % 160) >= 10 && (seq % 160) <= 26;
    const missileWarn = isSpaceship &&
      (this.operatorMode === 'ACTOR_OPERATOR_MODE_COMBAT' || this.operatorMode === 'ACTOR_OPERATOR_MODE_MISSILE' || isGunner) &&
      (seq % 240) >= 60 && (seq % 240) <= 95;

    const shieldFront = this.powerShields
      ? Math.min(1.0, Math.max(0.15, 0.78 - (hitActive ? 0.28 : 0.06 * Math.abs(Math.sin(t)))))
      : 0;
    const shieldBack = this.powerShields ? 0.96 : 0;
    const shieldLeft = this.powerShields
      ? Math.min(1.0, Math.max(0.2, 0.84 - 0.12 * Math.abs(Math.cos(t * 0.4))))
      : 0;
    const shieldRight = this.powerShields ? 0.92 : 0;
    const shieldOverall = (shieldFront + shieldBack + shieldLeft + shieldRight) / 4;

    const qtPhase = t % 30.0;
    let quantumTravel;
    if (isSpaceship) {
      if (this.masterMode === 'VEHICLE_MASTER_MODE_NAVIGATION') {
        if (qtPhase < 10.0) {
          quantumTravel = {
            state: 'QUANTUM_TRAVEL_STATE_ALIGNING',
            spool_ratio: Math.min(1, Math.max(0, qtPhase / 10.0)),
            calibration_ratio: Math.min(1, Math.max(0, (qtPhase - 2.0) / 8.0)),
            destination: { id: 'microTech', display_name: 'New Babbage (microTech)' }
          };
        } else if (qtPhase < 24.0) {
          const progress = Math.min(1, Math.max(0, (qtPhase - 10.0) / 14.0));
          quantumTravel = {
            state: 'QUANTUM_TRAVEL_STATE_TRAVELING',
            spool_ratio: 1,
            calibration_ratio: 1,
            destination: { id: 'microTech', display_name: 'New Babbage (microTech)' },
            eta_seconds: (1 - progress) * 42,
            remaining_distance_m: (1 - progress) * 28400000000
          };
        } else {
          quantumTravel = {
            state: 'QUANTUM_TRAVEL_STATE_COOLDOWN',
            spool_ratio: 0,
            calibration_ratio: 0
          };
        }
      } else {
        quantumTravel = {
          state: 'QUANTUM_TRAVEL_STATE_IDLE',
          spool_ratio: 0,
          calibration_ratio: 0
        };
      }
    }

    const annunciators = {
      pwr: 'ANNUNCIATOR_STATE_NOMINAL',
      wpn: this.powerWeapons ? 'ANNUNCIATOR_STATE_NOMINAL' : 'ANNUNCIATOR_STATE_OFF',
      thr: !this.powerEngines
        ? 'ANNUNCIATOR_STATE_OFF'
        : (boostCritical ? 'ANNUNCIATOR_STATE_MINOR_FLASHING' : 'ANNUNCIATOR_STATE_NOMINAL'),
      shld: !this.powerShields
        ? 'ANNUNCIATOR_STATE_OFF'
        : (shieldFront < 0.6 ? 'ANNUNCIATOR_STATE_MINOR_ON' : 'ANNUNCIATOR_STATE_NOMINAL'),
      cool: 'ANNUNCIATOR_STATE_NOMINAL',
      qdrv: (isSpaceship && this.masterMode === 'VEHICLE_MASTER_MODE_NAVIGATION')
        ? 'ANNUNCIATOR_STATE_NOMINAL'
        : 'ANNUNCIATOR_STATE_OFF',
      radr: !this.powerSensors
        ? 'ANNUNCIATOR_STATE_OFF'
        : ((now < this.pendingPingUntilMs || this.operatorMode === 'ACTOR_OPERATOR_MODE_SCANNING')
          ? 'ANNUNCIATOR_STATE_MINOR_FLASHING'
          : 'ANNUNCIATOR_STATE_NOMINAL'),
      prox: (isSpaceship && radarAlt < 80) ? 'ANNUNCIATOR_STATE_MINOR_FLASHING' : 'ANNUNCIATOR_STATE_NOMINAL',
      hit: hitActive ? 'ANNUNCIATOR_STATE_MAJOR_FLASHING' : 'ANNUNCIATOR_STATE_NOMINAL',
      misl: missileWarn ? 'ANNUNCIATOR_STATE_MAJOR_FLASHING' : 'ANNUNCIATOR_STATE_NOMINAL'
    };

    const flightState = {
      is_landed: this.vehicleType === 'VEHICLE_TYPE_GROUND'
    };
    if (isSpaceship) {
      flightState.gear = this.gearDeployed
        ? 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED'
        : 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED';
      flightState.vtol = this.vtolDeployed
        ? 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED'
        : 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED';
    }

    const avail = (enabled, active) => ({ enabled, active });
    const flightSettings = {
      ifcs_coupled: avail(true, this.coupled),
      ifcs_esp: avail(true, this.esp),
      ifcs_gravity_compensation: avail(true, true),
      ifcs_g_safe: avail(true, this.gSafe),
      ifcs_cruise_mode: avail(true, this.cruiseMode),
      ifcs_speed_limiter: avail(true, this.speedLimiter),
      ifcs_proximity_assist: avail(true, true),
      ifcs_stability: avail(true, true),
      ifcs_core: avail(true, true),
      ifcs_wind_compensation: avail(true, true),
      advanced_hud_enabled_nav: true,
      advanced_hud_enabled_scm: true,
      advanced_hud_labels: true,
      flight_light_amplification: this.nvgEnabled
    };

    const instruments = {
      speed,
      hydrogen_fuel: h2Fuel,
      g_meter: { current: gForce, max: this.peakG },
      boost: {
        engaged: boostEngaged,
        output: boostEngaged ? 0.85 : 0,
        reserves: boostReserves,
        critical: boostCritical
      },
      altitude,
      radar_altitude: radarAlt,
      vertical_speed_indicator: vsi,
      atmospheric_density: this.masterMode === 'VEHICLE_MASTER_MODE_NAVIGATION' ? 0.0 : 0.68,
      heading
    };
    if (isSpaceship) instruments.quantum_fuel = qtFuel;

    const vehicleState = {
      name: this.vehicleName,
      class_name: this.vehicleClassName,
      manufacturer: this.vehicleManufacturer,
      type: this.vehicleType,
      lights_enabled: this.lightsOn,
      doors: {
        open_state: this.doorsOpen ? 'DOOR_OPEN_STATE_OPENED' : 'DOOR_OPEN_STATE_CLOSED',
        lock_state: this.doorsLocked ? 'DOOR_LOCK_STATE_LOCKED' : 'DOOR_LOCK_STATE_UNLOCKED'
      },
      annunciators,
      flight: {
        state: flightState,
        settings: flightSettings,
        instruments
      },
      power: {
        powerplants: true,
        engines: this.powerEngines,
        weapons: this.powerWeapons,
        coolers: true,
        life_support: true,
        gravity_generators: isSpaceship,
        sensors: this.powerSensors,
        shield_generators: this.powerShields,
        shield_emitters: this.powerShields
      },
      shields: {
        level: shieldOverall,
        faces: [shieldFront, shieldBack, shieldLeft, shieldRight]
      },
      health: 0.94
    };

    if (this.masterMode !== 'VEHICLE_MASTER_MODE_UNSPECIFIED') {
      vehicleState.master_mode = { mode: this.masterMode, spooled: true };
    }
    if (isSpaceship && quantumTravel) {
      vehicleState.quantum_travel = quantumTravel;
    }

    const wpnReady = this.powerWeapons && this.masterMode !== 'VEHICLE_MASTER_MODE_NAVIGATION';
    const weaponsFrame = {
      settings: {
        staggered_fire: this.staggeredFire,
        use_lag_pips: isGunner,
        use_single_pips: true,
        use_fading_pips: isGunner,
        precision_lines: isGunner,
        gimbals_locked: this.gimbalsLocked
      },
      preset_index: 0,
      preset_name: isGunner
        ? 'TOP TURRET'
        : (this.operatorMode === 'ACTOR_OPERATOR_MODE_MISSILE' ? 'MISSILE RACK' : 'ALL WEAPONS'),
      weapons: isGunner
        ? [
            { name: 'AD5B Ballistic Gatling (L)', is_powered: this.powerWeapons, ready_to_fire: wpnReady, contained_in_preset: true },
            { name: 'AD5B Ballistic Gatling (R)', is_powered: this.powerWeapons, ready_to_fire: wpnReady, contained_in_preset: true }
          ]
        : [
            { name: 'CF-337 Panther Repeater (L)', is_powered: this.powerWeapons, ready_to_fire: wpnReady, contained_in_preset: true },
            { name: 'CF-337 Panther Repeater (R)', is_powered: this.powerWeapons, ready_to_fire: wpnReady, contained_in_preset: true },
            { name: 'CF-227 Badger Turret (L)', is_powered: this.powerWeapons, ready_to_fire: wpnReady, contained_in_preset: true },
            { name: 'CF-227 Badger Turret (R)', is_powered: this.powerWeapons, ready_to_fire: wpnReady, contained_in_preset: true }
          ],
      countermeasures: [
        { type: 'COUNTERMEASURE_TYPE_DECOY', amount: this.decoyCount },
        { type: 'COUNTERMEASURE_TYPE_NOISE', amount: this.noiseCount }
      ]
    };

    const trackedContract = { revision: 1 };
    if (seq === 1 || seq % 100 === 0) {
      trackedContract.details = {
        contract_id: 'bounty_hrt_stanton',
        title: 'High Risk Target: Stanton Patrol',
        giver_name: 'Bounty Hunters Guild',
        current_objective: { text: 'Neutralize target near Yela Asteroid Belt (2/3)' },
        objectives_completed: 2,
        objectives_total: 3,
        ends_at_unix_ms: this.contractDeadlineMs
      };
    }

    const actorState = {
      locomotion: this.locomotion,
      crew_role: this.crewRole,
      seat_name: this.seatName,
      uec_balance: 2485900,
      location: {
        hierarchy: [
          { id: 'stanton', display_name: 'Stanton' },
          { id: 'crusader', display_name: 'Crusader' },
          { id: 'yela', display_name: isEva ? 'Yela Belt (EVA)' : 'Yela' }
        ],
        jurisdiction: { id: 'crusader_sec', display_name: 'Crusader Security' },
        armistice_zone: false
      },
      tracked_contract: trackedContract,
      crime_stat: 0,
      player_name: 'PLAYER'
    };

    if (this.locomotion === 'ACTOR_LOCOMOTION_STATE_SEATED' &&
        this.operatorMode !== 'ACTOR_OPERATOR_MODE_UNSPECIFIED') {
      actorState.operator_mode = this.operatorMode;
    }

    const actorFrame = {
      vitals: {
        health: { current: 98, max: 100 },
        oxygen: { current: isEva ? 82 : 99, max: 100 },
        hunger: { current: 84, max: 100 },
        thirst: { current: 76, max: 100 },
        body_temperature: { current: 36.9, max: 40 },
        heart_rate: Math.min(145, 72 + gForce * 11),
        gravity: (isEva || isSalvage) ? 0.0 : (isMining ? 0.35 : 1.0),
        pressure: isEva ? 0.0 : 1.0,
        intoxication_level: 0
      },
      environment: {
        external_temperature: isEva ? -195.4 : -42.5,
        ambient_radiation_rate: isEva ? 0.18 : 0.02,
        breathable_atmosphere: !isEva
      },
      state: actorState
    };

    const gameFrame = {
      state: 'GAME_STATE_IN_GAME',
      menu_open: false,
      game_mode: 'SC_Default',
      debug: {
        fps: 58.4 + 4.2 * Math.sin(t * 0.7),
        frame_time_ms: 16.9,
        main_thread_ms: 11.4,
        render_thread_ms: 9.2,
        gpu_ms: 14.1,
        vram: { used_mb: 9420, budget_mb: 12288 },
        network: {
          ping_ms: 28.5,
          packet_loss_percent: 0.0,
          bits_per_second_in: 412000,
          bits_per_second_out: 64000
        },
        server: {
          fps: 24.6,
          min_frame_time_ms: 32,
          max_frame_time_ms: 54,
          hitch_count: 0
        },
        shard_name: 'usa-east-042'
      }
    };

    const response = {
      header: { sequence: seq, game_time_unix_ms: now },
      game: gameFrame,
      actor: actorFrame
    };

    if (this.locomotion === 'ACTOR_LOCOMOTION_STATE_SEATED') {
      response.vehicle = { state: vehicleState };
      response.weapons = weaponsFrame;
      if (this.operatorMode === 'ACTOR_OPERATOR_MODE_TURRET' || isGunner) {
        response.turret = { light_amplification: this.nvgEnabled };
      }
    }

    if (now < this.pendingGunfireUntilMs) {
      response.force_feedback = { gunfire: 0.75, stick_shaker: 0 };
    }

    if (this.pendingEvent) {
      response.events = { events: [{ type: this.pendingEvent }] };
      this.pendingEvent = null;
    }

    return response;
  }
}

module.exports = { DemoTelemetrySimulator };
