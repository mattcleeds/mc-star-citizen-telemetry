package com.sctelemetry.mfd

import com.sctelemetry.mfd.data.DemoTelemetrySimulator
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import sc.game.telemetry.v1.Api.TriggerGameActionStatus
import sc.game.telemetry.v1.Types.VehicleComponentDeploymentState
import sc.game.telemetry.v1.Types.VehicleMasterMode

class DemoTelemetrySimulatorTest {

    @Test
    fun simulatorEmitsCompleteFramesAndRespondsToActions() {
        val sim = DemoTelemetrySimulator()
        val f1 = sim.nextFrame()
        assertEquals(1L, f1.header.sequence)
        assertTrue(f1.hasVehicle())
        assertTrue(f1.hasWeapons())
        assertTrue(f1.hasActor())
        assertTrue(f1.hasGame())
        assertEquals(4, f1.vehicle.state.shields.facesCount)
        assertEquals(
            VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED,
            f1.vehicle.state.flight.state.gear
        )

        // Toggle landing gear and switch to NAV mode
        val gearRes = sim.triggerAction("v_toggle_landing_system", null)
        assertEquals(TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, gearRes.status)
        val navRes = sim.triggerAction("v_master_mode_set_nav", null)
        assertEquals(TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, navRes.status)

        val f2 = sim.nextFrame()
        assertEquals(2L, f2.header.sequence)
        assertEquals(
            VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED,
            f2.vehicle.state.flight.state.gear
        )
        assertEquals(
            VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION,
            f2.vehicle.state.masterMode.mode
        )
    }
}
