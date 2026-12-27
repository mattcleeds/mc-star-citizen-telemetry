package com.sctelemetry.mfd

import com.sctelemetry.mfd.ui.ControlsCatalog
import com.sctelemetry.mfd.ui.ControlsSituation
import com.sctelemetry.mfd.ui.ControlsSubPage
import com.sctelemetry.mfd.ui.CustomControlSection
import com.sctelemetry.mfd.ui.CustomControlsLayout
import com.sctelemetry.mfd.ui.CustomSituationLayout
import com.sctelemetry.mfd.ui.SeatRole
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import sc.game.telemetry.v1.Api.TriggerableAction

class ControlsCatalogTest {

    private fun act(name: String, category: String, holdable: Boolean = false): TriggerableAction =
        TriggerableAction.newBuilder()
            .setActionName(name)
            .setCategory(category)
            .setHoldable(holdable)
            .build()

    private val sampleActions = listOf(
        act("visor_wipe", "On Foot - All"),
        act("pc_mobiglas", "General"),
        act("pc_camera_toggle", "Camera"),
        act("v_doors_toggle_all", "Vehicle - Cockpit"),
        act("v_doors_toggle_lock_all", "Vehicle - Cockpit"),
        act("v_lights", "Vehicle - Cockpit"),
        act("v_toggle_night_vision", "Vehicle - Cockpit"),
        act("v_toggle_landing_system", "Vehicle - Flight"),
        act("v_toggle_vtol", "Vehicle - Flight"),
        act("v_ifcs_toggle_vector_decoupling", "Vehicle - Flight"),
        act("v_ifcs_toggle_gforce_safety", "Vehicle - Flight"),
        act("v_ifcs_reset_gmeter_max", "Vehicle - Flight"),
        act("v_master_mode_set_scm", "Vehicle - Flight"),
        act("v_master_mode_set_nav", "Vehicle - Flight"),
        act("v_master_mode_set_stealth", "Vehicle - Flight"),
        act("v_quantum_drive_engage", "Vehicle - Quantum", true),
        act("v_power_toggle_weapons", "Vehicle - Power"),
        act("v_power_toggle_shields", "Vehicle - Power"),
        act("v_weapon_countermeasure_decoy_launch", "Vehicle - Weapons"),
        act("v_weapon_staggered_fire", "Vehicle - Weapons"),
        act("v_weapon_cycle_gimbal_mode", "Vehicle - Weapons"),
        act("v_missile_arm", "Vehicle - Missiles"),
        act("v_missile_cycle", "Vehicle - Missiles"),
        act("v_missile_salvo_increase", "Vehicle - Missiles"),
        act("v_scanning_mode", "Vehicle - Scanning"),
        act("v_invoke_ping", "Vehicle - Scanning"),
        act("v_mining_toggle_laser", "Vehicle - Mining"),
        act("v_mining_switch_mode", "Vehicle - Mining"),
        act("v_mining_module_1", "Vehicle - Mining"),
        act("v_mining_module_2", "Vehicle - Mining"),
        act("v_mining_jettison_cargo", "Vehicle - Mining", true),
        act("v_salvage_toggle_beam", "Vehicle - Salvage"),
        act("v_salvage_toggle_fracture", "Vehicle - Salvage"),
        act("v_salvage_toggle_gimbal", "Vehicle - Salvage"),
        act("v_salvage_cycle_modifiers", "Vehicle - Salvage"),
        act("pc_weapon_reload", "On Foot - Combat"),
        act("pc_weapon_firemode", "On Foot - Combat"),
        act("pc_weapon_underbarrel", "On Foot - Combat"),
        act("pc_throw_grenade", "On Foot - Combat"),
        act("pc_holster_weapon", "On Foot - Combat"),
        act("pc_toggle_prone", "On Foot - Movement"),
        act("pc_flashlight", "On Foot - All"),
        act("emote_point", "Emotes"),
        act("emote_salute", "Emotes"),
        act("emote_wave", "Emotes"),
        act("emote_dance", "Emotes")
    )

    private fun mainActionNames(situation: ControlsSituation): Set<String> =
        ControlsCatalog.buildSections(ControlsSubPage.MAIN, sampleActions, situation)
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

            val pinnedSample = ControlsCatalog.resolvePinnedActions(sampleActions, sit)
            assertEquals(ControlsCatalog.ACTION_WIPE_VISOR, pinnedSample.first().actionName)
        }

        val scmPinned = ControlsCatalog.resolvePinnedActions(sampleActions, ControlsSituation.VEHICLE_SCM_COMBAT)
            .map { it.actionName }
            .toSet()
        assertTrue(scmPinned.contains("v_doors_toggle_lock_all"))
        assertTrue(scmPinned.contains("pc_mobiglas"))
        assertTrue(scmPinned.contains("pc_camera_toggle"))
    }

    @Test
    fun mainNeverDuplicatesFavouritesAcrossAnySituation() {
        for (sit in ControlsSituation.values()) {
            val pinned = ControlsCatalog.resolvePinnedActions(sampleActions, sit).map { it.actionName }.toSet()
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
            actions = sampleActions,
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
            actions = sampleActions,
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

    @Test
    fun customControlsLayoutSupportsLabelsDeduplicationAndOptionalCopilotGunnerOverrides() {
        val layout = CustomControlsLayout(
            schemaVersion = 1,
            updatedAt = "2026-12-26T15:00:00Z",
            labels = mapOf("v_lights" to "HEADLIGHTS"),
            situations = mapOf(
                "VEHICLE_SCM_COMBAT" to CustomSituationLayout(
                    enabled = true,
                    pinned = listOf("visor_wipe", "v_lights"),
                    sections = listOf(
                        CustomControlSection(
                            title = "CUSTOM COMBAT",
                            actions = listOf("v_weapon_countermeasure_decoy_launch", "v_lights")
                        )
                    )
                ),
                "VEHICLE_COPILOT" to CustomSituationLayout(
                    enabled = true,
                    pinned = listOf("visor_wipe", "v_doors_toggle_lock_all"),
                    sections = listOf(
                        CustomControlSection(
                            title = "COPILOT DECK",
                            actions = listOf("v_power_toggle_shields", "v_power_toggle_weapons")
                        )
                    )
                ),
                "VEHICLE_GUNNER" to CustomSituationLayout(
                    enabled = false,
                    pinned = listOf("visor_wipe"),
                    sections = emptyList()
                )
            )
        )

        val scmPinned = ControlsCatalog.resolvePinnedActions(
            sampleActions,
            ControlsSituation.VEHICLE_SCM_COMBAT,
            customLayout = layout,
            seatRole = SeatRole.PILOT
        )
        assertEquals(listOf("visor_wipe", "v_lights"), scmPinned.map { it.actionName })
        assertEquals("HEADLIGHTS", scmPinned[1].label)

        val scmSections = ControlsCatalog.buildSections(
            ControlsSubPage.MAIN,
            sampleActions,
            ControlsSituation.VEHICLE_SCM_COMBAT,
            customLayout = layout,
            seatRole = SeatRole.PILOT
        )
        assertEquals(1, scmSections.size)
        assertEquals("CUSTOM COMBAT", scmSections[0].title)
        assertEquals(listOf("v_weapon_countermeasure_decoy_launch"), scmSections[0].buttons.map { it.actionName })

        // Optional Copilot seat override takes precedence across any operator mode
        val cpPinned = ControlsCatalog.resolvePinnedActions(
            sampleActions,
            ControlsSituation.VEHICLE_NAV,
            customLayout = layout,
            seatRole = SeatRole.COPILOT
        )
        assertEquals(listOf("visor_wipe", "v_doors_toggle_lock_all"), cpPinned.map { it.actionName })
        val cpSections = ControlsCatalog.buildSections(
            ControlsSubPage.MAIN,
            sampleActions,
            ControlsSituation.VEHICLE_NAV,
            customLayout = layout,
            seatRole = SeatRole.COPILOT
        )
        assertEquals("COPILOT DECK", cpSections[0].title)

        // Disabled Gunner override falls back to automatic VEHICLE_TURRET defaults
        assertEquals(
            "VEHICLE_TURRET",
            ControlsCatalog.resolveEffectiveControlsKey(ControlsSituation.VEHICLE_TURRET, SeatRole.GUNNER, layout)
        )
    }
}
