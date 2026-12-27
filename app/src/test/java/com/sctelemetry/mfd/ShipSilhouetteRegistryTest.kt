package com.sctelemetry.mfd

import com.sctelemetry.mfd.ui.ShipSilhouetteMatcher
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ShipSilhouetteRegistryTest {

    private val entries by lazy {
        val candidates = listOf(
            File("src/main/assets/ship_silhouette_index.json"),
            File("app/src/main/assets/ship_silhouette_index.json")
        )
        val file = candidates.first { it.exists() }
        ShipSilhouetteMatcher.parseIndexJson(file.readText())
    }

    @Test
    fun bundledIndexContainsExpectedModelsAndValidHexKeys() {
        assertTrue("Expected >200 bundled ship silhouettes", entries.size >= 200)
        assertTrue(entries.all { it.key.length == 20 && it.name.isNotBlank() })
    }

    @Test
    fun matchesSampleVehiclesAcrossTypesCleanly() {
        val sampleVehicles = listOf(
            "Anvil F7C-M Super Hornet Mk II" to "ANVL_Hornet_F7CM_Mk2",
            "Anvil Terrapin" to "ANVL_Terrapin",
            "MISC Prospector" to "MISC_Prospector",
            "Drake Vulture" to "DRAK_Vulture",
            "RSI Ursa Rover" to "RSI_Ursa_Rover",
            "Drake Dragonfly Black" to "DRAK_Dragonfly"
        )
        for ((name, cls) in sampleVehicles) {
            val key = ShipSilhouetteMatcher.findBestKey(entries, name, cls)
            assertNotNull("Expected silhouette match for $name ($cls)", key)
        }
    }

    @Test
    fun matchesCommonStarCitizenNamesAndClassNames() {
        assertNotNull(ShipSilhouetteMatcher.findBestKey(entries, "RSI Aurora Mk I MR", "RSI_Aurora_MR"))
        assertNotNull(ShipSilhouetteMatcher.findBestKey(entries, "Aegis Gladius Valiant", "AEGS_Gladius_Valiant"))
        assertNotNull(ShipSilhouetteMatcher.findBestKey(entries, "Drake Cutlass Black", "DRAK_Cutlass_Black"))
        assertNotNull(ShipSilhouetteMatcher.findBestKey(entries, "Anvil Carrack", "ANVL_Carrack"))
        assertNotNull(ShipSilhouetteMatcher.findBestKey(entries, "RSI Polaris", "RSI_Polaris"))
        assertNotNull(ShipSilhouetteMatcher.findBestKey(entries, "", "DRAK_Vulture"))

        // Exact Mk II Hornet should match F7C-M Super Hornet Mk II specifically
        val expectedHornetMk2 = entries.first { it.name == "F7C-M Super Hornet Mk II" }.key
        assertEquals(
            expectedHornetMk2,
            ShipSilhouetteMatcher.findBestKey(entries, "Anvil F7C-M Super Hornet Mk II", "ANVL_Hornet_F7CM_Mk2")
        )
    }

    @Test
    fun unknownShipReturnsNullToTriggerVehicleTypeFallback() {
        assertNull(ShipSilhouetteMatcher.findBestKey(entries, "Unmapped Prototype X999", "UNKN_Proto_X999"))
        assertNull(ShipSilhouetteMatcher.findBestKey(entries, "", ""))
    }
}
