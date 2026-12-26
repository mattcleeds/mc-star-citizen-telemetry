package com.sctelemetry.mfd

import com.sctelemetry.mfd.data.DemoTelemetrySimulator
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import sc.game.telemetry.v1.Api.TriggerGameActionStatus
import sc.game.telemetry.v1.Types.ActorCrewRole
import sc.game.telemetry.v1.Types.ActorLocomotionState
import sc.game.telemetry.v1.Types.ActorOperatorMode
import sc.game.telemetry.v1.Types.VehicleComponentDeploymentState
import sc.game.telemetry.v1.Types.VehicleMasterMode
import sc.game.telemetry.v1.Types.VehicleType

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
        assertEquals(TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, sim.triggerAction("v_toggle_landing_system", null).status)
        assertEquals(TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, sim.triggerAction("v_master_mode_set_nav", null).status)

        val f2 = sim.nextFrame()
        assertEquals(2L, f2.header.sequence)
        assertEquals(VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED, f2.vehicle.state.flight.state.gear)
        assertEquals(VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION, f2.vehicle.state.masterMode.mode)
    }

    @Test
    fun simulatorSupportsAllSituationalScenariosAndEmotes() {
        val sim = DemoTelemetrySimulator()

        assertEquals(TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, sim.triggerAction("demo_mode_mining", null).status)
        assertEquals(ActorOperatorMode.ACTOR_OPERATOR_MODE_MINING, sim.nextFrame().actor.state.operatorMode)

        assertEquals(TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, sim.triggerAction("demo_mode_salvage", null).status)
        assertEquals(ActorOperatorMode.ACTOR_OPERATOR_MODE_SALVAGE, sim.nextFrame().actor.state.operatorMode)

        assertEquals(TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, sim.triggerAction("demo_mode_copilot", null).status)
        val copilotFrame = sim.nextFrame()
        assertEquals(ActorCrewRole.ACTOR_CREW_ROLE_CREW, copilotFrame.actor.state.crewRole)
        assertEquals("Copilot Seat", copilotFrame.actor.state.seatName)

        assertEquals(TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, sim.triggerAction("demo_mode_gunner", null).status)
        val gunnerFrame = sim.nextFrame()
        assertEquals(ActorCrewRole.ACTOR_CREW_ROLE_GUNNER, gunnerFrame.actor.state.crewRole)
        assertTrue(gunnerFrame.hasTurret())
        assertTrue(gunnerFrame.turret.lightAmplification)

        assertEquals(TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, sim.triggerAction("demo_mode_ground", null).status)
        assertEquals(VehicleType.VEHICLE_TYPE_GROUND, sim.nextFrame().vehicle.state.type)

        assertEquals(TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, sim.triggerAction("demo_mode_eva", null).status)
        val evaFrame = sim.nextFrame()
        assertEquals(ActorLocomotionState.ACTOR_LOCOMOTION_STATE_EVA, evaFrame.actor.state.locomotion)
        assertFalse(evaFrame.hasVehicle())
        assertFalse(evaFrame.actor.environment.breathableAtmosphere)

        assertEquals(TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, sim.triggerAction("demo_gunfire_pulse", null).status)
        assertTrue(sim.nextFrame().forceFeedback.gunfire > 0.5f)

        assertEquals(TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, sim.triggerAction("visor_wipe", null).status)
        assertEquals(TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK, sim.triggerAction("emote_salute", null).status)
    }
}
