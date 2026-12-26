package com.sctelemetry.mfd.ui

import sc.game.telemetry.v1.Api.TriggerableAction
import java.util.Locale

data class ControlButtonSpec(
    val actionName: String,
    val label: String,
    val holdable: Boolean = false,
    val highlighted: Boolean = false
)

data class ControlSection(
    val title: String,
    val buttons: List<ControlButtonSpec>
)

/**
 * Classifies and curates Star Citizen ListTriggerableActions into:
 * - Always-pinned Favourites bar (WIPE VISOR + key situational shortcuts)
 * - Situational MAIN sections (with strict per-mode filtering & zero duplicates from Favourites)
 * - Dedicated EMOTES catalog
 * - Unfiltered ALL actions fallback
 */
object ControlsCatalog {

    const val ACTION_WIPE_VISOR = "visor_wipe"

    private val TACTICAL_EMOTE_KEYWORDS = listOf(
        "point", "attention", "salute", "wait", "stop", "forward", "advance",
        "agree", "disagree", "threaten", "gloat", "signal", "halt", "go", "hold"
    )

    private val SOCIAL_EMOTE_KEYWORDS = listOf(
        "wave", "greet", "hello", "bow", "cheer", "clap", "thank", "welcome", "come"
    )

    fun resolveEffectiveControlsKey(
        situation: ControlsSituation,
        seatRole: SeatRole = SeatRole.NONE,
        customLayout: CustomControlsLayout? = null
    ): String {
        val map = customLayout?.situations
        if (map != null) {
            if (seatRole == SeatRole.COPILOT && map["VEHICLE_COPILOT"]?.enabled == true) {
                return "VEHICLE_COPILOT"
            }
            if (seatRole == SeatRole.GUNNER && map["VEHICLE_GUNNER"]?.enabled == true) {
                return "VEHICLE_GUNNER"
            }
        }
        return situation.name
    }

    private fun getActiveCustomSituation(
        situation: ControlsSituation,
        seatRole: SeatRole,
        customLayout: CustomControlsLayout?
    ): CustomSituationLayout? {
        val map = customLayout?.situations ?: return null
        val key = resolveEffectiveControlsKey(situation, seatRole, customLayout)
        val entry = map[key]
        return if (entry != null && entry.enabled) entry else null
    }

    fun resolvePinnedActions(
        actions: List<TriggerableAction>,
        situation: ControlsSituation,
        customLayout: CustomControlsLayout? = null,
        seatRole: SeatRole = SeatRole.NONE
    ): List<ControlButtonSpec> {
        val labelOverrides = customLayout?.labels.orEmpty()
        val customSit = getActiveCustomSituation(situation, seatRole, customLayout)
        if (customSit != null) {
            val byName = actions.associateBy { it.actionName }
            val result = mutableListOf<ControlButtonSpec>()
            val used = mutableSetOf<String>()
            for (actionName in customSit.pinned) {
                if (actionName.isBlank() || !used.add(actionName)) continue
                val matched = byName[actionName]
                val lower = actionName.lowercase(Locale.US)
                val isWipe = lower == ACTION_WIPE_VISOR || (lower.contains("visor") && lower.contains("wipe"))
                val label = labelOverrides[actionName]?.takeIf { it.isNotBlank() }
                    ?: if (isWipe) "WIPE VISOR" else TelemetryFormatters.formatActionLabel(actionName)
                result.add(
                    ControlButtonSpec(
                        actionName = actionName,
                        label = label,
                        holdable = matched?.holdable == true,
                        highlighted = isWipe
                    )
                )
            }
            return result
        }

        val result = mutableListOf<ControlButtonSpec>()
        val used = mutableSetOf<String>()

        fun addMatch(
            fallbackName: String?,
            fallbackLabel: String,
            fallbackHoldable: Boolean = false,
            highlighted: Boolean = false,
            matcher: (TriggerableAction) -> Boolean
        ) {
            val matched = actions.firstOrNull { !used.contains(it.actionName) && matcher(it) }
            if (matched != null) {
                used.add(matched.actionName)
                val customLabel = labelOverrides[matched.actionName]?.takeIf { it.isNotBlank() }
                result.add(
                    ControlButtonSpec(
                        actionName = matched.actionName,
                        label = customLabel ?: fallbackLabel,
                        holdable = matched.holdable,
                        highlighted = highlighted
                    )
                )
            } else if (fallbackName != null && used.add(fallbackName)) {
                val customLabel = labelOverrides[fallbackName]?.takeIf { it.isNotBlank() }
                result.add(
                    ControlButtonSpec(
                        actionName = fallbackName,
                        label = customLabel ?: fallbackLabel,
                        holdable = fallbackHoldable,
                        highlighted = highlighted
                    )
                )
            }
        }

        // 1. Wipe Visor is ALWAYS pinned first on every Control screen
        addMatch(
            fallbackName = ACTION_WIPE_VISOR,
            fallbackLabel = "WIPE VISOR",
            highlighted = true
        ) { a ->
            val n = a.actionName.lowercase(Locale.US)
            n == ACTION_WIPE_VISOR || (n.contains("visor") && n.contains("wipe"))
        }

        val isOnFoot = situation == ControlsSituation.ON_FOOT_EXPLORE ||
            situation == ControlsSituation.ON_FOOT_COMBAT

        if (isOnFoot) {
            addMatch(null, "FLASHLIGHT") { a ->
                val n = a.actionName.lowercase(Locale.US)
                n.contains("flashlight") || n.contains("headlamp") || n == "pc_lights"
            }
            addMatch(null, "HELMET") { a ->
                a.actionName.lowercase(Locale.US).contains("helmet")
            }
            addMatch(null, "MEDPEN") { a ->
                val n = a.actionName.lowercase(Locale.US)
                n.contains("medpen") || n.contains("heal")
            }
            addMatch(null, "MOBIGLAS") { a ->
                a.actionName.lowercase(Locale.US).contains("mobiglas")
            }
            addMatch(null, "CAMERA") { a ->
                a.actionName.lowercase(Locale.US).contains("camera")
            }
        } else {
            val isGroundOrGrav = situation == ControlsSituation.VEHICLE_GROUND ||
                situation == ControlsSituation.VEHICLE_GRAVLEV

            addMatch(null, "LIGHTS") { a ->
                val n = a.actionName.lowercase(Locale.US)
                n == "v_lights" || (n.startsWith("v_") && n.contains("light") && !n.contains("night_vision"))
            }
            addMatch(null, "PING") { a ->
                val n = a.actionName.lowercase(Locale.US)
                n.contains("invoke_ping") || n.contains("ping")
            }
            if (!isGroundOrGrav) {
                addMatch(null, "GEAR") { a ->
                    val n = a.actionName.lowercase(Locale.US)
                    n.contains("landing_system") || n.contains("landing_gear")
                }
            }
            addMatch(null, "DOORS") { a ->
                val n = a.actionName.lowercase(Locale.US)
                n == "v_doors_toggle_all" || (n.contains("door") && !n.contains("lock"))
            }
            addMatch(null, "DOOR LOCKS") { a ->
                val n = a.actionName.lowercase(Locale.US)
                n == "v_doors_toggle_lock_all" || (n.contains("door") && n.contains("lock"))
            }
            addMatch(null, "MOBIGLAS") { a ->
                a.actionName.lowercase(Locale.US).contains("mobiglas")
            }
            addMatch(null, "CAMERA") { a ->
                a.actionName.lowercase(Locale.US).contains("camera")
            }
        }

        return result
    }

    fun buildSections(
        subPage: ControlsSubPage,
        actions: List<TriggerableAction>,
        situation: ControlsSituation,
        customLayout: CustomControlsLayout? = null,
        seatRole: SeatRole = SeatRole.NONE
    ): List<ControlSection> {
        val realActions = actions.filterNot { it.actionName.startsWith("demo_") }
        val labels = customLayout?.labels.orEmpty()
        return when (subPage) {
            ControlsSubPage.MAIN -> buildMainSections(realActions, situation, customLayout, seatRole)
            ControlsSubPage.EMOTES -> buildEmoteSections(realActions, labels)
            ControlsSubPage.ALL -> buildAllSections(realActions, labels)
        }
    }

    fun buildEmoteSections(
        actions: List<TriggerableAction>,
        labelOverrides: Map<String, String> = emptyMap()
    ): List<ControlSection> {
        val emotes = actions.filter { isEmoteAction(it) }
        if (emotes.isEmpty()) return emptyList()

        val tactical = mutableListOf<ControlButtonSpec>()
        val social = mutableListOf<ControlButtonSpec>()
        val other = mutableListOf<ControlButtonSpec>()

        for (a in emotes) {
            val n = a.actionName.lowercase(Locale.US)
            val spec = toSpec(a, labelOverrides)
            when {
                TACTICAL_EMOTE_KEYWORDS.any { n.contains(it) } -> tactical.add(spec)
                SOCIAL_EMOTE_KEYWORDS.any { n.contains(it) } -> social.add(spec)
                else -> other.add(spec)
            }
        }

        return buildList {
            if (tactical.isNotEmpty()) add(ControlSection("TACTICAL & TEAM SIGNALS", tactical))
            if (social.isNotEmpty()) add(ControlSection("SOCIAL & GREETINGS", social))
            if (other.isNotEmpty()) add(ControlSection("EXPRESSIONS & ACTIONS", other))
        }
    }

    fun buildAllSections(
        actions: List<TriggerableAction>,
        labelOverrides: Map<String, String> = emptyMap()
    ): List<ControlSection> {
        if (actions.isEmpty()) return emptyList()
        return actions
            .groupBy { it.category.ifBlank { "GENERAL" }.uppercase(Locale.US) }
            .map { (cat, list) -> ControlSection(cat, list.map { toSpec(it, labelOverrides) }) }
    }

    private fun buildMainSections(
        actions: List<TriggerableAction>,
        situation: ControlsSituation,
        customLayout: CustomControlsLayout?,
        seatRole: SeatRole
    ): List<ControlSection> {
        if (actions.isEmpty()) return emptyList()

        val labelOverrides = customLayout?.labels.orEmpty()
        val pinnedNames = resolvePinnedActions(actions, situation, customLayout, seatRole).map { it.actionName }.toSet()
        val customSit = getActiveCustomSituation(situation, seatRole, customLayout)
        if (customSit != null) {
            val byName = actions.associateBy { it.actionName }
            val placed = pinnedNames.toMutableSet()
            val out = mutableListOf<ControlSection>()
            for (sec in customSit.sections) {
                val buttons = mutableListOf<ControlButtonSpec>()
                for (name in sec.actions) {
                    if (name.isBlank() || placed.contains(name)) continue
                    val raw = byName[name] ?: continue
                    placed.add(name)
                    buttons.add(toSpec(raw, labelOverrides))
                }
                if (buttons.isNotEmpty()) {
                    out.add(ControlSection(sec.title.uppercase(Locale.US), buttons))
                }
            }
            return out
        }

        val eligible = actions.filter { a ->
            !pinnedNames.contains(a.actionName) && !isExcludedInSituation(a, situation)
        }
        if (eligible.isEmpty()) return emptyList()

        val sections = mutableListOf<ControlSection>()
        val placed = mutableSetOf<String>()

        fun addSection(title: String, predicate: (TriggerableAction) -> Boolean) {
            val matched = eligible.filter { !placed.contains(it.actionName) && predicate(it) }
            if (matched.isNotEmpty()) {
                matched.forEach { placed.add(it.actionName) }
                sections.add(ControlSection(title, matched.map { toSpec(it, labelOverrides) }))
            }
        }

        when (situation) {
            ControlsSituation.ON_FOOT_COMBAT -> {
                addSection("TEAM COMBAT ACTIONS") { isOnFootCombatAction(it) }
                addSection("TACTICAL TEAM EMOTES") { isTacticalEmote(it) }
                addSection("SUIT & FIELD UTILITY") { isOnFootUtilityAction(it) }
            }
            ControlsSituation.ON_FOOT_EXPLORE -> {
                addSection("SUIT & UTILITY") { isOnFootUtilityAction(it) }
                addSection("QUICK SOCIAL EMOTES") { isSocialEmote(it) || isTacticalEmote(it) }
                addSection("PERSONAL COMBAT READINESS") { isOnFootCombatAction(it) }
            }
            ControlsSituation.VEHICLE_SCM_COMBAT,
            ControlsSituation.VEHICLE_TURRET -> {
                addSection("WEAPONS & COUNTERMEASURES") { isVehicleCombatAction(it) }
                addSection("POWER & MASTER MODES") { isPowerAction(it) || isMasterModeAction(it) }
                addSection("FLIGHT & SHIP SYSTEMS") { isFlightAction(it) || isShipSystemAction(it) || isScanningAction(it) }
            }
            ControlsSituation.VEHICLE_MISSILE -> {
                addSection("MISSILE & ORDNANCE OPS") { isMissileAction(it) || isVehicleCombatAction(it) }
                addSection("POWER & MASTER MODES") { isPowerAction(it) || isMasterModeAction(it) }
                addSection("SHIP SYSTEMS") { isShipSystemAction(it) || isFlightAction(it) }
            }
            ControlsSituation.VEHICLE_NAV -> {
                addSection("NAVIGATION & QUANTUM") { isNavQuantumAction(it) || isMasterModeAction(it) }
                addSection("FLIGHT & IFCS") { isFlightAction(it) }
                addSection("SHIP SYSTEMS & POWER") { isShipSystemAction(it) || isPowerAction(it) }
            }
            ControlsSituation.VEHICLE_SCANNING -> {
                addSection("SCANNING & SENSORS") { isScanningAction(it) || isSensorPowerAction(it) }
                addSection("FLIGHT & SHIP SYSTEMS") { isFlightAction(it) || isShipSystemAction(it) || isMasterModeAction(it) }
                addSection("POWER") { isPowerAction(it) }
            }
            ControlsSituation.VEHICLE_MINING -> {
                addSection("MINING OPERATIONS") { isMiningAction(it) }
                addSection("SCANNING & STATION-KEEPING") { isScanningAction(it) || isFlightAction(it) }
                addSection("SHIP SYSTEMS & POWER") { isShipSystemAction(it) || isPowerAction(it) || isMasterModeAction(it) }
            }
            ControlsSituation.VEHICLE_SALVAGE -> {
                addSection("SALVAGE OPERATIONS") { isSalvageAction(it) }
                addSection("HOVER & SHIP SYSTEMS") { isFlightAction(it) || isShipSystemAction(it) }
                addSection("POWER & MASTER MODES") { isPowerAction(it) || isMasterModeAction(it) }
            }
            ControlsSituation.VEHICLE_REFUEL -> {
                addSection("REFUEL & FLIGHT") { isRefuelAction(it) || isFlightAction(it) }
                addSection("SHIP SYSTEMS & POWER") { isShipSystemAction(it) || isPowerAction(it) }
            }
            ControlsSituation.VEHICLE_GROUND -> {
                addSection("GROUND VEHICLE SYSTEMS") { isShipSystemAction(it) || isGroundFlightAction(it) }
                addSection("WEAPONS & TURRET") { isVehicleCombatAction(it) || isScanningAction(it) }
                addSection("POWER") { isPowerAction(it) }
            }
            ControlsSituation.VEHICLE_GRAVLEV -> {
                addSection("GRAVLEV SYSTEMS & FLIGHT") { isShipSystemAction(it) || isFlightAction(it) || isGroundFlightAction(it) }
                addSection("WEAPONS & SENSORS") { isVehicleCombatAction(it) || isScanningAction(it) }
                addSection("POWER") { isPowerAction(it) }
            }
        }

        // Graceful fallback for unknown future live actions (already pre-filtered by isExcludedInSituation)
        val isOnFoot = situation == ControlsSituation.ON_FOOT_EXPLORE || situation == ControlsSituation.ON_FOOT_COMBAT
        addSection("OTHER CONTEXT ACTIONS") { a ->
            if (isEmoteAction(a)) return@addSection false
            val n = a.actionName.lowercase(Locale.US)
            if (isOnFoot) !n.startsWith("v_") else n.startsWith("v_")
        }

        return sections
    }

    private fun isExcludedInSituation(action: TriggerableAction, situation: ControlsSituation): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        val isOnFoot = situation == ControlsSituation.ON_FOOT_EXPLORE || situation == ControlsSituation.ON_FOOT_COMBAT
        if (isOnFoot) {
            return n.startsWith("v_")
        }

        // All seated vehicle modes exclude on-foot FPS actions, flashlight, helmet/medpen/interaction
        if (isOnFootCombatAction(action) || n.contains("flashlight") || n.contains("headlamp")) {
            return true
        }
        if (n.startsWith("pc_") && !n.contains("mobiglas") && !n.contains("camera")) {
            return true
        }

        val isQuantum = n.contains("quantum") || n.contains("qt_")
        val isWeaponStaggerOrGimbal = n.contains("stagger") || (n.contains("gimbal") && !isSalvageAction(action))
        val isPowerWeapons = n.contains("power") && n.contains("weapon")

        return when (situation) {
            ControlsSituation.VEHICLE_SCM_COMBAT,
            ControlsSituation.VEHICLE_TURRET -> {
                n.contains("master_mode_set_scm") ||
                    isQuantum ||
                    isMissileAction(action) ||
                    isMiningAction(action) ||
                    isSalvageAction(action)
            }
            ControlsSituation.VEHICLE_NAV -> {
                n.contains("master_mode_set_nav") ||
                    isPowerWeapons ||
                    isWeaponStaggerOrGimbal ||
                    isMissileAction(action) ||
                    isMiningAction(action) ||
                    isSalvageAction(action)
            }
            ControlsSituation.VEHICLE_MISSILE -> {
                n.contains("master_mode_set_scm") ||
                    isWeaponStaggerOrGimbal ||
                    isQuantum ||
                    isMiningAction(action) ||
                    isSalvageAction(action)
            }
            ControlsSituation.VEHICLE_SCANNING -> {
                isQuantum ||
                    isWeaponStaggerOrGimbal ||
                    isMissileAction(action) ||
                    isMiningAction(action) ||
                    isSalvageAction(action)
            }
            ControlsSituation.VEHICLE_MINING -> {
                isQuantum ||
                    isWeaponStaggerOrGimbal ||
                    isMissileAction(action) ||
                    isSalvageAction(action)
            }
            ControlsSituation.VEHICLE_SALVAGE -> {
                isQuantum ||
                    isWeaponStaggerOrGimbal ||
                    isMissileAction(action) ||
                    isMiningAction(action)
            }
            ControlsSituation.VEHICLE_REFUEL -> {
                isWeaponStaggerOrGimbal ||
                    isMissileAction(action) ||
                    isMiningAction(action) ||
                    isSalvageAction(action)
            }
            ControlsSituation.VEHICLE_GROUND -> {
                isQuantum ||
                    n.contains("vtol") ||
                    n.contains("decoupling") ||
                    n.contains("gforce") ||
                    n.contains("gmeter") ||
                    isMasterModeAction(action) ||
                    isMiningAction(action) ||
                    isSalvageAction(action)
            }
            ControlsSituation.VEHICLE_GRAVLEV -> {
                isQuantum ||
                    isMasterModeAction(action) ||
                    isMiningAction(action) ||
                    isSalvageAction(action)
            }
            else -> false
        }
    }

    fun isEmoteAction(action: TriggerableAction): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        return n.startsWith("emote_") || c.contains("emote")
    }

    private fun isTacticalEmote(action: TriggerableAction): Boolean =
        isEmoteAction(action) && TACTICAL_EMOTE_KEYWORDS.any { action.actionName.lowercase(Locale.US).contains(it) }

    private fun isSocialEmote(action: TriggerableAction): Boolean =
        isEmoteAction(action) && SOCIAL_EMOTE_KEYWORDS.any { action.actionName.lowercase(Locale.US).contains(it) }

    private fun isOnFootCombatAction(action: TriggerableAction): Boolean {
        if (isEmoteAction(action)) return false
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        if (n.startsWith("v_")) return false
        return c.contains("combat") || c.contains("weapon") || c.contains("fps") ||
            n.contains("weapon") || n.contains("reload") || n.contains("firemode") ||
            n.contains("grenade") || n.contains("underbarrel") || n.contains("holster") ||
            n.contains("medpen") || n.contains("prone") || n.contains("crouch") || n.contains("melee")
    }

    private fun isOnFootUtilityAction(action: TriggerableAction): Boolean {
        if (isEmoteAction(action) || isOnFootCombatAction(action)) return false
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        if (n.startsWith("v_")) return false
        return c.contains("player") || c.contains("suit") || c.contains("eva") ||
            n.startsWith("pc_") || n == ACTION_WIPE_VISOR || n.contains("visor") ||
            n.contains("helmet") || n.contains("mobiglas") || n.contains("flashlight") ||
            n.contains("camera") || n.contains("interact")
    }

    private fun isVehicleCombatAction(action: TriggerableAction): Boolean {
        if (isEmoteAction(action) || isOnFootCombatAction(action) || isSalvageAction(action) || isMiningAction(action) || isMissileAction(action)) {
            return false
        }
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        if (!n.startsWith("v_")) return false
        return c.contains("combat") || c.contains("weapon") || c.contains("turret") ||
            n.contains("countermeasure") || n.contains("decoy") || n.contains("noise") ||
            n.contains("weapon") || n.contains("gimbal") || n.contains("stagger") || n.contains("target")
    }

    private fun isMissileAction(action: TriggerableAction): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        return c.contains("missile") || n.contains("missile") || n.contains("salvo")
    }

    private fun isNavQuantumAction(action: TriggerableAction): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        return c.contains("nav") || c.contains("quantum") ||
            n.contains("quantum") || n.contains("qt_") || n.contains("atc") ||
            n.contains("landing") || n.contains("cruise")
    }

    private fun isScanningAction(action: TriggerableAction): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        return c.contains("scan") || c.contains("radar") || n.contains("ping") || n.contains("scan")
    }

    private fun isSensorPowerAction(action: TriggerableAction): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        if (!n.startsWith("v_")) return false
        return n.contains("sensor") || n.contains("radar") || n.contains("night_vision") || n.contains("light")
    }

    private fun isMiningAction(action: TriggerableAction): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        return c.contains("mining") || n.contains("mining") || n.contains("mine_")
    }

    private fun isSalvageAction(action: TriggerableAction): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        return c.contains("salvage") || n.contains("salvage")
    }

    private fun isRefuelAction(action: TriggerableAction): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        return c.contains("refuel") || n.contains("refuel")
    }

    private fun isMasterModeAction(action: TriggerableAction): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        return c.contains("master") || n.contains("master_mode")
    }

    private fun isPowerAction(action: TriggerableAction): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        return c.contains("power") || n.contains("power")
    }

    private fun isFlightAction(action: TriggerableAction): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        return c.contains("flight") || n.contains("ifcs") || n.contains("landing") || n.contains("vtol") || n.contains("atc")
    }

    private fun isGroundFlightAction(action: TriggerableAction): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        return n.contains("cruise") || n.contains("speed_limiter") || n.contains("brake") || n.contains("horn")
    }

    private fun isShipSystemAction(action: TriggerableAction): Boolean {
        val n = action.actionName.lowercase(Locale.US)
        val c = action.category.lowercase(Locale.US)
        if (!n.startsWith("v_")) return false
        return c.contains("ship system") || c.contains("vehicle") ||
            n.contains("lights") || n.contains("door") || n.contains("night_vision") || n.contains("flightready")
    }

    private fun toSpec(
        action: TriggerableAction,
        labelOverrides: Map<String, String> = emptyMap()
    ): ControlButtonSpec = ControlButtonSpec(
        actionName = action.actionName,
        label = labelOverrides[action.actionName]?.takeIf { it.isNotBlank() }
            ?: TelemetryFormatters.formatActionLabel(action.actionName),
        holdable = action.holdable
    )
}
