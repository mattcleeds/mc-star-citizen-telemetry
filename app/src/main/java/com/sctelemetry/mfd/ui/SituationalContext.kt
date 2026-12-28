package com.sctelemetry.mfd.ui

import sc.game.telemetry.v1.Api.TelemetryStreamResponse
import sc.game.telemetry.v1.Types.ActorCrewRole
import sc.game.telemetry.v1.Types.ActorLocomotionState
import sc.game.telemetry.v1.Types.ActorOperatorMode
import sc.game.telemetry.v1.Types.VehicleMasterMode
import sc.game.telemetry.v1.Types.VehicleType
import java.util.Locale

enum class SeatRole {
    NONE,
    PILOT,
    COPILOT,
    GUNNER
}

enum class TopLeftPanelMode {
    VITALS,
    VEHICLE_MFD,
    COPILOT_MFD,
    GUNNER_MFD
}

enum class TopRightPanelMode {
    ON_FOOT_EXPANDED,
    VEHICLE_SCM_COMBAT,
    VEHICLE_MISSILE,
    VEHICLE_TURRET,
    VEHICLE_NAV_QUANTUM,
    VEHICLE_SCANNING,
    VEHICLE_MINING,
    VEHICLE_SALVAGE,
    VEHICLE_REFUEL,
    COPILOT_TACTICAL,
    GUNNER_DEFENSE
}

enum class ControlsSubPage {
    MAIN,
    EMOTES,
    ALL
}

enum class ControlsSituation {
    ON_FOOT_EXPLORE,
    ON_FOOT_COMBAT,
    VEHICLE_SCM_COMBAT,
    VEHICLE_MISSILE,
    VEHICLE_TURRET,
    VEHICLE_NAV,
    VEHICLE_SCANNING,
    VEHICLE_MINING,
    VEHICLE_SALVAGE,
    VEHICLE_REFUEL,
    VEHICLE_GROUND,
    VEHICLE_GRAVLEV
}

data class SituationalSnapshot(
    val topLeft: TopLeftPanelMode,
    val topRight: TopRightPanelMode,
    val controlsSituation: ControlsSituation,
    val isOnFootOrUnknown: Boolean,
    val vehicleType: VehicleType,
    val situationBadge: String,
    val seatRole: SeatRole = SeatRole.NONE
)

/**
 * Pure situational resolver mapping live Star Citizen telemetry frames into the
 * exact Top-Left MFD mode, Top-Right panel mode, and Controls MAIN context.
 *
 * Pilot seats adapt their Top-Right MFD panel by operator/master mode.
 * Copilot and Gunner seats use dedicated MFD screens that remain the same
 * across all operator modes.
 */
object SituationalContextResolver {

    const val GUNFIRE_COMBAT_THRESHOLD = 0.05f

    fun hasOnFootGunfire(frame: TelemetryStreamResponse?): Boolean {
        if (frame == null) return false
        if (isSeatedInVehicle(frame)) return false
        return frame.hasForceFeedback() && frame.forceFeedback.gunfire > GUNFIRE_COMBAT_THRESHOLD
    }

    fun isSeatedInVehicle(frame: TelemetryStreamResponse?): Boolean {
        if (frame == null) return false
        val hasVehicleOrTurret = (frame.hasVehicle() && frame.vehicle.hasState()) || frame.hasTurret()
        // During seat enter/exit animations (and non-vehicle seats like chairs/beds),
        // Star Citizen reports SEATED with no vehicle/turret attached (and a transient bogus operator_mode).
        // Keep On-Foot screens active until vehicle/turret telemetry is actually attached.
        if (!hasVehicleOrTurret) return false
        val actorState = if (frame.hasActor() && frame.actor.hasState()) frame.actor.state else null
        return when (actorState?.locomotion) {
            ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED -> true
            ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT,
            ActorLocomotionState.ACTOR_LOCOMOTION_STATE_EVA -> false
            else -> true
        }
    }

    fun resolveSeatRole(frame: TelemetryStreamResponse?): SeatRole {
        if (!isSeatedInVehicle(frame)) return SeatRole.NONE
        val actorState = if (frame != null && frame.hasActor() && frame.actor.hasState()) frame.actor.state else null
        return when (actorState?.crewRole) {
            ActorCrewRole.ACTOR_CREW_ROLE_PILOT -> SeatRole.PILOT
            ActorCrewRole.ACTOR_CREW_ROLE_GUNNER -> SeatRole.GUNNER
            ActorCrewRole.ACTOR_CREW_ROLE_CREW -> SeatRole.COPILOT
            else -> {
                val seat = actorState?.seatName?.lowercase(Locale.US).orEmpty()
                when {
                    seat.contains("gunner") || seat.contains("turret") -> SeatRole.GUNNER
                    seat.contains("copilot") || seat.contains("co-pilot") || seat.contains("co_pilot") ||
                        seat.contains("crew") || seat.contains("engineer") -> SeatRole.COPILOT
                    frame != null && frame.hasTurret() -> SeatRole.GUNNER
                    else -> SeatRole.PILOT
                }
            }
        }
    }

    fun resolve(frame: TelemetryStreamResponse?, onFootCombatActive: Boolean): SituationalSnapshot {
        val actorState = if (frame != null && frame.hasActor() && frame.actor.hasState()) frame.actor.state else null
        val vehicleState = if (frame != null && frame.hasVehicle() && frame.vehicle.hasState()) frame.vehicle.state else null
        val seated = isSeatedInVehicle(frame)

        if (!seated) {
            val locoLabel = when (actorState?.locomotion) {
                ActorLocomotionState.ACTOR_LOCOMOTION_STATE_EVA -> "EVA"
                ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT,
                ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED -> "ON FOOT"
                else -> "ON FOOT / UNKNOWN"
            }
            val badge = if (onFootCombatActive) "$locoLabel • TEAM COMBAT" else locoLabel
            return SituationalSnapshot(
                topLeft = TopLeftPanelMode.VITALS,
                topRight = TopRightPanelMode.ON_FOOT_EXPANDED,
                controlsSituation = if (onFootCombatActive) ControlsSituation.ON_FOOT_COMBAT else ControlsSituation.ON_FOOT_EXPLORE,
                isOnFootOrUnknown = true,
                vehicleType = VehicleType.VEHICLE_TYPE_UNSPECIFIED,
                situationBadge = badge,
                seatRole = SeatRole.NONE
            )
        }

        val vType = vehicleState?.type ?: VehicleType.VEHICLE_TYPE_UNSPECIFIED
        val seatRole = resolveSeatRole(frame)
        val opMode = if (actorState != null && actorState.hasOperatorMode()) {
            actorState.operatorMode
        } else {
            ActorOperatorMode.ACTOR_OPERATOR_MODE_UNSPECIFIED
        }
        val masterMode = if (vehicleState != null && vehicleState.hasMasterMode()) {
            vehicleState.masterMode.mode
        } else {
            VehicleMasterMode.VEHICLE_MASTER_MODE_UNSPECIFIED
        }

        val pilotTopRight = when (opMode) {
            ActorOperatorMode.ACTOR_OPERATOR_MODE_MINING -> TopRightPanelMode.VEHICLE_MINING
            ActorOperatorMode.ACTOR_OPERATOR_MODE_SALVAGE -> TopRightPanelMode.VEHICLE_SALVAGE
            ActorOperatorMode.ACTOR_OPERATOR_MODE_SCANNING -> TopRightPanelMode.VEHICLE_SCANNING
            ActorOperatorMode.ACTOR_OPERATOR_MODE_MISSILE -> TopRightPanelMode.VEHICLE_MISSILE
            ActorOperatorMode.ACTOR_OPERATOR_MODE_REFUEL -> TopRightPanelMode.VEHICLE_REFUEL
            ActorOperatorMode.ACTOR_OPERATOR_MODE_TURRET -> TopRightPanelMode.VEHICLE_TURRET
            ActorOperatorMode.ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION -> TopRightPanelMode.VEHICLE_NAV_QUANTUM
            ActorOperatorMode.ACTOR_OPERATOR_MODE_COMBAT -> {
                if (masterMode == VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION) {
                    TopRightPanelMode.VEHICLE_NAV_QUANTUM
                } else {
                    TopRightPanelMode.VEHICLE_SCM_COMBAT
                }
            }
            else -> when (masterMode) {
                VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION -> TopRightPanelMode.VEHICLE_NAV_QUANTUM
                else -> TopRightPanelMode.VEHICLE_SCM_COMBAT
            }
        }

        val controlsSituation = if (seatRole == SeatRole.GUNNER) {
            when (opMode) {
                ActorOperatorMode.ACTOR_OPERATOR_MODE_MISSILE -> ControlsSituation.VEHICLE_MISSILE
                ActorOperatorMode.ACTOR_OPERATOR_MODE_SCANNING -> ControlsSituation.VEHICLE_SCANNING
                ActorOperatorMode.ACTOR_OPERATOR_MODE_MINING -> ControlsSituation.VEHICLE_MINING
                ActorOperatorMode.ACTOR_OPERATOR_MODE_SALVAGE -> ControlsSituation.VEHICLE_SALVAGE
                else -> ControlsSituation.VEHICLE_TURRET
            }
        } else {
            when (pilotTopRight) {
                TopRightPanelMode.VEHICLE_MINING -> ControlsSituation.VEHICLE_MINING
                TopRightPanelMode.VEHICLE_SALVAGE -> ControlsSituation.VEHICLE_SALVAGE
                TopRightPanelMode.VEHICLE_SCANNING -> ControlsSituation.VEHICLE_SCANNING
                TopRightPanelMode.VEHICLE_MISSILE -> ControlsSituation.VEHICLE_MISSILE
                TopRightPanelMode.VEHICLE_REFUEL -> ControlsSituation.VEHICLE_REFUEL
                TopRightPanelMode.VEHICLE_TURRET -> ControlsSituation.VEHICLE_TURRET
                TopRightPanelMode.VEHICLE_NAV_QUANTUM -> ControlsSituation.VEHICLE_NAV
                else -> when (vType) {
                    VehicleType.VEHICLE_TYPE_GROUND -> ControlsSituation.VEHICLE_GROUND
                    VehicleType.VEHICLE_TYPE_GRAVLEV -> ControlsSituation.VEHICLE_GRAVLEV
                    else -> ControlsSituation.VEHICLE_SCM_COMBAT
                }
            }
        }

        val vehiclePrefix = TelemetryFormatters.formatVehicleType(vType)

        if (seatRole == SeatRole.COPILOT) {
            return SituationalSnapshot(
                topLeft = TopLeftPanelMode.COPILOT_MFD,
                topRight = TopRightPanelMode.COPILOT_TACTICAL,
                controlsSituation = controlsSituation,
                isOnFootOrUnknown = false,
                vehicleType = vType,
                situationBadge = "$vehiclePrefix • COPILOT",
                seatRole = SeatRole.COPILOT
            )
        }

        if (seatRole == SeatRole.GUNNER) {
            return SituationalSnapshot(
                topLeft = TopLeftPanelMode.GUNNER_MFD,
                topRight = TopRightPanelMode.GUNNER_DEFENSE,
                controlsSituation = controlsSituation,
                isOnFootOrUnknown = false,
                vehicleType = vType,
                situationBadge = "$vehiclePrefix • GUNNER",
                seatRole = SeatRole.GUNNER
            )
        }

        val opLabel = when (pilotTopRight) {
            TopRightPanelMode.VEHICLE_MINING -> "MINING"
            TopRightPanelMode.VEHICLE_SALVAGE -> "SALVAGE"
            TopRightPanelMode.VEHICLE_SCANNING -> "SCANNING"
            TopRightPanelMode.VEHICLE_MISSILE -> "MISSILE"
            TopRightPanelMode.VEHICLE_REFUEL -> "REFUEL"
            TopRightPanelMode.VEHICLE_TURRET -> "TURRET"
            TopRightPanelMode.VEHICLE_NAV_QUANTUM -> "NAV / QT"
            TopRightPanelMode.VEHICLE_SCM_COMBAT -> when (masterMode) {
                VehicleMasterMode.VEHICLE_MASTER_MODE_STEALTH -> "STEALTH"
                VehicleMasterMode.VEHICLE_MASTER_MODE_SCM -> "SCM COMBAT"
                else -> "OPS"
            }
            else -> "OPS"
        }

        return SituationalSnapshot(
            topLeft = TopLeftPanelMode.VEHICLE_MFD,
            topRight = pilotTopRight,
            controlsSituation = controlsSituation,
            isOnFootOrUnknown = false,
            vehicleType = vType,
            situationBadge = "$vehiclePrefix • $opLabel",
            seatRole = SeatRole.PILOT
        )
    }
}
