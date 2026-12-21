package com.sctelemetry.mfd.ui

import sc.game.telemetry.v1.Api.TriggerGameActionStatus
import sc.game.telemetry.v1.Types.ActorCrewRole
import sc.game.telemetry.v1.Types.ActorLocomotionState
import sc.game.telemetry.v1.Types.ActorOperatorMode
import sc.game.telemetry.v1.Types.GameEvent
import sc.game.telemetry.v1.Types.GameState
import sc.game.telemetry.v1.Types.QuantumTravelState
import sc.game.telemetry.v1.Types.VehicleComponentDeploymentState
import sc.game.telemetry.v1.Types.VehicleMasterMode
import sc.game.telemetry.v1.Types.VehicleType
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

object TelemetryFormatters {

    fun formatDistance(meters: Double): String {
        val absM = abs(meters)
        return when {
            absM >= 1_000_000_000.0 -> String.format(Locale.US, "%.2f Gm", meters / 1_000_000_000.0)
            absM >= 1_000_000.0 -> String.format(Locale.US, "%.1f Mm", meters / 1_000_000.0)
            absM >= 10_000.0 -> String.format(Locale.US, "%.1f km", meters / 1_000.0)
            absM >= 1_000.0 -> String.format(Locale.US, "%.2f km", meters / 1_000.0)
            else -> String.format(Locale.US, "%.0f m", meters)
        }
    }

    fun formatEta(seconds: Float): String {
        val total = seconds.roundToInt().coerceAtLeast(0)
        val mins = total / 60
        val secs = total % 60
        return if (mins > 0) String.format(Locale.US, "%dm %02ds", mins, secs)
        else String.format(Locale.US, "%ds", secs)
    }

    fun formatCountdown(endsAtUnixMs: Long, nowUnixMs: Long): String {
        val remainingSec = ((endsAtUnixMs - nowUnixMs) / 1000L)
        if (remainingSec <= 0L) return "EXPIRED"
        val hours = remainingSec / 3600L
        val mins = (remainingSec % 3600L) / 60L
        val secs = remainingSec % 60L
        return when {
            hours > 0L -> String.format(Locale.US, "%dh %02dm", hours, mins)
            mins > 0L -> String.format(Locale.US, "%dm %02ds", mins, secs)
            else -> String.format(Locale.US, "%ds", secs)
        }
    }

    fun formatUec(uec: Long): String = String.format(Locale.US, "%,d aUEC", uec)

    fun formatCompactUec(uec: Long): String {
        val absU = abs(uec)
        return when {
            absU >= 1_000_000_000L -> String.format(Locale.US, "%.2fB", uec / 1_000_000_000.0)
            absU >= 10_000_000L -> String.format(Locale.US, "%.2fM", uec / 1_000_000.0)
            else -> String.format(Locale.US, "%,d", uec)
        }
    }

    fun formatPercent(ratio: Float): String =
        String.format(Locale.US, "%d%%", (ratio.coerceIn(0f, 1f) * 100f).roundToInt())

    fun formatMasterMode(mode: VehicleMasterMode, spooled: Boolean): String {
        val base = when (mode) {
            VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION -> "NAV"
            VehicleMasterMode.VEHICLE_MASTER_MODE_SCM -> "SCM"
            VehicleMasterMode.VEHICLE_MASTER_MODE_STEALTH -> "STLTH"
            else -> "---"
        }
        return if (!spooled && base != "---") "$base [SPOOL]" else base
    }

    fun formatVehicleType(type: VehicleType): String = when (type) {
        VehicleType.VEHICLE_TYPE_SPACESHIP -> "SHIP"
        VehicleType.VEHICLE_TYPE_GROUND -> "GROUND"
        VehicleType.VEHICLE_TYPE_GRAVLEV -> "GRAVLEV"
        VehicleType.VEHICLE_TYPE_BOAT -> "BOAT"
        else -> "VEHICLE"
    }

    fun formatDeployment(state: VehicleComponentDeploymentState?): String = when (state) {
        VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED -> "DOWN"
        VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING -> "DEPLOY"
        VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING -> "RETRACT"
        VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED -> "UP"
        else -> "N/A"
    }

    fun formatQuantumState(state: QuantumTravelState): String = when (state) {
        QuantumTravelState.QUANTUM_TRAVEL_STATE_OFF -> "OFF"
        QuantumTravelState.QUANTUM_TRAVEL_STATE_IDLE -> "READY"
        QuantumTravelState.QUANTUM_TRAVEL_STATE_ALIGNING -> "ALIGNING"
        QuantumTravelState.QUANTUM_TRAVEL_STATE_TRAVELING -> "QUANTUM TRAVEL"
        QuantumTravelState.QUANTUM_TRAVEL_STATE_COOLDOWN -> "COOLDOWN"
        else -> "---"
    }

    fun formatLocomotion(state: ActorLocomotionState): String = when (state) {
        ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT -> "ON FOOT"
        ActorLocomotionState.ACTOR_LOCOMOTION_STATE_EVA -> "EVA"
        ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED -> "SEATED"
        else -> "UNKNOWN"
    }

    fun formatCrewRole(role: ActorCrewRole): String = when (role) {
        ActorCrewRole.ACTOR_CREW_ROLE_PILOT -> "PILOT"
        ActorCrewRole.ACTOR_CREW_ROLE_GUNNER -> "GUNNER"
        ActorCrewRole.ACTOR_CREW_ROLE_CREW -> "CREW"
        else -> ""
    }

    fun formatOperatorMode(mode: ActorOperatorMode): String = when (mode) {
        ActorOperatorMode.ACTOR_OPERATOR_MODE_INACTIVE -> "INACTIVE"
        ActorOperatorMode.ACTOR_OPERATOR_MODE_FLIGHT -> "FLIGHT"
        ActorOperatorMode.ACTOR_OPERATOR_MODE_COMBAT -> "GUNNERY"
        ActorOperatorMode.ACTOR_OPERATOR_MODE_TURRET -> "TURRET"
        ActorOperatorMode.ACTOR_OPERATOR_MODE_MISSILE -> "MISSILE"
        ActorOperatorMode.ACTOR_OPERATOR_MODE_SCANNING -> "SCAN"
        ActorOperatorMode.ACTOR_OPERATOR_MODE_MINING -> "MINING"
        ActorOperatorMode.ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION -> "QT NAV"
        ActorOperatorMode.ACTOR_OPERATOR_MODE_REFUEL -> "REFUEL"
        ActorOperatorMode.ACTOR_OPERATOR_MODE_SALVAGE -> "SALVAGE"
        else -> "---"
    }

    fun formatGameState(state: GameState): String = when (state) {
        GameState.GAME_STATE_FRONT_END -> "MENU"
        GameState.GAME_STATE_LOADING -> "LOADING"
        GameState.GAME_STATE_IN_GAME -> "IN GAME"
        else -> "---"
    }

    fun formatEvent(type: GameEvent.GameEventType, detail: String = ""): String {
        val base = when (type) {
            GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_SPAWN -> "SPAWN"
            GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_DEAD -> "DEAD"
            GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_ENTER_SEAT -> "SEATED"
            GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT -> "LEFT SEAT"
            GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_RESPAWN -> "RESPAWN"
            GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_DOWNED -> "DOWNED"
            else -> "EVENT"
        }
        return if (detail.isNotBlank()) "$base ($detail)" else base
    }

    fun formatActionLabel(actionName: String): String {
        val lower = actionName.lowercase(Locale.US)
        when {
            lower == "v_toggle_night_vision" || lower.contains("night_vision") || lower.contains("light_amplification") ->
                return "LAMP"
            lower == "v_doors_toggle_all" ->
                return "DOORS"
            lower == "v_doors_toggle_lock_all" ->
                return "DOOR LOCKS"
        }
        val cleaned = actionName
            .removePrefix("v_")
            .removePrefix("pc_")
            .removePrefix("emote_")
            .removePrefix("demo_")
            .removePrefix("ifcs_")
            .replace("toggle_", "")
            .replace("weapon_countermeasure_", "")
            .replace('_', ' ')
            .trim()
        val upper = cleaned.uppercase(Locale.US).ifEmpty { actionName.uppercase(Locale.US) }
        return when (upper) {
            "NIGHT VISION" -> "LAMP"
            "DOORS ALL" -> "DOORS"
            "DOORS LOCK ALL" -> "DOOR LOCKS"
            else -> upper
        }
    }

    fun formatTriggerStatus(status: TriggerGameActionStatus): String = when (status) {
        TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK -> "OK"
        TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_RATE_LIMITED -> "RATE LIMITED"
        TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_FILTERED -> "BLOCKED BY GAME"
        TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_MAP_INACTIVE -> "INACTIVE IN CURRENT MODE"
        TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_HOLD_NOT_ALLOWED -> "HOLD NOT SUPPORTED"
        TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_UNKNOWN_ACTION -> "UNKNOWN ACTION"
        else -> "FAILED"
    }
}
