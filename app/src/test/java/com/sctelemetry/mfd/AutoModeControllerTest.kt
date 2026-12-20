package com.sctelemetry.mfd

import com.sctelemetry.mfd.ui.AutoContext
import com.sctelemetry.mfd.ui.AutoModeController
import com.sctelemetry.mfd.ui.MfdTab
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import sc.game.telemetry.v1.Api.TelemetryStreamResponse
import sc.game.telemetry.v1.Types.ActorCrewRole
import sc.game.telemetry.v1.Types.ActorFrame
import sc.game.telemetry.v1.Types.ActorLocomotionState
import sc.game.telemetry.v1.Types.ActorState
import sc.game.telemetry.v1.Types.VehicleFrame
import sc.game.telemetry.v1.Types.VehicleMasterMode
import sc.game.telemetry.v1.Types.VehicleMasterModeState
import sc.game.telemetry.v1.Types.VehicleState

class AutoModeControllerTest {

    @Test
    fun resolvesPilotNavAndScmCorrectly() {
        val navFrame = frame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            role = ActorCrewRole.ACTOR_CREW_ROLE_PILOT,
            seat = "Pilot Seat",
            mode = VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION
        )
        val scmFrame = frame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            role = ActorCrewRole.ACTOR_CREW_ROLE_PILOT,
            seat = "Pilot Seat",
            mode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM
        )

        assertEquals(AutoContext.PILOT_NAV, AutoModeController.resolveContext(navFrame))
        assertEquals(MfdTab.FLIGHT, AutoContext.PILOT_NAV.targetTab)

        assertEquals(AutoContext.PILOT_SCM, AutoModeController.resolveContext(scmFrame))
        assertEquals(MfdTab.COMBAT, AutoContext.PILOT_SCM.targetTab)
    }

    @Test
    fun resolvesOnFootAndEvaToVitals() {
        val onFoot = frame(loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT)
        val eva = frame(loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_EVA)

        assertEquals(AutoContext.ON_FOOT_OR_EVA, AutoModeController.resolveContext(onFoot))
        assertEquals(MfdTab.VITALS, AutoContext.ON_FOOT_OR_EVA.targetTab)
        assertEquals(AutoContext.ON_FOOT_OR_EVA, AutoModeController.resolveContext(eva))
    }

    @Test
    fun resolvesCopilotBridgeAndCockpitSeatsToOverviewMfd() {
        val copilot = frame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            role = ActorCrewRole.ACTOR_CREW_ROLE_CREW,
            seat = "Co-Pilot Seat",
            mode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM
        )
        val bridge = frame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            role = ActorCrewRole.ACTOR_CREW_ROLE_UNSPECIFIED,
            seat = "Bridge Support Station",
            mode = VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION
        )
        val cockpitCrew = frame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            role = ActorCrewRole.ACTOR_CREW_ROLE_UNSPECIFIED,
            seat = "Cockpit Crew Seat"
        )

        assertEquals(AutoContext.COPILOT_OR_CREW, AutoModeController.resolveContext(copilot))
        assertEquals(MfdTab.OVERVIEW, AutoContext.COPILOT_OR_CREW.targetTab)
        assertEquals(AutoContext.COPILOT_OR_CREW, AutoModeController.resolveContext(bridge))
        assertEquals(AutoContext.COPILOT_OR_CREW, AutoModeController.resolveContext(cockpitCrew))
    }

    @Test
    fun edgeTriggeredAutoModeAllowsManualOverrideUntilNextTransition() {
        val controller = AutoModeController()
        val scm = frame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            role = ActorCrewRole.ACTOR_CREW_ROLE_PILOT,
            seat = "Pilot Seat",
            mode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM
        )
        val nav = frame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            role = ActorCrewRole.ACTOR_CREW_ROLE_PILOT,
            seat = "Pilot Seat",
            mode = VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION
        )
        val onFoot = frame(loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT)

        // First SCM frame switches to COMBAT
        assertEquals(MfdTab.COMBAT, controller.onFrame(scm, autoEnabled = true))

        // Subsequent SCM frames return null so manual tap to DECK/VITALS stays put!
        assertNull(controller.onFrame(scm, autoEnabled = true))
        assertNull(controller.onFrame(scm, autoEnabled = true))

        // Switching to NAV transitions to FLIGHT
        assertEquals(MfdTab.FLIGHT, controller.onFrame(nav, autoEnabled = true))
        assertNull(controller.onFrame(nav, autoEnabled = true))

        // Getting out of the seat transitions to VITALS
        assertEquals(MfdTab.VITALS, controller.onFrame(onFoot, autoEnabled = true))
    }

    @Test
    fun autoModeOffLocksManualTabSelection() {
        val controller = AutoModeController()
        val scm = frame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            role = ActorCrewRole.ACTOR_CREW_ROLE_PILOT,
            mode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM
        )
        val nav = frame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            role = ActorCrewRole.ACTOR_CREW_ROLE_PILOT,
            mode = VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION
        )

        assertNull(controller.onFrame(scm, autoEnabled = false))
        assertNull(controller.onFrame(nav, autoEnabled = false))

        // Turning auto mode ON snaps immediately to the current situation (NAV -> FLIGHT)
        assertEquals(MfdTab.FLIGHT, controller.onAutoEnabled(nav))
    }

    private fun frame(
        loco: ActorLocomotionState,
        role: ActorCrewRole = ActorCrewRole.ACTOR_CREW_ROLE_UNSPECIFIED,
        seat: String = "",
        mode: VehicleMasterMode? = null
    ): TelemetryStreamResponse {
        val builder = TelemetryStreamResponse.newBuilder()
            .setActor(
                ActorFrame.newBuilder()
                    .setState(
                        ActorState.newBuilder()
                            .setLocomotion(loco)
                            .setCrewRole(role)
                            .setSeatName(seat)
                    )
            )
        if (mode != null) {
            builder.setVehicle(
                VehicleFrame.newBuilder()
                    .setState(
                        VehicleState.newBuilder()
                            .setMasterMode(
                                VehicleMasterModeState.newBuilder()
                                    .setMode(mode)
                                    .setSpooled(true)
                            )
                    )
            )
        }
        return builder.build()
    }
}
