package com.sctelemetry.mfd

import com.sctelemetry.mfd.ui.TelemetryFormatters
import org.junit.Assert.assertEquals
import org.junit.Test
import sc.game.telemetry.v1.Types.VehicleMasterMode
import sc.game.telemetry.v1.Types.VehicleType

class TelemetryFormattersTest {

    @Test
    fun formatDistanceScalesMetersKilometersMegametersGigameters() {
        assertEquals("450 m", TelemetryFormatters.formatDistance(450.0))
        assertEquals("2.50 km", TelemetryFormatters.formatDistance(2500.0))
        assertEquals("42.5 km", TelemetryFormatters.formatDistance(42500.0))
        assertEquals("14.2 Mm", TelemetryFormatters.formatDistance(14_200_000.0))
        assertEquals("28.40 Gm", TelemetryFormatters.formatDistance(28_400_000_000.0))
    }

    @Test
    fun formatEtaAndCountdownWorkCorrectly() {
        assertEquals("42s", TelemetryFormatters.formatEta(42.2f))
        assertEquals("2m 05s", TelemetryFormatters.formatEta(125f))
        assertEquals("14m 05s", TelemetryFormatters.formatCountdown(845_000L, 0L))
        assertEquals("EXPIRED", TelemetryFormatters.formatCountdown(1000L, 2000L))
    }

    @Test
    fun formatActionLabelCleansEngineAndEmotePrefixes() {
        assertEquals("LANDING SYSTEM", TelemetryFormatters.formatActionLabel("v_toggle_landing_system"))
        assertEquals("INVOKE PING", TelemetryFormatters.formatActionLabel("v_invoke_ping"))
        assertEquals("SALUTE", TelemetryFormatters.formatActionLabel("emote_salute"))
        assertEquals("VISOR WIPE", TelemetryFormatters.formatActionLabel("visor_wipe"))
        assertEquals("LAMP", TelemetryFormatters.formatActionLabel("v_toggle_night_vision"))
        assertEquals("DOORS", TelemetryFormatters.formatActionLabel("v_doors_toggle_all"))
        assertEquals("DOOR LOCKS", TelemetryFormatters.formatActionLabel("v_doors_toggle_lock_all"))
    }

    @Test
    fun formatMasterModeAndVehicleTypeWork() {
        assertEquals("SCM", TelemetryFormatters.formatMasterMode(VehicleMasterMode.VEHICLE_MASTER_MODE_SCM, true))
        assertEquals("NAV [SPOOL]", TelemetryFormatters.formatMasterMode(VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION, false))
        assertEquals("SHIP", TelemetryFormatters.formatVehicleType(VehicleType.VEHICLE_TYPE_SPACESHIP))
        assertEquals("GRAVLEV", TelemetryFormatters.formatVehicleType(VehicleType.VEHICLE_TYPE_GRAVLEV))
    }

    @Test
    fun formatEventIncludesSeatTypeWhenPresent() {
        assertEquals(
            "SEATED (PILOT SEAT)",
            TelemetryFormatters.formatEvent(
                sc.game.telemetry.v1.Types.GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_ENTER_SEAT,
                "PILOT SEAT"
            )
        )
        assertEquals(
            "LEFT SEAT",
            TelemetryFormatters.formatEvent(
                sc.game.telemetry.v1.Types.GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT
            )
        )
    }
}
