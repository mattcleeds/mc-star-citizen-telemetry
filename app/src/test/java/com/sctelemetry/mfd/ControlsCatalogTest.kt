package com.sctelemetry.mfd

import com.sctelemetry.mfd.data.DemoTelemetrySimulator
import com.sctelemetry.mfd.ui.ControlsCatalog
import com.sctelemetry.mfd.ui.ControlsSituation
import com.sctelemetry.mfd.ui.ControlsSubPage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import sc.game.telemetry.v1.Api.TriggerableAction

class ControlsCatalogTest {

    private val demoActions = DemoTelemetrySimulator().listActions()

    @Test
    fun wipeVisorIsAlwaysPinnedFirstEvenWhenServerListIsEmpty() {
        for (sit in ControlsSituation.values()) {
            val pinnedEmpty = ControlsCatalog.resolvePinnedActions(emptyList(), sit)
            assertTrue(pinnedEmpty.isNotEmpty())
            assertEquals(ControlsCatalog.ACTION_WIPE_VISOR, pinnedEmpty.first().actionName)
            assertEquals("WIPE VISOR", pinnedEmpty.first().label)

            val pinnedDemo = ControlsCatalog.resolvePinnedActions(demoActions, sit)
            assertEquals(ControlsCatalog.ACTION_WIPE_VISOR, pinnedDemo.first().actionName)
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
    fun vehicleOperatorModesPrioritizeRelevantSections() {
        val mining = ControlsCatalog.buildSections(ControlsSubPage.MAIN, demoActions, ControlsSituation.VEHICLE_MINING)
        assertEquals("MINING OPERATIONS", mining.first().title)

        val salvage = ControlsCatalog.buildSections(ControlsSubPage.MAIN, demoActions, ControlsSituation.VEHICLE_SALVAGE)
        assertEquals("SALVAGE OPERATIONS", salvage.first().title)

        val nav = ControlsCatalog.buildSections(ControlsSubPage.MAIN, demoActions, ControlsSituation.VEHICLE_NAV)
        assertEquals("NAVIGATION & QUANTUM", nav.first().title)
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
