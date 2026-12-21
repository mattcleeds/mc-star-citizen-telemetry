package com.sctelemetry.mfd.ui

import sc.game.telemetry.v1.Api.TelemetryStreamResponse
import sc.game.telemetry.v1.Types.ActorLocomotionState
import sc.game.telemetry.v1.Types.ActorOperatorMode
import sc.game.telemetry.v1.Types.VehicleMasterMode
import sc.game.telemetry.v1.Types.VehicleType

enum class TopLeftPanelMode {
    VITALS,
    VEHICLE_MFD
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
    VEHICLE_REFUEL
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
    val situationBadge: String
)

/**
 * Pure situational resolver mapping live Star Citizen telemetry frames into the
 * exact Top-Left MFD mode, Top-Right operator-mode panel, and Controls MAIN context.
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
        val actorState = if (frame.hasActor() && frame.actor.hasState()) frame.actor.state else null
        val hasVehicle = frame.hasVehicle() && frame.vehicle.hasState()
        return when (actorState?.locomotion) {
            ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED -> true
            ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT,
            ActorLocomotionState.ACTOR_LOCOMOTION_STATE_EVA -> false
            else -> hasVehicle
        }
    }

    fun resolve(frame: TelemetryStreamResponse?, onFootCombatActive: Boolean): SituationalSnapshot {
        val actorState = if (frame != null && frame.hasActor() && frame.actor.hasState()) frame.actor.state else null
        val vehicleState = if (frame != null && frame.hasVehicle() && frame.vehicle.hasState()) frame.vehicle.state else null
        val seated = isSeatedInVehicle(frame)

        if (!seated) {
            val locoLabel = when (actorState?.locomotion) {
                ActorLocomotionState.ACTOR_LOCOMOTION_STATE_EVA -> "EVA"
                ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT -> "ON FOOT"
                else -> "ON FOOT / UNKNOWN"
            }
            val badge = if (onFootCombatActive) "$locoLabel • TEAM COMBAT" else locoLabel
            return SituationalSnapshot(
                topLeft = TopLeftPanelMode.VITALS,
                topRight = TopRightPanelMode.ON_FOOT_EXPANDED,
                controlsSituation = if (onFootCombatActive) ControlsSituation.ON_FOOT_COMBAT else ControlsSituation.ON_FOOT_EXPLORE,
                isOnFootOrUnknown = true,
                vehicleType = VehicleType.VEHICLE_TYPE_UNSPECIFIED,
                situationBadge = badge
            )
        }

        val vType = vehicleState?.type ?: VehicleType.VEHICLE_TYPE_UNSPECIFIED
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

        val topRight = when (opMode) {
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

        val controlsSituation = when (topRight) {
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

        val vehiclePrefix = TelemetryFormatters.formatVehicleType(vType)
        val opLabel = when (topRight) {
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
            TopRightPanelMode.ON_FOOT_EXPANDED -> "ON FOOT"
        }

        return SituationalSnapshot(
            topLeft = TopLeftPanelMode.VEHICLE_MFD,
            topRight = topRight,
            controlsSituation = controlsSituation,
            isOnFootOrUnknown = false,
            vehicleType = vType,
            situationBadge = "$vehiclePrefix • $opLabel"
        )
    }
}
