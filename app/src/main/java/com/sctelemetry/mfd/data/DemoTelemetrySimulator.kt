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
 * so the Galaxy Tab A dashboard and action buttons can be tested without running Star Citizen.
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
    @Volatile private var masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM
    @Volatile private var powerWeapons = true
    @Volatile private var powerShields = true
    @Volatile private var powerEngines = true
    @Volatile private var decoyCount = 36
    @Volatile private var noiseCount = 6
    @Volatile private var peakG = 2.4f
    @Volatile private var pendingPingUntilMs = 0L
    @Volatile private var lastEventSeq = -1L
    @Volatile private var locomotion = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED
    @Volatile private var crewRole = ActorCrewRole.ACTOR_CREW_ROLE_PILOT
    @Volatile private var seatName = "Pilot Seat"

    fun listActions(): List<TriggerableAction> = listOf(
        action("v_toggle_landing_system", "Flight", false),
        action("v_toggle_vtol", "Flight", false),
        action("v_ifcs_toggle_vector_decoupling", "Flight", false),
        action("v_ifcs_toggle_cruise_control", "Flight", false),
        action("v_ifcs_toggle_speed_limiter", "Flight", false),
        action("v_ifcs_toggle_gforce_safety", "Flight", false),
        action("v_ifcs_reset_gmeter_max", "Flight", false),
        action("v_lights", "Ship Systems", false),
        action("v_doors_toggle_all", "Ship Systems", false),
        action("v_doors_toggle_lock_all", "Ship Systems", false),
        action("v_master_mode_set_scm", "Master Modes", false),
        action("v_master_mode_set_nav", "Master Modes", false),
        action("v_master_mode_set_stealth", "Master Modes", false),
        action("v_power_toggle_weapons", "Power", false),
        action("v_power_toggle_shields", "Power", false),
        action("v_power_toggle_thrusters", "Power", false),
        action("v_weapon_countermeasure_decoy_launch", "Combat", false),
        action("v_weapon_countermeasure_noise_launch", "Combat", false),
        action("v_invoke_ping", "Scanning", true),
        action("demo_seat_pilot", "Demo Seat / Auto Test", false),
        action("demo_seat_copilot", "Demo Seat / Auto Test", false),
        action("demo_on_foot", "Demo Seat / Auto Test", false)
    )

    fun triggerAction(actionName: String, holdMs: Int?): ActionTriggerResult {
        when (actionName) {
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
            "v_master_mode_set_scm" -> masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM
            "v_master_mode_set_nav" -> masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION
            "v_master_mode_set_stealth" -> masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_STEALTH
            "v_power_toggle_weapons" -> powerWeapons = !powerWeapons
            "v_power_toggle_shields" -> powerShields = !powerShields
            "v_power_toggle_thrusters" -> powerEngines = !powerEngines
            "v_weapon_countermeasure_decoy_launch" -> if (decoyCount > 0) decoyCount--
            "v_weapon_countermeasure_noise_launch" -> if (noiseCount > 0) noiseCount--
            "v_invoke_ping" -> pendingPingUntilMs = System.currentTimeMillis() + (holdMs ?: 400)
            "demo_seat_pilot" -> {
                locomotion = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED
                crewRole = ActorCrewRole.ACTOR_CREW_ROLE_PILOT
                seatName = "Pilot Seat"
            }
            "demo_seat_copilot" -> {
                locomotion = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED
                crewRole = ActorCrewRole.ACTOR_CREW_ROLE_CREW
                seatName = "Co-Pilot Bridge Seat"
            }
            "demo_on_foot" -> {
                locomotion = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT
                crewRole = ActorCrewRole.ACTOR_CREW_ROLE_UNSPECIFIED
                seatName = ""
            }
            else -> return ActionTriggerResult(
                actionName,
                TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_UNKNOWN_ACTION,
                "Unknown demo action"
            )
        }
        val msg = if (holdMs != null && holdMs > 0) "Demo held ${holdMs}ms" else "Demo OK"
        return ActionTriggerResult(actionName, TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, msg)
    }

    fun nextFrame(): TelemetryStreamResponse {
        val seq = ++sequence
        val now = System.currentTimeMillis()
        val t = seq * 0.05 // 20 Hz simulated seconds

        val baseSpeed = when (masterMode) {
            VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION -> 940f
            VehicleMasterMode.VEHICLE_MASTER_MODE_STEALTH -> 145f
            else -> 210f
        }
        val speed = (baseSpeed + 55f * sin(t * 0.55).toFloat()).coerceAtLeast(0f)
        val heading = (((t * 8.0) % 360.0) + 360.0).toFloat() % 360f
        val altitude = (4250f + 420f * sin(t * 0.22).toFloat()).coerceAtLeast(120f)
        val radarAlt = (altitude - 3850f).coerceAtLeast(18f)
        val vsi = (92f * cos(t * 0.22)).toFloat()
        val gForce = (1.0f + 2.8f * abs(sin(t * 0.48)).toFloat())
        if (gForce > peakG) peakG = gForce

        val boostEngaged = sin(t * 0.65) > 0.55
        val boostReserves = (0.62f + 0.34f * cos(t * 0.32).toFloat()).coerceIn(0.08f, 1.0f)
        val boostCritical = boostReserves < 0.16f

        val h2Fuel = (0.86f - ((t * 0.0005).toFloat() % 0.35f)).coerceIn(0.05f, 1f)
        val qtFuel = 0.74f

        // Simulate 4-quadrant shields with periodic front/left skirmish hits
        val hitActive = (seq % 160) in 10..26
        val missileWarn = (seq % 240) in 60..95
        val shieldFront = if (powerShields) (0.78f - if (hitActive) 0.28f else 0.06f * abs(sin(t)).toFloat()).coerceIn(0.15f, 1f) else 0f
        val shieldBack = if (powerShields) 0.96f else 0f
        val shieldLeft = if (powerShields) (0.84f - 0.12f * abs(cos(t * 0.4)).toFloat()).coerceIn(0.2f, 1f) else 0f
        val shieldRight = if (powerShields) 0.92f else 0f
        val shieldOverall = (shieldFront + shieldBack + shieldLeft + shieldRight) / 4f

        // Quantum cycle when in NAV mode
        val qtPhase = (t % 30.0)
        val qtBuilder = VehicleQuantumTravel.newBuilder()
        if (masterMode == VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION) {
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
            .setQdrv(if (masterMode == VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL else VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_OFF)
            .setRadr(if (now < pendingPingUntilMs) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MINOR_FLASHING else VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL)
            .setProx(if (radarAlt < 80f) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MINOR_FLASHING else VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL)
            .setHit(if (hitActive) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MAJOR_FLASHING else VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL)
            .setMisl(if (missileWarn) VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MAJOR_FLASHING else VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL)
            .build()

        val flightState = VehicleFlightState.newBuilder()
            .setIsLanded(false)
            .setGear(if (gearDeployed) VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED else VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED)
            .setVtol(if (vtolDeployed) VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED else VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED)
            .build()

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
            .build()

        val instruments = VehicleFlightInstruments.newBuilder()
            .setSpeed(speed)
            .setHydrogenFuel(h2Fuel)
            .setQuantumFuel(qtFuel)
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
            .setAtmosphericDensity(0.68f)
            .setHeading(heading)
            .build()

        val vehicleState = VehicleState.newBuilder()
            .setName("Anvil F7C-M Super Hornet Mk II")
            .setClassName("ANVL_Hornet_F7CM_Mk2")
            .setManufacturer("Anvil Aerospace")
            .setType(VehicleType.VEHICLE_TYPE_SPACESHIP)
            .setLightsEnabled(lightsOn)
            .setDoors(
                VehicleDoorState.newBuilder()
                    .setOpenState(if (doorsOpen) VehicleDoorState.DoorOpenState.DOOR_OPEN_STATE_OPENED else VehicleDoorState.DoorOpenState.DOOR_OPEN_STATE_CLOSED)
                    .setLockState(if (doorsLocked) VehicleDoorState.DoorLockState.DOOR_LOCK_STATE_LOCKED else VehicleDoorState.DoorLockState.DOOR_LOCK_STATE_UNLOCKED)
            )
            .setAnnunciators(annunciators)
            .setFlight(
                VehicleFlight.newBuilder()
                    .setState(flightState)
                    .setSettings(flightSettings)
                    .setInstruments(instruments)
            )
            .setPower(
                VehiclePowerState.newBuilder()
                    .setPowerplants(true)
                    .setEngines(powerEngines)
                    .setWeapons(powerWeapons)
                    .setCoolers(true)
                    .setLifeSupport(true)
                    .setGravityGenerators(true)
                    .setSensors(true)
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
            .setMasterMode(
                VehicleMasterModeState.newBuilder()
                    .setMode(masterMode)
                    .setSpooled(true)
            )
            .setQuantumTravel(qtBuilder)
            .build()

        val weaponsFrame = WeaponsFrame.newBuilder()
            .setSettings(
                WeaponsSettings.newBuilder()
                    .setStaggeredFire(false)
                    .setUseLagPips(false)
                    .setUseSinglePips(true)
                    .setGimbalsLocked(false)
            )
            .setPresetIndex(0)
            .setPresetName("ALL WEAPONS")
            .addWeapons(weapon("CF-337 Panther Repeater (L)", powerWeapons, powerWeapons && masterMode == VehicleMasterMode.VEHICLE_MASTER_MODE_SCM, true))
            .addWeapons(weapon("CF-337 Panther Repeater (R)", powerWeapons, powerWeapons && masterMode == VehicleMasterMode.VEHICLE_MASTER_MODE_SCM, true))
            .addWeapons(weapon("CF-227 Badger Turret (L)", powerWeapons, powerWeapons && masterMode == VehicleMasterMode.VEHICLE_MASTER_MODE_SCM, true))
            .addWeapons(weapon("CF-227 Badger Turret (R)", powerWeapons, powerWeapons && masterMode == VehicleMasterMode.VEHICLE_MASTER_MODE_SCM, true))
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
            .build()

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
                .build()
        }

        val actorFrame = ActorFrame.newBuilder()
            .setVitals(
                ActorVitals.newBuilder()
                    .setHealth(gauge(98f, 100f))
                    .setOxygen(gauge(99f, 100f))
                    .setHunger(gauge(84f, 100f))
                    .setThirst(gauge(76f, 100f))
                    .setBodyTemperature(gauge(36.9f, 40f))
                    .setHeartRate((72f + gForce * 11f).coerceAtMost(145f))
                    .setGravity(1.0f)
                    .setPressure(1.0f)
                    .setIntoxicationLevel(0)
            )
            .setEnvironment(
                ActorEnvironment.newBuilder()
                    .setExternalTemperature(-42.5f)
                    .setAmbientRadiationRate(0.02f)
                    .setBreathableAtmosphere(true)
            )
            .setState(
                ActorState.newBuilder()
                    .setLocomotion(locomotion)
                    .setCrewRole(crewRole)
                    .setSeatName(seatName)
                    .setUecBalance(2_485_900L)
                    .setOperatorMode(
                        if (masterMode == VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION)
                            ActorOperatorMode.ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION
                        else
                            ActorOperatorMode.ACTOR_OPERATOR_MODE_COMBAT
                    )
                    .setLocation(
                        ActorLocation.newBuilder()
                            .addHierarchy(LocationName.newBuilder().setId("stanton").setDisplayName("Stanton"))
                            .addHierarchy(LocationName.newBuilder().setId("crusader").setDisplayName("Crusader"))
                            .addHierarchy(LocationName.newBuilder().setId("yela").setDisplayName("Yela"))
                            .setJurisdiction(LocationName.newBuilder().setId("crusader_sec").setDisplayName("Crusader Security"))
                            .setArmisticeZone(false)
                    )
                    .setTrackedContract(contractBuilder)
                    .setCrimeStat(0)
                    .setPlayerName("DEMO_PILOT")
            )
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
            builder.setVehicle(VehicleFrame.newBuilder().setState(vehicleState))
            builder.setWeapons(weaponsFrame)
        }

        if (seq == 1L && lastEventSeq != seq) {
            lastEventSeq = seq
            builder.setEvents(
                EventsFrame.newBuilder()
                    .addEvents(GameEvent.newBuilder().setType(GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_ENTER_SEAT))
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
