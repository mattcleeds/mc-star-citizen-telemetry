package com.sctelemetry.mfd

import com.sctelemetry.mfd.ui.ControlsSituation
import com.sctelemetry.mfd.ui.SeatRole
import com.sctelemetry.mfd.ui.SituationalContextResolver
import com.sctelemetry.mfd.ui.TopLeftPanelMode
import com.sctelemetry.mfd.ui.TopRightPanelMode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import sc.game.telemetry.v1.Api.TelemetryStreamResponse
import sc.game.telemetry.v1.Types.ActorCrewRole
import sc.game.telemetry.v1.Types.ActorFrame
import sc.game.telemetry.v1.Types.ActorLocomotionState
import sc.game.telemetry.v1.Types.ActorOperatorMode
import sc.game.telemetry.v1.Types.ActorState
import sc.game.telemetry.v1.Types.ForceFeedbackFrame
import sc.game.telemetry.v1.Types.TurretFrame
import sc.game.telemetry.v1.Types.VehicleFrame
import sc.game.telemetry.v1.Types.VehicleMasterMode
import sc.game.telemetry.v1.Types.VehicleMasterModeState
import sc.game.telemetry.v1.Types.VehicleState
import sc.game.telemetry.v1.Types.VehicleType

class SituationalContextTest {

    @Test
    fun onFootEvaAndUnknownShowVitalsAndExpandedStats() {
        val onFoot = buildFrame(loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT)
        val eva = buildFrame(loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_EVA)
        val unknown = buildFrame(loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_UNSPECIFIED)

        for (frame in listOf(onFoot, eva, unknown)) {
            val res = SituationalContextResolver.resolve(frame, onFootCombatActive = false)
            assertEquals(TopLeftPanelMode.VITALS, res.topLeft)
            assertEquals(TopRightPanelMode.ON_FOOT_EXPANDED, res.topRight)
            assertEquals(ControlsSituation.ON_FOOT_EXPLORE, res.controlsSituation)
            assertTrue(res.isOnFootOrUnknown)
        }
    }

    @Test
    fun seatTransitionAnimationWithoutVehicleStaysOnFootEvenWithTransientMiningMode() {
        val transitionFrame = buildFrame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            seatName = "MISC_Starlancer_Pilot_Seat",
            operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_MINING
        )
        val res = SituationalContextResolver.resolve(transitionFrame, onFootCombatActive = false)
        assertEquals(TopLeftPanelMode.VITALS, res.topLeft)
        assertEquals(TopRightPanelMode.ON_FOOT_EXPANDED, res.topRight)
        assertEquals(ControlsSituation.ON_FOOT_EXPLORE, res.controlsSituation)
        assertEquals("ON FOOT", res.situationBadge)
        assertTrue(res.isOnFootOrUnknown)
    }

    @Test
    fun onFootCombatToggleAndGunfireDetectionWork() {
        val peaceful = buildFrame(loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT)
        val firing = buildFrame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_ON_FOOT,
            gunfire = 0.6f
        )

        assertFalse(SituationalContextResolver.hasOnFootGunfire(peaceful))
        assertTrue(SituationalContextResolver.hasOnFootGunfire(firing))

        val combatRes = SituationalContextResolver.resolve(peaceful, onFootCombatActive = true)
        assertEquals(ControlsSituation.ON_FOOT_COMBAT, combatRes.controlsSituation)
        assertTrue(combatRes.situationBadge.contains("TEAM COMBAT"))
    }

    @Test
    fun shipOperatorModesMapToCorrectTopRightAndControls() {
        val scm = buildFrame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP,
            masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM,
            operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_COMBAT
        )
        val nav = buildFrame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP,
            masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION,
            operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION
        )
        val missile = buildFrame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP,
            masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM,
            operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_MISSILE
        )
        val scanning = buildFrame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP,
            masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM,
            operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_SCANNING
        )
        val mining = buildFrame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP,
            masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM,
            operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_MINING
        )
        val salvage = buildFrame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP,
            masterMode = VehicleMasterMode.VEHICLE_MASTER_MODE_SCM,
            operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_SALVAGE
        )

        assertEquals(TopRightPanelMode.VEHICLE_SCM_COMBAT, SituationalContextResolver.resolve(scm, false).topRight)
        assertEquals(TopRightPanelMode.VEHICLE_NAV_QUANTUM, SituationalContextResolver.resolve(nav, false).topRight)
        assertEquals(TopRightPanelMode.VEHICLE_MISSILE, SituationalContextResolver.resolve(missile, false).topRight)
        assertEquals(TopRightPanelMode.VEHICLE_SCANNING, SituationalContextResolver.resolve(scanning, false).topRight)
        assertEquals(TopRightPanelMode.VEHICLE_MINING, SituationalContextResolver.resolve(mining, false).topRight)
        assertEquals(TopRightPanelMode.VEHICLE_SALVAGE, SituationalContextResolver.resolve(salvage, false).topRight)

        assertEquals(ControlsSituation.VEHICLE_NAV, SituationalContextResolver.resolve(nav, false).controlsSituation)
        assertEquals(ControlsSituation.VEHICLE_MINING, SituationalContextResolver.resolve(mining, false).controlsSituation)
        assertEquals(ControlsSituation.VEHICLE_SALVAGE, SituationalContextResolver.resolve(salvage, false).controlsSituation)
    }

    @Test
    fun groundAndGravLevVehiclesMapToVehicleMfdAndGroundControls() {
        val rover = buildFrame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            vehicleType = VehicleType.VEHICLE_TYPE_GROUND
        )
        val gravlev = buildFrame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            vehicleType = VehicleType.VEHICLE_TYPE_GRAVLEV
        )

        val rRes = SituationalContextResolver.resolve(rover, false)
        assertEquals(TopLeftPanelMode.VEHICLE_MFD, rRes.topLeft)
        assertEquals(ControlsSituation.VEHICLE_GROUND, rRes.controlsSituation)

        val gRes = SituationalContextResolver.resolve(gravlev, false)
        assertEquals(TopLeftPanelMode.VEHICLE_MFD, gRes.topLeft)
        assertEquals(ControlsSituation.VEHICLE_GRAVLEV, gRes.controlsSituation)
    }

    @Test
    fun copilotSeatUsesDedicatedMfdAcrossAllOperatorAndMasterModes() {
        val allOpModes = listOf(
            ActorOperatorMode.ACTOR_OPERATOR_MODE_UNSPECIFIED,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_INACTIVE,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_FLIGHT,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_COMBAT,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_TURRET,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_MISSILE,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_SCANNING,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_MINING,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_REFUEL,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_SALVAGE
        )
        val allMasterModes = listOf(
            VehicleMasterMode.VEHICLE_MASTER_MODE_UNSPECIFIED,
            VehicleMasterMode.VEHICLE_MASTER_MODE_SCM,
            VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION,
            VehicleMasterMode.VEHICLE_MASTER_MODE_STEALTH
        )

        for (mm in allMasterModes) {
            for (op in allOpModes) {
                val frame = buildFrame(
                    loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
                    crewRole = ActorCrewRole.ACTOR_CREW_ROLE_CREW,
                    seatName = "Copilot Seat",
                    vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP,
                    masterMode = mm,
                    operatorMode = op
                )
                val res = SituationalContextResolver.resolve(frame, false)
                assertEquals(SeatRole.COPILOT, res.seatRole)
                assertEquals("Copilot topLeft must stay COPILOT_MFD for $mm / $op", TopLeftPanelMode.COPILOT_MFD, res.topLeft)
                assertEquals("Copilot topRight must stay COPILOT_TACTICAL for $mm / $op", TopRightPanelMode.COPILOT_TACTICAL, res.topRight)
                assertEquals("SHIP • COPILOT", res.situationBadge)
            }
        }
    }

    @Test
    fun gunnerSeatUsesDedicatedMfdAcrossAllOperatorAndMasterModes() {
        val allOpModes = listOf(
            ActorOperatorMode.ACTOR_OPERATOR_MODE_UNSPECIFIED,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_INACTIVE,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_FLIGHT,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_COMBAT,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_TURRET,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_MISSILE,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_SCANNING,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_MINING,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_REFUEL,
            ActorOperatorMode.ACTOR_OPERATOR_MODE_SALVAGE
        )
        val allMasterModes = listOf(
            VehicleMasterMode.VEHICLE_MASTER_MODE_UNSPECIFIED,
            VehicleMasterMode.VEHICLE_MASTER_MODE_SCM,
            VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION,
            VehicleMasterMode.VEHICLE_MASTER_MODE_STEALTH
        )

        for (mm in allMasterModes) {
            for (op in allOpModes) {
                val frame = buildFrame(
                    loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
                    crewRole = ActorCrewRole.ACTOR_CREW_ROLE_GUNNER,
                    seatName = "Top Manned Turret",
                    vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP,
                    masterMode = mm,
                    operatorMode = op,
                    hasTurretFrame = true
                )
                val res = SituationalContextResolver.resolve(frame, false)
                assertEquals(SeatRole.GUNNER, res.seatRole)
                assertEquals("Gunner topLeft must stay GUNNER_MFD for $mm / $op", TopLeftPanelMode.GUNNER_MFD, res.topLeft)
                assertEquals("Gunner topRight must stay GUNNER_DEFENSE for $mm / $op", TopRightPanelMode.GUNNER_DEFENSE, res.topRight)
                assertEquals("SHIP • GUNNER", res.situationBadge)
            }
        }
    }

    @Test
    fun seatNameAndTurretFrameFallbacksResolveWhenCrewRoleUnspecified() {
        val copilotByName = buildFrame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            seatName = "Co-Pilot Seat",
            vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP,
            operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_MINING
        )
        val gunnerByTurret = buildFrame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            vehicleType = VehicleType.VEHICLE_TYPE_GROUND,
            operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_SCANNING,
            hasTurretFrame = true
        )
        val pilotRemoteTurret = buildFrame(
            loco = ActorLocomotionState.ACTOR_LOCOMOTION_STATE_SEATED,
            crewRole = ActorCrewRole.ACTOR_CREW_ROLE_PILOT,
            vehicleType = VehicleType.VEHICLE_TYPE_SPACESHIP,
            operatorMode = ActorOperatorMode.ACTOR_OPERATOR_MODE_TURRET
        )

        val copilotRes = SituationalContextResolver.resolve(copilotByName, false)
        assertEquals(TopLeftPanelMode.COPILOT_MFD, copilotRes.topLeft)
        assertEquals(TopRightPanelMode.COPILOT_TACTICAL, copilotRes.topRight)

        val gunnerRes = SituationalContextResolver.resolve(gunnerByTurret, false)
        assertEquals(TopLeftPanelMode.GUNNER_MFD, gunnerRes.topLeft)
        assertEquals(TopRightPanelMode.GUNNER_DEFENSE, gunnerRes.topRight)
        assertEquals("GROUND • GUNNER", gunnerRes.situationBadge)

        val pilotRes = SituationalContextResolver.resolve(pilotRemoteTurret, false)
        assertEquals(SeatRole.PILOT, pilotRes.seatRole)
        assertEquals(TopLeftPanelMode.VEHICLE_MFD, pilotRes.topLeft)
        assertEquals(TopRightPanelMode.VEHICLE_TURRET, pilotRes.topRight)
    }

    private fun buildFrame(
        loco: ActorLocomotionState,
        vehicleType: VehicleType? = null,
        masterMode: VehicleMasterMode? = null,
        operatorMode: ActorOperatorMode? = null,
        gunfire: Float = 0f,
        crewRole: ActorCrewRole? = null,
        seatName: String? = null,
        hasTurretFrame: Boolean = false
    ): TelemetryStreamResponse {
        val actorState = ActorState.newBuilder().setLocomotion(loco)
        if (operatorMode != null) actorState.setOperatorMode(operatorMode)
        if (crewRole != null) actorState.setCrewRole(crewRole)
        if (seatName != null) actorState.setSeatName(seatName)

        val builder = TelemetryStreamResponse.newBuilder()
            .setActor(ActorFrame.newBuilder().setState(actorState))

        if (vehicleType != null) {
            val vState = VehicleState.newBuilder().setType(vehicleType)
            if (masterMode != null) {
                vState.setMasterMode(
                    VehicleMasterModeState.newBuilder().setMode(masterMode).setSpooled(true)
                )
            }
            builder.setVehicle(VehicleFrame.newBuilder().setState(vState))
        }

        if (gunfire > 0f) {
            builder.setForceFeedback(ForceFeedbackFrame.newBuilder().setGunfire(gunfire))
        }
        if (hasTurretFrame) {
            builder.setTurret(TurretFrame.newBuilder().setLightAmplification(true))
        }
        return builder.build()
    }
}
