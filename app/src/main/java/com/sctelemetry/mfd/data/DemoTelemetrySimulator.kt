package com.sctelemetry.mfd.data

import sc.game.telemetry.v1.Api.TelemetryStreamResponse
import sc.game.telemetry.v1.Api.TriggerGameActionStatus
import sc.game.telemetry.v1.Api.TriggerableAction
import sc.game.telemetry.v1.Types.ActorContract
import sc.game.telemetry.v1.Types.ActorCrewRole
import sc.game.telemetry.v1.Types.ActorEnvironment
import sc.game.telemetry.v1.Types.ActorFrame
import sc.game.telemetry.v1.Types.ActorLocation
import sc.game.telemetry.v1.Types.ActorLocomotionState
import sc.game.telemetry.v1.Types.ActorOperatorMode
import sc.game.telemetry.v1.Types.ActorState
import sc.game.telemetry.v1.Types.ActorVitals
import sc.game.telemetry.v1.Types.Availability
import sc.game.telemetry.v1.Types.ContractDetails
import sc.game.telemetry.v1.Types.ContractObjective
import sc.game.telemetry.v1.Types.Countermeasures
import sc.game.telemetry.v1.Types.EventsFrame
import sc.game.telemetry.v1.Types.ForceFeedbackFrame
import sc.game.telemetry.v1.Types.FrameHeader
import sc.game.telemetry.v1.Types.GameDebugInfo
import sc.game.telemetry.v1.Types.GameEvent
import sc.game.telemetry.v1.Types.GameFrame
import sc.game.telemetry.v1.Types.GameState
import sc.game.telemetry.v1.Types.Gauge
import sc.game.telemetry.v1.Types.LocationName
import sc.game.telemetry.v1.Types.NetworkStats
import sc.game.telemetry.v1.Types.QuantumTravelState
import sc.game.telemetry.v1.Types.ServerPerformance
import sc.game.telemetry.v1.Types.TurretFrame
import sc.game.telemetry.v1.Types.VehicleAnnunciator
import sc.game.telemetry.v1.Types.VehicleComponentDeploymentState
import sc.game.telemetry.v1.Types.VehicleDoorState
import sc.game.telemetry.v1.Types.VehicleFlight
import sc.game.telemetry.v1.Types.VehicleFlightInstruments
import sc.game.telemetry.v1.Types.VehicleFlightSettings
import sc.game.telemetry.v1.Types.VehicleFlightState
import sc.game.telemetry.v1.Types.VehicleFrame
import sc.game.telemetry.v1.Types.VehicleMasterMode
import sc.game.telemetry.v1.Types.VehicleMasterModeState
import sc.game.telemetry.v1.Types.VehiclePowerState
import sc.game.telemetry.v1.Types.VehicleQuantumTravel
import sc.game.telemetry.v1.Types.VehicleShields
import sc.game.telemetry.v1.Types.VehicleState
import sc.game.telemetry.v1.Types.VehicleThrusterBoost
import sc.game.telemetry.v1.Types.VehicleType
import sc.game.telemetry.v1.Types.VideoMemory
import sc.game.telemetry.v1.Types.WeaponState
import sc.game.telemetry.v1.Types.WeaponsFrame
import sc.game.telemetry.v1.Types.WeaponsSettings
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/**
 * Interactive local telemetry simulator that emits realistic 20Hz sc.game.telemetry.v1 frames
 * across all vehicle/operator/on-foot/EVA situations so the Galaxy Tab A dashboard and
 * Controls deck can be tested thoroughly without running Star Citizen.
 */
class DemoTelemetrySimulator {
    @Volatile private var sequence = 0L
    @Volatile private var gearDeployed = false
    @Volatile private var vtolDeployed = false
    @Volatile private var lightsOn = true
    @Volatile private var doorsLocked = true
    @Volatile private var doorsOpen = false
    @Volatile private var coupled = true
    @Volatile private var cruiseMode = false
    @Volatile private var speedLimiter = true
    @Volatile private var gSafe = true
    @Volatile private var esp = true
    @Volatile private var nvgEnabled = false
    @Volatile private var staggeredFire = false
    @Volatile private var gimbalsLocked = false
    @Volatile private var masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM
    @Volatile private var operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_COMBAT
    @Volatile private var vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP
    @Volatile private var vehicleName = "Anvil F7C-M Super Hornet Mk II"
    @Volatile private var vehicleClassName = "ANVL_Hornet_F7CM_Mk2"
    @Volatile private var vehicleManufacturer = "Anvil Aerospace"
    @Volatile private var powerWeapons = true
    @Volatile private var powerShields = true
    @Volatile private var powerEngines = true
    @Volatile private var powerSensors = true
    @Volatile private var decoyCount = 36
    @Volatile private var noiseCount = 6
    @Volatile private var peakG = 2.4f
    @Volatile private var pendingPingUntilMs = 0L
    @Volatile private var pendingGunfireUntilMs = 0L
    @Volatile private var pendingEvent: GameEvent.GameEventType? = GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_ENTER_SEAT
    @Volatile private var locomotion = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED
    @Volatile private var crewRole = ActorCrewRole.ACTOR_CREW_ROLE_PILOT
    @Volatile private var seatName = "Pilot Seat"
    @Volatile private var contractDeadlineMs = System.currentTimeMillis() + 24L * 60L * 1000L

    fun listActions(): List<TriggerableAction> = listOf(
        // Universal & On-Foot Player utilities
        action("visor_wipe", "player", false),
        action("pc_flashlight", "player", false),
        action("pc_toggle_helmet", "player", false),
        action("pc_mobiglas", "player", false),
        action("pc_medpen", "player", false),
        action("pc_interaction_mode", "player", false),
        action("pc_camera_toggle", "player", false),
        // On-Foot Combat
        action("pc_weapon_reload", "fps_combat", false),
        action("pc_weapon_firemode", "fps_combat", false),
        action("pc_weapon_underbarrel", "fps_combat", false),
        action("pc_throw_grenade", "fps_combat", false),
        action("pc_holster_weapon", "fps_combat", false),
        action("pc_toggle_prone", "fps_combat", false),
        // Flight & Navigation
        action("v_quantum_drive_engage", "Navigation", true),
        action("v_atc_request", "Flight", false),
        action("v_toggle_landing_system", "Flight", false),
        action("v_toggle_vtol", "Flight", false),
        action("v_ifcs_toggle_vector_decoupling", "Flight", false),
        action("v_ifcs_toggle_cruise_control", "Flight", false),
        action("v_ifcs_toggle_speed_limiter", "Flight", false),
        action("v_ifcs_toggle_gforce_safety", "Flight", false),
        action("v_ifcs_reset_gmeter_max", "Flight", false),
        // Ship Systems & Master Modes
        action("v_lights", "Ship Systems", false),
        action("v_doors_toggle_all", "Ship Systems", false),
        action("v_doors_toggle_lock_all", "Ship Systems", false),
        action("v_toggle_night_vision", "Ship Systems", false),
        action("v_master_mode_set_scm", "Master Modes", false),
        action("v_master_mode_set_nav", "Master Modes", false),
        action("v_master_mode_set_stealth", "Master Modes", false),
        // Power
        action("v_power_toggle_weapons", "Power", false),
        action("v_power_toggle_shields", "Power", false),
        action("v_power_toggle_thrusters", "Power", false),
        action("v_power_toggle_sensors", "Power", false),
        // Combat & Missiles
        action("v_weapon_countermeasure_decoy_launch", "Combat", false),
        action("v_weapon_countermeasure_noise_launch", "Combat", false),
        action("v_weapon_staggered_fire", "Combat", false),
        action("v_weapon_cycle_gimbal_mode", "Combat", false),
        action("v_missile_arm", "Missiles", false),
        action("v_missile_cycle", "Missiles", false),
        action("v_missile_salvo_increase", "Missiles", false),
        // Scanning
        action("v_invoke_ping", "Scanning", true),
        action("v_scanning_mode", "Scanning", false),
        // Mining
        action("v_mining_toggle_laser", "Mining", false),
        action("v_mining_switch_mode", "Mining", false),
        action("v_mining_module_1", "Mining", false),
        action("v_mining_module_2", "Mining", false),
        action("v_mining_jettison_cargo", "Mining", true),
        // Salvage
        action("v_salvage_toggle_beam", "Salvage", false),
        action("v_salvage_toggle_fracture", "Salvage", false),
        action("v_salvage_toggle_gimbal", "Salvage", false),
        action("v_salvage_cycle_modifiers", "Salvage", false),
        // Character Emotes (Tactical + Social + Expressions)
        action("emote_point", "player_emotes", false),
        action("emote_attention", "player_emotes", false),
        action("emote_salute", "player_emotes", false),
        action("emote_wait", "player_emotes", false),
        action("emote_forward", "player_emotes", false),
        action("emote_agree", "player_emotes", false),
        action("emote_disagree", "player_emotes", false),
        action("emote_threaten", "player_emotes", false),
        action("emote_wave", "player_emotes", false),
        action("emote_cheer", "player_emotes", false),
        action("emote_bow", "player_emotes", false),
        action("emote_clap", "player_emotes", false),
        action("emote_dance", "player_emotes", false),
        action("emote_sit", "player_emotes", false),
        action("emote_laugh", "player_emotes", false),
        action("emote_bored", "player_emotes", false),
        action("emote_gloat", "player_emotes", false),
        action("emote_rude", "player_emotes", false)
    )

    fun triggerAction(actionName: String, holdMs: Int?): ActionTriggerResult {
        when (actionName) {
            // Flight & Ship state toggles
            "v_toggle_landing_system" -> gearDeployed = !gearDeployed
            "v_toggle_vtol" -> vtolDeployed = !vtolDeployed
            "v_ifcs_toggle_vector_decoupling" -> coupled = !coupled
            "v_ifcs_toggle_cruise_control" -> cruiseMode = !cruiseMode
            "v_ifcs_toggle_speed_limiter" -> speedLimiter = !speedLimiter
            "v_ifcs_toggle_gforce_safety" -> gSafe = !gSafe
            "v_ifcs_reset_gmeter_max" -> peakG = 1.0f
            "v_lights" -> lightsOn = !lightsOn
            "v_doors_toggle_all" -> doorsOpen = !doorsOpen
            "v_doors_toggle_lock_all" -> doorsLocked = !doorsLocked
            "v_toggle_night_vision" -> nvgEnabled = !nvgEnabled
            "v_master_mode_set_scm" -> {
                masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM
                operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_COMBAT
            }
            "v_master_mode_set_nav" -> {
                masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION
                operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION
            }
            "v_master_mode_set_stealth" -> {
                masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_STEALTH
                operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_COMBAT
            }
            "v_power_toggle_weapons" -> powerWeapons = !powerWeapons
            "v_power_toggle_shields" -> powerShields = !powerShields
            "v_power_toggle_thrusters" -> powerEngines = !powerEngines
            "v_power_toggle_sensors" -> powerSensors = !powerSensors
            "v_weapon_countermeasure_decoy_launch" -> if (decoyCount > 0) decoyCount--
            "v_weapon_countermeasure_noise_launch" -> if (noiseCount > 0) noiseCount--
            "v_weapon_staggered_fire" -> staggeredFire = !staggeredFire
            "v_weapon_cycle_gimbal_mode" -> gimbalsLocked = !gimbalsLocked
            "v_invoke_ping" -> pendingPingUntilMs = System.currentTimeMillis() + (holdMs ?: 400)
            "v_scanning_mode" -> {
                operatorMode = if (operatorMode == ActorOperatorMode.ACTOR_OPERATOR_MODE_SCANNING) {
                    ActorOperatorMode.ACTOR_OPERATOR_MODE_COMBAT
                } else {
                    ActorOperatorMode.ACTOR_OPERATOR_MODE_SCANNING
                }
            }
            "v_missile_arm" -> {
                masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM
                operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_MISSILE
            }

            // Demo scenario switchers (for testing every situational screen easily)
            "demo_mode_scm" -> setShipScenario(
                name = "Anvil F7C-M Super Hornet Mk II",
                cls = "ANVL_Hornet_F7CM_Mk2",
                mfg = "Anvil Aerospace",
                mm = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM,
                op = ActorOperatorMode.ACTOR_OPERATOR_MODE_COMBAT
            )
            "demo_mode_nav" -> setShipScenario(
                name = "Anvil F7C-M Super Hornet Mk II",
                cls = "ANVL_Hornet_F7CM_Mk2",
                mfg = "Anvil Aerospace",
                mm = VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION,
                op = ActorOperatorMode.ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION
            )
            "demo_mode_missile" -> setShipScenario(
                name = "Anvil F7C-M Super Hornet Mk II",
                cls = "ANVL_Hornet_F7CM_Mk2",
                mfg = "Anvil Aerospace",
                mm = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM,
                op = ActorOperatorMode.ACTOR_OPERATOR_MODE_MISSILE
            )
            "demo_mode_scan" -> {
                setShipScenario(
                    name = "Anvil Terrapin",
                    cls = "ANVL_Terrapin",
                    mfg = "Anvil Aerospace",
                    mm = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM,
                    op = ActorOperatorMode.ACTOR_OPERATOR_MODE_SCANNING
                )
                vtolDeployed = false
                doorsOpen = false
                nvgEnabled = true
                lightsOn = true
                pendingPingUntilMs = System.currentTimeMillis() + 5_000L
            }
            "demo_mode_mining" -> {
                setShipScenario(
                    name = "MISC Prospector",
                    cls = "MISC_Prospector",
                    mfg = "Musashi Industrial & Starflight Concern",
                    mm = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM,
                    op = ActorOperatorMode.ACTOR_OPERATOR_MODE_MINING
                )
                vtolDeployed = true
                doorsOpen = false
                lightsOn = true
                coupled = true
            }
            "demo_mode_salvage" -> {
                setShipScenario(
                    name = "Drake Vulture",
                    cls = "DRAK_Vulture",
                    mfg = "Drake Interplanetary",
                    mm = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM,
                    op = ActorOperatorMode.ACTOR_OPERATOR_MODE_SALVAGE
                )
                vtolDeployed = false
                doorsOpen = true
                lightsOn = true
                coupled = true
            }
            "demo_mode_copilot" -> {
                locomotion = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED
                crewRole = ActorCrewRole.ACTOR_CREW_ROLE_CREW
                seatName = "Copilot Seat"
                vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP
                vehicleName = "RSI Constellation Andromeda"
                vehicleClassName = "RSI_Constellation_Andromeda"
                vehicleManufacturer = "Roberts Space Industries"
                masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM
                operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_MISSILE
                vtolDeployed = false
                doorsOpen = false
                doorsLocked = true
                lightsOn = true
                nvgEnabled = false
                pendingEvent = GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_ENTER_SEAT
            }
            "demo_mode_gunner" -> {
                locomotion = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED
                crewRole = ActorCrewRole.ACTOR_CREW_ROLE_GUNNER
                seatName = "Top Manned Turret"
                vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP
                vehicleName = "Aegis Redeemer"
                vehicleClassName = "AEGS_Redeemer"
                vehicleManufacturer = "Aegis Dynamics"
                masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM
                operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_TURRET
                vtolDeployed = false
                doorsOpen = false
                doorsLocked = true
                lightsOn = true
                nvgEnabled = true
                pendingEvent = GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_ENTER_SEAT
            }
            "demo_mode_ground" -> {
                locomotion = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED
                crewRole = ActorCrewRole.ACTOR_CREW_ROLE_PILOT
                seatName = "Driver Seat"
                vehicleType = VehicleType.VEHICLE_TYPE_GROUND
                vehicleName = "RSI Ursa Rover"
                vehicleClassName = "RSI_Ursa_Rover"
                vehicleManufacturer = "Roberts Space Industries"
                masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_UNSPECIFIED
                operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_FLIGHT
                pendingEvent = GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_ENTER_SEAT
            }
            "demo_mode_gravlev" -> {
                locomotion = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED
                crewRole = ActorCrewRole.ACTOR_CREW_ROLE_PILOT
                seatName = "Rider Seat"
                vehicleType = VehicleType.VEHICLE_TYPE_GRAVLEV
                vehicleName = "Drake Dragonfly Black"
                vehicleClassName = "DRAK_Dragonfly"
                vehicleManufacturer = "Drake Interplanetary"
                masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM
                operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_FLIGHT
                pendingEvent = GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_ENTER_SEAT
            }
            "demo_mode_on_foot" -> {
                locomotion = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT
                crewRole = ActorCrewRole.ACTOR_CREW_ROLE_UNSPECIFIED
                seatName = ""
                operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_UNSPECIFIED
                pendingEvent = GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT
            }
            "demo_mode_eva" -> {
                locomotion = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_EVA
                crewRole = ActorCrewRole.ACTOR_CREW_ROLE_UNSPECIFIED
                seatName = ""
                operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_UNSPECIFIED
                pendingEvent = GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT
            }
            "demo_gunfire_pulse" -> {
                if (locomotion == ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED) {
                    locomotion = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT
                    crewRole = ActorCrewRole.ACTOR_CREW_ROLE_UNSPECIFIED
                    seatName = ""
                }
                pendingGunfireUntilMs = System.currentTimeMillis() + 600L
            }

            // Valid simulated actions that don't mutate simulator physics directly
            "visor_wipe", "pc_flashlight", "pc_toggle_helmet", "pc_mobiglas", "pc_medpen",
            "pc_interaction_mode", "pc_camera_toggle", "pc_weapon_reload", "pc_weapon_firemode",
            "pc_weapon_underbarrel", "pc_throw_grenade", "pc_holster_weapon", "pc_toggle_prone",
            "v_quantum_drive_engage", "v_atc_request", "v_missile_cycle", "v_missile_salvo_increase",
            "v_mining_toggle_laser", "v_mining_switch_mode", "v_mining_module_1", "v_mining_module_2",
            "v_mining_jettison_cargo", "v_salvage_toggle_beam", "v_salvage_toggle_fracture",
            "v_salvage_toggle_gimbal", "v_salvage_cycle_modifiers" -> Unit

            else -> {
                if (!actionName.startsWith("emote_")) {
                    return ActionTriggerResult(
                        actionName,
                        TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_UNKNOWN_ACTION,
                        "Unknown demo action"
                    )
                }
            }
        }
        val msg = if (holdMs != null && holdMs > 0) "Demo held ${holdMs}ms" else "Demo OK"
        return ActionTriggerResult(actionName, TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, msg)
    }

    private fun setShipScenario(
        name: String,
        cls: String,
        mfg: String,
        mm: VehicleMasterMode,
        op: ActorOperatorMode
    ) {
        locomotion = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED
        crewRole = ActorCrewRole.ACTOR_CREW_ROLE_PILOT
        seatName = "Pilot Seat"
        vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP
        vehicleName = name
        vehicleClassName = cls
        vehicleManufacturer = mfg
        masterMode = mm
        operatorMode = op
        pendingEvent = GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_ENTER_SEAT
    }

    fun nextFrame(): TelemetryStreamResponse {
        val seq = ++sequence
        val now = System.currentTimeMillis()
        val t = seq * 0.05 // 20 Hz simulated seconds

        val isSpaceship = vehicleType == VehicleType.VEHICLE_TYPE_SPACESHIP
        val isEva = locomotion == ActorLocomotionState.ACTOR_LOCOMOTION_STATE_EVA
        val isMining = operatorMode == ActorOperatorMode.ACTOR_OPERATOR_MODE_MINING
        val isSalvage = operatorMode == ActorOperatorMode.ACTOR_OPERATOR_MODE_SALVAGE
        val baseSpeed = when {
            vehicleType == VehicleType.VEHICLE_TYPE_GROUND -> 22f
            vehicleType == VehicleType.VEHICLE_TYPE_GRAVLEV -> 48f
            masterMode == VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION -> 940f
            masterMode == VehicleMasterMode.VEHICLE_MASTER_MODE_STEALTH -> 145f
            isMining -> 5.2f
            isSalvage -> 3.8f
            else -> 210f
        }
        val speedAmp = when {
            isMining || isSalvage -> 1.6f
            isSpaceship -> 55f
            else -> 8f
        }
        val speed = (baseSpeed + speedAmp * sin(t * 0.55).toFloat()).coerceAtLeast(0f)
        val heading = (((t * 8.0) % 360.0) + 360.0).toFloat() % 360f
        val altitude = when {
            vehicleType == VehicleType.VEHICLE_TYPE_GROUND -> 142f
            isMining -> 680f + 4f * sin(t * 0.3).toFloat()
            else -> (4250f + 420f * sin(t * 0.22).toFloat()).coerceAtLeast(120f)
        }
        val radarAlt = when {
            vehicleType == VehicleType.VEHICLE_TYPE_GROUND -> 0.5f
            vehicleType == VehicleType.VEHICLE_TYPE_GRAVLEV -> 2.1f
            isMining -> (22f + 2.5f * sin(t * 0.4).toFloat()).coerceAtLeast(8f)
            isSalvage -> (34f + 3.0f * cos(t * 0.35).toFloat()).coerceAtLeast(10f)
            else -> (altitude - 3850f).coerceAtLeast(18f)
        }
        val vsi = when {
            vehicleType == VehicleType.VEHICLE_TYPE_GROUND -> 0f
            isMining || isSalvage -> (0.8f * cos(t * 0.4)).toFloat()
            else -> (92f * cos(t * 0.22)).toFloat()
        }
        val gForce = if (isSpaceship) (1.0f + 2.8f * abs(sin(t * 0.48)).toFloat()) else 1.0f
        if (gForce > peakG) peakG = gForce

        val boostEngaged = isSpaceship && sin(t * 0.65) > 0.55
        val boostReserves = (0.62f + 0.34f * cos(t * 0.32).toFloat()).coerceIn(0.08f, 1.0f)
        val boostCritical = boostReserves < 0.16f

        val h2Fuel = (0.86f - ((t * 0.0005).toFloat() % 0.35f)).coerceIn(0.05f, 1f)
        val qtFuel = 0.74f

        val hitActive = isSpaceship &&
            (operatorMode == ActorOperatorMode.ACTOR_OPERATOR_MODE_COMBAT || crewRole == ActorCrewRole.ACTOR_CREW_ROLE_GUNNER) &&
            (seq % 160) in 10..26
        val missileWarn = isSpaceship &&
            (operatorMode == ActorOperatorMode.ACTOR_OPERATOR_MODE_COMBAT ||
                operatorMode == ActorOperatorMode.ACTOR_OPERATOR_MODE_MISSILE ||
                crewRole == ActorCrewRole.ACTOR_CREW_ROLE_GUNNER) &&
            (seq % 240) in 60..95
        val shieldFront = if (powerShields) (0.78f - if (hitActive) 0.28f else 0.06f * abs(sin(t)).toFloat()).coerceIn(0.15f, 1f) else 0f
        val shieldBack = if (powerShields) 0.96f else 0f
        val shieldLeft = if (powerShields) (0.84f - 0.12f * abs(cos(t * 0.4)).toFloat()).coerceIn(0.2f, 1f) else 0f
        val shieldRight = if (powerShields) 0.92f else 0f
        val shieldOverall = (shieldFront + shieldBack + shieldLeft + shieldRight) / 4f

        // Quantum cycle when in NAV mode on spaceships
        val qtPhase = (t % 30.0)
        val qtBuilder = VehicleQuantumTravel.newBuilder()
        if (isSpaceship && masterMode == VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION) {
            when {
                qtPhase < 10.0 -> {
                    qtBuilder.state = QuantumTravelState.QUANTUM_TRAVEL_STATE_ALIGNING
                    qtBuilder.spoolRatio = (qtPhase / 10.0).toFloat().coerceIn(0f, 1f)
                    qtBuilder.calibrationRatio = ((qtPhase - 2.0) / 8.0).toFloat().coerceIn(0f, 1f)
                    qtBuilder.destination = LocationName.newBuilder().setId("microTech").setDisplayName("New Babbage (microTech)").build()
                }
                qtPhase < 24.0 -> {
                    val progress = ((qtPhase - 10.0) / 14.0).toFloat().coerceIn(0f, 1f)
                    qtBuilder.state = QuantumTravelState.QUANTUM_TRAVEL_STATE_TRAVELING
                    qtBuilder.spoolRatio = 1f
                    qtBuilder.calibrationRatio = 1f
                    qtBuilder.destination = LocationName.newBuilder().setId("microTech").setDisplayName("New Babbage (microTech)").build()
                    qtBuilder.etaSeconds = ((1f - progress) * 42f)
                    qtBuilder.remainingDistanceM = ((1.0 - progress) * 28_400_000_000.0)
                }
                else -> {
                    qtBuilder.state = QuantumTravelState.QUANTUM_TRAVEL_STATE_COOLDOWN
                    qtBuilder.spoolRatio = 0f
                    qtBuilder.calibrationRatio = 0f
                }
            }
        } else {
            qtBuilder.state = QuantumTravelState.QUANTUM_TRAVEL_STATE_IDLE
            qtBuilder.spoolRatio = 0f
            qtBuilder.calibrationRatio = 0f
        }

        val annunciators = VehicleAnnunciator.newBuilder()
            .setPwr(VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL)
            .setWpn(if (powerWeapons) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL else VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_OFF)
            .setThr(if (!powerEngines) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_OFF else if (boostCritical) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MINOR_FLASHING else VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL)
            .setShld(if (!powerShields) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_OFF else if (shieldFront < 0.6f) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MINOR_ON else VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL)
            .setCool(VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL)
            .setQdrv(if (isSpaceship && masterMode == VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL else VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_OFF)
            .setRadr(if (!powerSensors) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_OFF else if (now < pendingPingUntilMs || operatorMode == ActorOperatorMode.ACTOR_OPERATOR_MODE_SCANNING) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MINOR_FLASHING else VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL)
            .setProx(if (isSpaceship && radarAlt < 80f) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MINOR_FLASHING else VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL)
            .setHit(if (hitActive) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MAJOR_FLASHING else VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL)
            .setMisl(if (missileWarn) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MAJOR_FLASHING else VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL)
            .build()

        val flightStateBuilder = VehicleFlightState.newBuilder()
            .setIsLanded(vehicleType == VehicleType.VEHICLE_TYPE_GROUND)
        if (isSpaceship) {
            flightStateBuilder.setGear(if (gearDeployed) VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED else VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED)
            flightStateBuilder.setVtol(if (vtolDeployed) VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED else VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED)
        }

        val flightSettings = VehicleFlightSettings.newBuilder()
            .setIfcsCoupled(avail(true, coupled))
            .setIfcsEsp(avail(true, esp))
            .setIfcsGravityCompensation(avail(true, true))
            .setIfcsGSafe(avail(true, gSafe))
            .setIfcsCruiseMode(avail(true, cruiseMode))
            .setIfcsSpeedLimiter(avail(true, speedLimiter))
            .setIfcsProximityAssist(avail(true, true))
            .setIfcsStability(avail(true, true))
            .setIfcsCore(avail(true, true))
            .setIfcsWindCompensation(avail(true, true))
            .setAdvancedHudEnabledNav(true)
            .setAdvancedHudEnabledScm(true)
            .setFlightLightAmplification(nvgEnabled)
            .build()

        val instrumentsBuilder = VehicleFlightInstruments.newBuilder()
            .setSpeed(speed)
            .setHydrogenFuel(h2Fuel)
            .setGMeter(Gauge.newBuilder().setCurrent(gForce).setMax(peakG))
            .setBoost(
                VehicleThrusterBoost.newBuilder()
                    .setEngaged(boostEngaged)
                    .setOutput(if (boostEngaged) 0.85f else 0f)
                    .setReserves(boostReserves)
                    .setCritical(boostCritical)
            )
            .setAltitude(altitude)
            .setRadarAltitude(radarAlt)
            .setVerticalSpeedIndicator(vsi)
            .setAtmosphericDensity(if (masterMode == VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION) 0.0f else 0.68f)
            .setHeading(heading)
        if (isSpaceship) {
            instrumentsBuilder.setQuantumFuel(qtFuel)
        }

        val vehicleBuilder = VehicleState.newBuilder()
            .setName(vehicleName)
            .setClassName(vehicleClassName)
            .setManufacturer(vehicleManufacturer)
            .setType(vehicleType)
            .setLightsEnabled(lightsOn)
            .setDoors(
                VehicleDoorState.newBuilder()
                    .setOpenState(if (doorsOpen) VehicleDoorState.DoorOpenState.DOOR_OPEN_STATE_OPENED else VehicleDoorState.DoorOpenState.DOOR_OPEN_STATE_CLOSED)
                    .setLockState(if (doorsLocked) VehicleDoorState.DoorLockState.DOOR_LOCK_STATE_LOCKED else VehicleDoorState.DoorLockState.DOOR_LOCK_STATE_UNLOCKED)
            )
            .setAnnunciators(annunciators)
            .setFlight(
                VehicleFlight.newBuilder()
                    .setState(flightStateBuilder)
                    .setSettings(flightSettings)
                    .setInstruments(instrumentsBuilder)
            )
            .setPower(
                VehiclePowerState.newBuilder()
                    .setPowerplants(true)
                    .setEngines(powerEngines)
                    .setWeapons(powerWeapons)
                    .setCoolers(true)
                    .setLifeSupport(true)
                    .setGravityGenerators(isSpaceship)
                    .setSensors(powerSensors)
                    .setShieldGenerators(powerShields)
                    .setShieldEmitters(powerShields)
            )
            .setShields(
                VehicleShields.newBuilder()
                    .setLevel(shieldOverall)
                    .addFaces(shieldFront)
                    .addFaces(shieldBack)
                    .addFaces(shieldLeft)
                    .addFaces(shieldRight)
            )
            .setHealth(0.94f)

        if (masterMode != VehicleMasterMode.VEHICLE_MASTER_MODE_UNSPECIFIED) {
            vehicleBuilder.setMasterMode(
                VehicleMasterModeState.newBuilder()
                    .setMode(masterMode)
                    .setSpooled(true)
            )
        }
        if (isSpaceship) {
            vehicleBuilder.setQuantumTravel(qtBuilder)
        }

        val weaponsFrameBuilder = WeaponsFrame.newBuilder()
            .setSettings(
                WeaponsSettings.newBuilder()
                    .setStaggeredFire(staggeredFire)
                    .setUseLagPips(crewRole == ActorCrewRole.ACTOR_CREW_ROLE_GUNNER)
                    .setUseSinglePips(true)
                    .setUseFadingPips(crewRole == ActorCrewRole.ACTOR_CREW_ROLE_GUNNER)
                    .setPrecisionLines(crewRole == ActorCrewRole.ACTOR_CREW_ROLE_GUNNER)
                    .setGimbalsLocked(gimbalsLocked)
            )
            .setPresetIndex(0)
            .setPresetName(
                when {
                    crewRole == ActorCrewRole.ACTOR_CREW_ROLE_GUNNER -> "TOP TURRET"
                    operatorMode == ActorOperatorMode.ACTOR_OPERATOR_MODE_MISSILE -> "MISSILE RACK"
                    else -> "ALL WEAPONS"
                }
            )
            .addCountermeasures(
                Countermeasures.newBuilder()
                    .setType(Countermeasures.CountermeasureType.COUNTERMEASURE_TYPE_DECOY)
                    .setAmount(decoyCount)
            )
            .addCountermeasures(
                Countermeasures.newBuilder()
                    .setType(Countermeasures.CountermeasureType.COUNTERMEASURE_TYPE_NOISE)
                    .setAmount(noiseCount)
            )
        val wpnReady = powerWeapons && masterMode != VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION
        if (crewRole == ActorCrewRole.ACTOR_CREW_ROLE_GUNNER) {
            weaponsFrameBuilder
                .addWeapons(weapon("AD5B Ballistic Gatling (L)", powerWeapons, wpnReady, true))
                .addWeapons(weapon("AD5B Ballistic Gatling (R)", powerWeapons, wpnReady, true))
        } else {
            weaponsFrameBuilder
                .addWeapons(weapon("CF-337 Panther Repeater (L)", powerWeapons, wpnReady, true))
                .addWeapons(weapon("CF-337 Panther Repeater (R)", powerWeapons, wpnReady, true))
                .addWeapons(weapon("CF-227 Badger Turret (L)", powerWeapons, wpnReady, true))
                .addWeapons(weapon("CF-227 Badger Turret (R)", powerWeapons, wpnReady, true))
        }
        val weaponsFrame = weaponsFrameBuilder.build()

        val contractBuilder = ActorContract.newBuilder().setRevision(1)
        if (seq == 1L || seq % 100 == 0L) {
            contractBuilder.details = ContractDetails.newBuilder()
                .setContractId("bounty_hrt_stanton")
                .setTitle("High Risk Target: Stanton Patrol")
                .setGiverName("Bounty Hunters Guild")
                .setCurrentObjective(
                    ContractObjective.newBuilder()
                        .setText("Neutralize target near Yela Asteroid Belt (2/3)")
                )
                .setObjectivesCompleted(2)
                .setObjectivesTotal(3)
                .setEndsAtUnixMs(contractDeadlineMs)
                .build()
        }

        val actorStateBuilder = ActorState.newBuilder()
            .setLocomotion(locomotion)
            .setCrewRole(crewRole)
            .setSeatName(seatName)
            .setUecBalance(2_485_900L)
            .setLocation(
                ActorLocation.newBuilder()
                    .addHierarchy(LocationName.newBuilder().setId("stanton").setDisplayName("Stanton"))
                    .addHierarchy(LocationName.newBuilder().setId("crusader").setDisplayName("Crusader"))
                    .addHierarchy(LocationName.newBuilder().setId("yela").setDisplayName(if (isEva) "Yela Belt (EVA)" else "Yela"))
                    .setJurisdiction(LocationName.newBuilder().setId("crusader_sec").setDisplayName("Crusader Security"))
                    .setArmisticeZone(false)
            )
            .setTrackedContract(contractBuilder)
            .setCrimeStat(0)
            .setPlayerName("PLAYER")

        if (locomotion == ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED &&
            operatorMode != ActorOperatorMode.ACTOR_OPERATOR_MODE_UNSPECIFIED
        ) {
            actorStateBuilder.setOperatorMode(operatorMode)
        }

        val actorFrame = ActorFrame.newBuilder()
            .setVitals(
                ActorVitals.newBuilder()
                    .setHealth(gauge(98f, 100f))
                    .setOxygen(gauge(if (isEva) 82f else 99f, 100f))
                    .setHunger(gauge(84f, 100f))
                    .setThirst(gauge(76f, 100f))
                    .setBodyTemperature(gauge(36.9f, 40f))
                    .setHeartRate((72f + gForce * 11f).coerceAtMost(145f))
                    .setGravity(when {
                        isEva || isSalvage -> 0.0f
                        isMining -> 0.35f
                        else -> 1.0f
                    })
                    .setPressure(if (isEva) 0.0f else 1.0f)
                    .setIntoxicationLevel(0)
            )
            .setEnvironment(
                ActorEnvironment.newBuilder()
                    .setExternalTemperature(if (isEva) -195.4f else -42.5f)
                    .setAmbientRadiationRate(if (isEva) 0.18f else 0.02f)
                    .setBreathableAtmosphere(!isEva)
            )
            .setState(actorStateBuilder)
            .build()

        val gameFrame = GameFrame.newBuilder()
            .setState(GameState.GAME_STATE_IN_GAME)
            .setMenuOpen(false)
            .setGameMode("SC_Default")
            .setDebug(
                GameDebugInfo.newBuilder()
                    .setFps(58.4f + 4.2f * sin(t * 0.7).toFloat())
                    .setFrameTimeMs(16.9f)
                    .setMainThreadMs(11.4f)
                    .setRenderThreadMs(9.2f)
                    .setGpuMs(14.1f)
                    .setVram(VideoMemory.newBuilder().setUsedMb(9420).setBudgetMb(12288))
                    .setNetwork(
                        NetworkStats.newBuilder()
                            .setPingMs(28.5f)
                            .setPacketLossPercent(0.0f)
                            .setBitsPerSecondIn(412_000)
                            .setBitsPerSecondOut(64_000)
                    )
                    .setServer(
                        ServerPerformance.newBuilder()
                            .setFps(24.6f)
                            .setMinFrameTimeMs(32f)
                            .setMaxFrameTimeMs(54f)
                            .setHitchCount(0)
                    )
                    .setShardName("usa-east-042")
            )
            .build()

        val builder = TelemetryStreamResponse.newBuilder()
            .setHeader(FrameHeader.newBuilder().setSequence(seq).setGameTimeUnixMs(now))
            .setGame(gameFrame)
            .setActor(actorFrame)

        if (locomotion == ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED) {
            builder.setVehicle(VehicleFrame.newBuilder().setState(vehicleBuilder))
            builder.setWeapons(weaponsFrame)
            if (operatorMode == ActorOperatorMode.ACTOR_OPERATOR_MODE_TURRET ||
                crewRole == ActorCrewRole.ACTOR_CREW_ROLE_GUNNER
            ) {
                builder.setTurret(TurretFrame.newBuilder().setLightAmplification(nvgEnabled))
            }
        }

        if (now < pendingGunfireUntilMs) {
            builder.setForceFeedback(
                ForceFeedbackFrame.newBuilder()
                    .setGunfire(0.75f)
                    .setStickShaker(0f)
            )
        }

        val ev = pendingEvent
        if (ev != null) {
            pendingEvent = null
            builder.setEvents(
                EventsFrame.newBuilder()
                    .addEvents(GameEvent.newBuilder().setType(ev))
            )
        }

        return builder.build()
    }

    private fun action(name: String, category: String, holdable: Boolean): TriggerableAction =
        TriggerableAction.newBuilder()
            .setActionName(name)
            .setCategory(category)
            .setHoldable(holdable)
            .build()

    private fun avail(enabled: Boolean, active: Boolean): Availability =
        Availability.newBuilder().setEnabled(enabled).setActive(active).build()

    private fun gauge(current: Float, max: Float): Gauge =
        Gauge.newBuilder().setCurrent(current).setMax(max).build()

    private fun weapon(name: String, powered: Boolean, ready: Boolean, inPreset: Boolean): WeaponState =
        WeaponState.newBuilder()
            .setName(name)
            .setIsPowered(powered)
            .setReadyToFire(ready)
            .setContainedInPreset(inPreset)
            .build()
}
