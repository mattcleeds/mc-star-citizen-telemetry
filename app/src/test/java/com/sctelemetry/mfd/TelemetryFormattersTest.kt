package com.sctelemetry.mfd

import com.sctelemetry.mfd.ui.TelemetryFormatters
import org.junit.Assert.assertEquals
import org.junit.Test
import sc.game.telemetry.v1.Types.VehicleMasterMode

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
    fun formatEtaFormatsSecondsAndMinutes() {
        assertEquals("42s", TelemetryFormatters.formatEta(42.2f))
        assertEquals("2m 05s", TelemetryFormatters.formatEta(125f))
    }

    @Test
    fun formatActionLabelCleansEnginePrefixes() {
        assertEquals("LANDING SYSTEM", TelemetryFormatters.formatActionLabel("v_toggle_landing_system"))
        assertEquals("INVOKE PING", TelemetryFormatters.formatActionLabel("v_invoke_ping"))
    }

    @Test
    fun formatMasterModeReflectsSpooling() {
        assertEquals("SCM", TelemetryFormatters.formatMasterMode(VehicleMasterMode.VEHICLE_MASTER_MODE_SCM, true))
        assertEquals("NAV [SPOOL]", TelemetryFormatters.formatMasterMode(VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION, false))
    }
}
