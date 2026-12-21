package com.sctelemetry.mfd

import com.sctelemetry.mfd.data.DemoTelemetrySimulator
import com.sctelemetry.mfd.ui.ControlsCatalog
import com.sctelemetry.mfd.ui.ControlsSituation
import com.sctelemetry.mfd.ui.ControlsSubPage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import sc.game.telemetry.v1.Api.TriggerableAction

class ControlsCatalogTest {

    private val demoActions = DemoTelemetrySimulator().listActions()

    private fun mainActionNames(situation: ControlsSituation): Set<String> =
        ControlsCatalog.buildSections(ControlsSubPage.MAIN, demoActions, situation)
            .flatMap { it.buttons }
            .map { it.actionName }
            .toSet()

    @Test
    fun wipeVisorIsAlwaysPinnedFirstAndScmFavouritesIncludeDoorsLockMobiglasCamera() {
        for (sit in ControlsSituation.values()) {
            val pinnedEmpty = ControlsCatalog.resolvePinnedActions(emptyList(), sit)
            assertTrue(pinnedEmpty.isNotEmpty())
            assertEquals(ControlsCatalog.ACTION_WIPE_VISOR, pinnedEmpty.first().actionName)
            assertEquals("WIPE VISOR", pinnedEmpty.first().label)

            val pinnedDemo = ControlsCatalog.resolvePinnedActions(demoActions, sit)
            assertEquals(ControlsCatalog.ACTION_WIPE_VISOR, pinnedDemo.first().actionName)
        }

        val scmPinned = ControlsCatalog.resolvePinnedActions(demoActions, ControlsSituation.VEHICLE_SCM_COMBAT)
            .map { it.actionName }
            .toSet()
        assertTrue(scmPinned.contains("v_doors_toggle_lock_all"))
        assertTrue(scmPinned.contains("pc_mobiglas"))
        assertTrue(scmPinned.contains("pc_camera_toggle"))
    }

    @Test
    fun mainNeverDuplicatesFavouritesAcrossAnySituation() {
        for (sit in ControlsSituation.values()) {
            val pinned = ControlsCatalog.resolvePinnedActions(demoActions, sit).map { it.actionName }.toSet()
            val main = mainActionNames(sit)
            val overlap = pinned.intersect(main)
            assertTrue("Expected no duplicates in $sit but found $overlap", overlap.isEmpty())
        }
    }

    @Test
    fun scmExcludesFpsQuantumMissileMiningSalvageAndSetScm() {
        val scm = mainActionNames(ControlsSituation.VEHICLE_SCM_COMBAT)
        val forbidden = listOf(
            "pc_weapon_reload", "pc_weapon_firemode", "pc_weapon_underbarrel",
            "pc_throw_grenade", "pc_holster_weapon", "pc_toggle_prone", "pc_flashlight",
            "v_master_mode_set_scm", "v_quantum_drive_engage",
            "v_missile_arm", "v_missile_cycle", "v_missile_salvo_increase",
            "v_mining_toggle_laser", "v_mining_switch_mode", "v_mining_module_1", "v_mining_module_2", "v_mining_jettison_cargo",
            "v_salvage_toggle_beam", "v_salvage_toggle_fracture", "v_salvage_toggle_gimbal", "v_salvage_cycle_modifiers"
        )
        for (f in forbidden) {
            assertFalse("SCM should exclude $f", scm.contains(f))
        }
        assertTrue(scm.contains("v_weapon_countermeasure_decoy_launch"))
        assertTrue(scm.contains("v_master_mode_set_nav"))
    }

    @Test
    fun navExcludesSetNavPowerWeaponsStaggerGimbalMissileMiningSalvage() {
        val nav = mainActionNames(ControlsSituation.VEHICLE_NAV)
        val forbidden = listOf(
            "v_master_mode_set_nav", "v_power_toggle_weapons",
            "v_weapon_staggered_fire", "v_weapon_cycle_gimbal_mode",
            "v_missile_arm", "v_missile_cycle", "v_missile_salvo_increase",
            "v_mining_toggle_laser", "v_mining_switch_mode", "v_mining_module_1", "v_mining_module_2", "v_mining_jettison_cargo",
            "v_salvage_toggle_beam", "v_salvage_toggle_fracture", "v_salvage_toggle_gimbal", "v_salvage_cycle_modifiers"
        )
        for (f in forbidden) {
            assertFalse("NAV should exclude $f", nav.contains(f))
        }
        assertTrue(nav.contains("v_quantum_drive_engage"))
        assertTrue(nav.contains("v_master_mode_set_scm"))
    }

    @Test
    fun missileScanningAndMiningFilterCorrectly() {
        val missile = mainActionNames(ControlsSituation.VEHICLE_MISSILE)
        assertTrue(missile.contains("v_missile_arm"))
        assertFalse(missile.contains("v_weapon_staggered_fire"))
        assertFalse(missile.contains("v_weapon_cycle_gimbal_mode"))
        assertFalse(missile.contains("v_master_mode_set_scm"))
        assertFalse(missile.contains("v_quantum_drive_engage"))
        assertFalse(missile.contains("v_mining_toggle_laser"))
        assertFalse(missile.contains("v_salvage_toggle_gimbal"))

        val scan = mainActionNames(ControlsSituation.VEHICLE_SCANNING)
        assertTrue(scan.contains("v_scanning_mode"))
        assertFalse(scan.contains("v_quantum_drive_engage"))
        assertFalse(scan.contains("v_weapon_staggered_fire"))
        assertFalse(scan.contains("v_missile_arm"))
        assertFalse(scan.contains("v_mining_toggle_laser"))
        assertFalse(scan.contains("v_salvage_toggle_beam"))

        val mining = mainActionNames(ControlsSituation.VEHICLE_MINING)
        assertTrue(mining.contains("v_mining_toggle_laser"))
        assertFalse(mining.contains("pc_flashlight"))
        assertFalse(mining.contains("v_quantum_drive_engage"))
        assertFalse(mining.contains("v_weapon_staggered_fire"))
        assertFalse(mining.contains("v_missile_arm"))
        assertFalse(mining.contains("v_salvage_toggle_beam"))
    }

    @Test
    fun groundAndGravLevFilterCorrectly() {
        val ground = mainActionNames(ControlsSituation.VEHICLE_GROUND)
        val groundForbidden = listOf(
            "pc_weapon_reload", "pc_flashlight", "v_salvage_toggle_gimbal",
            "v_quantum_drive_engage", "v_toggle_vtol", "v_ifcs_toggle_vector_decoupling",
            "v_ifcs_toggle_gforce_safety", "v_ifcs_reset_gmeter_max",
            "v_master_mode_set_scm", "v_master_mode_set_nav", "v_master_mode_set_stealth",
            "v_mining_jettison_cargo"
        )
        for (f in groundForbidden) {
            assertFalse("GROUND should exclude $f", ground.contains(f))
        }

        val grav = mainActionNames(ControlsSituation.VEHICLE_GRAVLEV)
        val gravForbidden = listOf(
            "pc_weapon_reload", "pc_flashlight", "v_salvage_toggle_gimbal",
            "v_quantum_drive_engage",
            "v_master_mode_set_scm", "v_master_mode_set_nav", "v_master_mode_set_stealth",
            "v_mining_toggle_laser", "v_mining_switch_mode", "v_mining_module_1", "v_mining_module_2", "v_mining_jettison_cargo",
            "v_salvage_toggle_beam", "v_salvage_toggle_fracture", "v_salvage_cycle_modifiers"
        )
        for (f in gravForbidden) {
            assertFalse("GRAVLEV should exclude $f", grav.contains(f))
        }
    }

    @Test
    fun onFootTeamCombatPrioritizesCombatActionsAndTacticalEmotes() {
        val sections = ControlsCatalog.buildSections(
            subPage = ControlsSubPage.MAIN,
            actions = demoActions,
            situation = ControlsSituation.ON_FOOT_COMBAT
        )

        assertTrue(sections.size >= 2)
        assertEquals("TEAM COMBAT ACTIONS", sections[0].title)
        assertEquals("TACTICAL TEAM EMOTES", sections[1].title)
        assertTrue(sections[0].buttons.any { it.actionName == "pc_weapon_reload" })
        assertTrue(sections[1].buttons.any { it.actionName == "emote_point" })
        assertTrue(sections[1].buttons.any { it.actionName == "emote_salute" })
    }

    @Test
    fun emotesSubPageIncludesAllEmotesAndExcludesShipActions() {
        val sections = ControlsCatalog.buildSections(
            subPage = ControlsSubPage.EMOTES,
            actions = demoActions,
            situation = ControlsSituation.VEHICLE_SCM_COMBAT
        )

        val allEmoteNames = sections.flatMap { it.buttons }.map { it.actionName }
        assertTrue(allEmoteNames.isNotEmpty())
        assertTrue(allEmoteNames.all { it.startsWith("emote_") })
        assertTrue(allEmoteNames.contains("emote_wave"))
        assertTrue(allEmoteNames.contains("emote_dance"))
    }

    @Test
    fun unknownLiveServerActionStillAppearsViaFallback() {
        val custom = listOf(
            TriggerableAction.newBuilder()
                .setActionName("v_custom_future_subsystem")
                .setCategory("Experimental")
                .setHoldable(false)
                .build()
        )
        val sections = ControlsCatalog.buildSections(ControlsSubPage.MAIN, custom, ControlsSituation.VEHICLE_SCM_COMBAT)
        assertTrue(sections.flatMap { it.buttons }.any { it.actionName == "v_custom_future_subsystem" })
    }
}
