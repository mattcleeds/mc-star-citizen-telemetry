package com.sctelemetry.mfd.ui

import sc.game.telemetry.v1.Api.TelemetryStreamResponse
import sc.game.telemetry.v1.Types.ActorCrewRole
import sc.game.telemetry.v1.Types.ActorLocomotionState
import sc.game.telemetry.v1.Types.VehicleMasterMode
import java.util.Locale

enum class MfdTab {
    OVERVIEW,
    FLIGHT,
    COMBAT,
    VITALS,
    DECK
}

enum class AutoContext(val targetTab: MfdTab?) {
    NONE(null),
    ON_FOOT_OR_EVA(MfdTab.VITALS),
    PILOT_NAV(MfdTab.FLIGHT),
    PILOT_SCM(MfdTab.COMBAT),
    PILOT_OTHER(MfdTab.FLIGHT),
    COPILOT_OR_CREW(MfdTab.OVERVIEW)
}

/**
 * Edge-triggered Auto Mode controller.
 *
 * - When auto mode is OFF, never requests a tab switch (manual selection stays locked).
 * - When auto mode is ON, allows the user to manually switch to any tab; only switches
 *   automatically when the player's situation transitions (e.g. NAV <-> SCM, entering/leaving
 *   pilot or copilot/bridge/cockpit seat, going on foot/EVA).
 */
class AutoModeController {

    var lastContext: AutoContext = AutoContext.NONE
        private set

    fun restoreLastContext(context: AutoContext) {
        lastContext = context
    }

    /**
     * Evaluates the latest telemetry frame and returns a target [MfdTab] ONLY when
     * [autoEnabled] is true and the resolved [AutoContext] has changed from [lastContext].
     */
    fun onFrame(frame: TelemetryStreamResponse, autoEnabled: Boolean): MfdTab? {
        val current = resolveContext(frame)
        if (current == AutoContext.NONE) return null

        val changed = current != lastContext
        lastContext = current

        return if (autoEnabled && changed) current.targetTab else null
    }

    /**
     * Called when the user turns Auto Mode ON: immediately snaps to the current situation's tab
     * if a valid telemetry frame is already present.
     */
    fun onAutoEnabled(frame: TelemetryStreamResponse?): MfdTab? {
        if (frame == null) return null
        val current = resolveContext(frame)
        if (current == AutoContext.NONE) return null
        lastContext = current
        return current.targetTab
    }

    companion object {
        fun resolveContext(frame: TelemetryStreamResponse): AutoContext {
            val actorState = if (frame.hasActor() && frame.actor.hasState()) frame.actor.state else null
            val vehicleState = if (frame.hasVehicle() && frame.vehicle.hasState()) frame.vehicle.state else null

            if (actorState != null) {
                when (actorState.locomotion) {
                    ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT,
                    ActorLocomotionState.ACTOR_LOCOMOTION_STATE_EVA -> {
                        return AutoContext.ON_FOOT_OR_EVA
                    }
                    ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED -> {
                        val seatLower = actorState.seatName.lowercase(Locale.US)
                        val isExplicitCopilot = seatLower.contains("copilot") || seatLower.contains("co-pilot")
                        val isCrewOrBridgeSeat = seatLower.contains("bridge") ||
                            seatLower.contains("cockpit") ||
                            seatLower.contains("crew") ||
                            seatLower.contains("station") ||
                            seatLower.contains("support") ||
                            seatLower.contains("engineer")

                        val role = actorState.crewRole
                        val isPilot = when {
                            isExplicitCopilot -> false
                            role == ActorCrewRole.ACTOR_CREW_ROLE_PILOT -> true
                            role == ActorCrewRole.ACTOR_CREW_ROLE_CREW ||
                                role == ActorCrewRole.ACTOR_CREW_ROLE_GUNNER -> false
                            isCrewOrBridgeSeat -> false
                            else -> vehicleState != null
                        }

                        return if (isPilot) {
                            resolvePilotContext(vehicleState)
                        } else {
                            AutoContext.COPILOT_OR_CREW
                        }
                    }
                    else -> Unit
                }
            }

            // Fallback when actor locomotion isn't populated yet but vehicle telemetry is active
            if (vehicleState != null) {
                return resolvePilotContext(vehicleState)
            }

            return AutoContext.NONE
        }

        private fun resolvePilotContext(vehicleState: sc.game.telemetry.v1.Types.VehicleState?): AutoContext {
            if (vehicleState != null && vehicleState.hasMasterMode()) {
                return when (vehicleState.masterMode.mode) {
                    VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION -> AutoContext.PILOT_NAV
                    VehicleMasterMode.VEHICLE_MASTER_MODE_SCM,
                    VehicleMasterMode.VEHICLE_MASTER_MODE_STEALTH -> AutoContext.PILOT_SCM
                    else -> AutoContext.PILOT_OTHER
                }
            }
            return AutoContext.PILOT_OTHER
        }
    }
}
