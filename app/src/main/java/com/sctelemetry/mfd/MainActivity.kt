package com.sctelemetry.mfd

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.WindowManager
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.sctelemetry.mfd.data.ActionTriggerResult
import com.sctelemetry.mfd.data.ConnectionConfig
import com.sctelemetry.mfd.data.ConnectionStatus
import com.sctelemetry.mfd.data.TelemetryRepository
import com.sctelemetry.mfd.data.TelemetrySnapshot
import com.sctelemetry.mfd.databinding.ActivityMainBinding
import com.sctelemetry.mfd.ui.AutoContext
import com.sctelemetry.mfd.ui.AutoModeController
import com.sctelemetry.mfd.ui.DeckBuilder
import com.sctelemetry.mfd.ui.MfdTab
import com.sctelemetry.mfd.ui.TelemetryFormatters
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import sc.game.telemetry.v1.Api.TriggerGameActionStatus
import sc.game.telemetry.v1.Types.ActorFrame
import sc.game.telemetry.v1.Types.Availability
import sc.game.telemetry.v1.Types.Countermeasures
import sc.game.telemetry.v1.Types.GameFrame
import sc.game.telemetry.v1.Types.QuantumTravelState
import sc.game.telemetry.v1.Types.VehicleAnnunciator
import sc.game.telemetry.v1.Types.VehicleComponentDeploymentState
import sc.game.telemetry.v1.Types.VehicleDoorState
import sc.game.telemetry.v1.Types.VehicleState
import sc.game.telemetry.v1.Types.WeaponsFrame
import java.util.Locale
import kotlin.math.roundToInt

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var config: ConnectionConfig

    private val autoModeController = AutoModeController()
    private val uiScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val statusJobs = mutableListOf<Job>()
    private val uiHandler = Handler(Looper.getMainLooper())

    private var activeTab = MfdTab.OVERVIEW
    private var lastRenderedSeq = -1L

    private var colorCyan = 0
    private var colorGreen = 0
    private var colorAmber = 0
    private var colorRed = 0
    private var colorTextPrimary = 0
    private var colorTextSecondary = 0
    private var colorTextMuted = 0

    private val refreshTick = object : Runnable {
        override fun run() {
            renderLatestSnapshot()
            val intervalMs = (1000L / config.uiFpsCap.coerceIn(5, 30)).coerceAtLeast(33L)
            uiHandler.postDelayed(this, intervalMs)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        colorCyan = ContextCompat.getColor(this, R.color.mfd_cyan)
        colorGreen = ContextCompat.getColor(this, R.color.mfd_green)
        colorAmber = ContextCompat.getColor(this, R.color.mfd_amber)
        colorRed = ContextCompat.getColor(this, R.color.mfd_red)
        colorTextPrimary = ContextCompat.getColor(this, R.color.mfd_text_primary)
        colorTextSecondary = ContextCompat.getColor(this, R.color.mfd_text_secondary)
        colorTextMuted = ContextCompat.getColor(this, R.color.mfd_text_muted)

        config = ConnectionConfig.load(this)
        activeTab = savedInstanceState?.getString(KEY_ACTIVE_TAB)
            ?.let { runCatching { MfdTab.valueOf(it) }.getOrNull() }
            ?: MfdTab.OVERVIEW
        savedInstanceState?.getString(KEY_LAST_AUTO_CONTEXT)
            ?.let { runCatching { AutoContext.valueOf(it) }.getOrNull() }
            ?.let { autoModeController.restoreLastContext(it) }

        setupTabs()
        setupHeaderButtons()
        updateAutoModeButton()
        selectTab(activeTab)
        applyImmersiveMode()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(KEY_ACTIVE_TAB, activeTab.name)
        outState.putString(KEY_LAST_AUTO_CONTEXT, autoModeController.lastContext.name)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) applyImmersiveMode()
    }

    override fun onStart() {
        super.onStart()
        observeRepository()
        uiHandler.removeCallbacks(refreshTick)
        uiHandler.post(refreshTick)
    }

    override fun onStop() {
        super.onStop()
        uiHandler.removeCallbacks(refreshTick)
        statusJobs.forEach { it.cancel() }
        statusJobs.clear()
    }

    @Suppress("DEPRECATION")
    private fun applyImmersiveMode() {
        // Classic flags work consistently on Android 8.1.0 (API 27) through Android 14
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            )
    }

    private fun setupTabs() {
        binding.tabOverview.setOnClickListener { selectTab(MfdTab.OVERVIEW) }
        binding.tabFlight.setOnClickListener { selectTab(MfdTab.FLIGHT) }
        binding.tabCombat.setOnClickListener { selectTab(MfdTab.COMBAT) }
        binding.tabVitals.setOnClickListener { selectTab(MfdTab.VITALS) }
        binding.tabDeck.setOnClickListener { selectTab(MfdTab.DECK) }
        binding.pageDeck.btnRefreshActions.setOnClickListener { TelemetryRepository.refreshActions() }
    }

    private fun setupHeaderButtons() {
        binding.btnAutoMode.setOnClickListener {
            val enabled = !config.autoModeEnabled
            config = config.copy(autoModeEnabled = enabled)
            ConnectionConfig.save(this, config)
            updateAutoModeButton()
            if (enabled) {
                val target = autoModeController.onAutoEnabled(TelemetryRepository.getLatestSnapshot().frame)
                if (target != null && target != activeTab) {
                    selectTab(target)
                }
            }
        }
        binding.btnDemo.setOnClickListener {
            if (TelemetryRepository.status.value is ConnectionStatus.DemoMode) {
                TelemetryRepository.disconnect()
            } else {
                TelemetryRepository.startDemo()
            }
        }
        binding.btnConnect.setOnClickListener {
            showConnectionDialog()
        }
    }

    private fun updateAutoModeButton() {
        if (config.autoModeEnabled) {
            binding.btnAutoMode.text = "AUTO: ON"
            binding.btnAutoMode.setBackgroundResource(R.drawable.bg_pill_nominal)
            binding.btnAutoMode.setTextColor(colorGreen)
        } else {
            binding.btnAutoMode.text = "AUTO: OFF"
            binding.btnAutoMode.setBackgroundResource(R.drawable.bg_pill_off)
            binding.btnAutoMode.setTextColor(colorTextMuted)
        }
    }

    private fun selectTab(tab: MfdTab) {
        activeTab = tab
        lastRenderedSeq = -1L

        binding.pageOverview.root.visibility = if (tab == MfdTab.OVERVIEW) View.VISIBLE else View.GONE
        binding.pageFlight.root.visibility = if (tab == MfdTab.FLIGHT) View.VISIBLE else View.GONE
        binding.pageCombat.root.visibility = if (tab == MfdTab.COMBAT) View.VISIBLE else View.GONE
        binding.pageVitals.root.visibility = if (tab == MfdTab.VITALS) View.VISIBLE else View.GONE
        binding.pageDeck.root.visibility = if (tab == MfdTab.DECK) View.VISIBLE else View.GONE

        setTabSelected(binding.tabOverview, tab == MfdTab.OVERVIEW)
        setTabSelected(binding.tabFlight, tab == MfdTab.FLIGHT)
        setTabSelected(binding.tabCombat, tab == MfdTab.COMBAT)
        setTabSelected(binding.tabVitals, tab == MfdTab.VITALS)
        setTabSelected(binding.tabDeck, tab == MfdTab.DECK)

        renderLatestSnapshot()
    }

    private fun setTabSelected(view: TextView, selected: Boolean) {
        view.isSelected = selected
        view.setTextColor(if (selected) colorCyan else colorTextSecondary)
    }

    private fun observeRepository() {
        statusJobs.forEach { it.cancel() }
        statusJobs.clear()

        statusJobs += uiScope.launch {
            TelemetryRepository.status.collectLatest { status ->
                renderConnectionStatus(status)
            }
        }

        statusJobs += uiScope.launch {
            TelemetryRepository.actions.collectLatest { state ->
                DeckBuilder.populateDeck(
                    context = this@MainActivity,
                    container = binding.pageDeck.deckCategoriesContainer,
                    actions = state.actions,
                    loading = state.loading,
                    error = state.error,
                    onTrigger = { name, holdMs ->
                        TelemetryRepository.triggerAction(name, holdMs)
                    }
                )
            }
        }

        statusJobs += uiScope.launch {
            TelemetryRepository.lastActionResult.collectLatest { res ->
                if (res != null) renderActionFeedback(res)
            }
        }
    }

    private fun renderConnectionStatus(status: ConnectionStatus) {
        when (status) {
            is ConnectionStatus.Disconnected -> {
                binding.tvStatusDot.setTextColor(colorTextMuted)
                binding.tvConnectionStatus.text = "DISCONNECTED — TAP CONNECT OR DEMO"
                binding.btnDemo.text = getString(R.string.btn_demo)
                binding.btnConnect.text = getString(R.string.btn_connect)
            }
            is ConnectionStatus.Connecting -> {
                binding.tvStatusDot.setTextColor(colorAmber)
                binding.tvConnectionStatus.text = "CONNECTING TO ${status.endpoint}..."
                binding.btnDemo.text = getString(R.string.btn_demo)
                binding.btnConnect.text = "SETUP"
            }
            is ConnectionStatus.Connected -> {
                binding.tvStatusDot.setTextColor(colorGreen)
                binding.tvConnectionStatus.text = "LIVE TELEMETRY • ${status.endpoint}"
                binding.btnDemo.text = getString(R.string.btn_demo)
                binding.btnConnect.text = "LINK"
            }
            is ConnectionStatus.DemoMode -> {
                binding.tvStatusDot.setTextColor(colorAmber)
                binding.tvConnectionStatus.text = "SIMULATED DEMO STREAM (20 Hz)"
                binding.btnDemo.text = "STOP"
                binding.btnConnect.text = getString(R.string.btn_connect)
            }
            is ConnectionStatus.AuthFailed -> {
                binding.tvStatusDot.setTextColor(colorRed)
                binding.tvConnectionStatus.text = "AUTH FAILED: ${status.message}"
                binding.btnConnect.text = getString(R.string.btn_connect)
            }
            is ConnectionStatus.Reconnecting -> {
                binding.tvStatusDot.setTextColor(colorAmber)
                binding.tvConnectionStatus.text = "RETRY ${status.retrySeconds}s (${status.endpoint}): ${status.reason}"
                binding.btnConnect.text = "SETUP"
            }
            is ConnectionStatus.Error -> {
                binding.tvStatusDot.setTextColor(colorRed)
                binding.tvConnectionStatus.text = "ERROR: ${status.message}"
                binding.btnConnect.text = getString(R.string.btn_connect)
            }
        }
    }

    private fun renderActionFeedback(res: ActionTriggerResult) {
        val label = TelemetryFormatters.formatActionLabel(res.actionName)
        val statusTxt = TelemetryFormatters.formatTriggerStatus(res.status)
        val detail = if (res.message.isNotBlank()) " — ${res.message}" else ""
        binding.pageDeck.tvDeckFeedback.text = "$label: $statusTxt$detail"
        binding.pageDeck.tvDeckFeedback.setTextColor(
            when (res.status) {
                TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK -> colorGreen
                TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_RATE_LIMITED,
                TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_FILTERED -> colorAmber
                else -> colorRed
            }
        )
    }

    private fun renderLatestSnapshot() {
        val snapshot = TelemetryRepository.getLatestSnapshot()
        val frame = snapshot.frame ?: return

        // Edge-triggered Auto Mode: only switches when context changes (NAV/SCM, seat/on-foot)
        val autoTarget = autoModeController.onFrame(frame, config.autoModeEnabled)
        if (autoTarget != null && autoTarget != activeTab) {
            selectTab(autoTarget)
            return
        }

        val blinkOn = ((SystemClock.uptimeMillis() / 350L) % 2L) == 0L

        // Always update compact header
        val vehicle = if (frame.hasVehicle() && frame.vehicle.hasState()) frame.vehicle.state else null
        val actor = if (frame.hasActor()) frame.actor else null
        val weapons = if (frame.hasWeapons()) frame.weapons else null
        val game = if (frame.hasGame()) frame.game else null

        binding.tvVehicleHeader.text = when {
            vehicle != null && vehicle.name.isNotBlank() -> vehicle.name.uppercase(Locale.US)
            actor != null && actor.hasState() -> TelemetryFormatters.formatLocomotion(actor.state.locomotion)
            game != null -> TelemetryFormatters.formatGameState(game.state)
            else -> "SC TELEMETRY MFD"
        }

        val modeText = when {
            vehicle != null && vehicle.hasMasterMode() ->
                TelemetryFormatters.formatMasterMode(vehicle.masterMode.mode, vehicle.masterMode.spooled)
            actor != null && actor.hasState() && actor.state.hasOperatorMode() ->
                TelemetryFormatters.formatOperatorMode(actor.state.operatorMode)
            actor != null && actor.hasState() ->
                TelemetryFormatters.formatLocomotion(actor.state.locomotion)
            game != null -> TelemetryFormatters.formatGameState(game.state)
            else -> "LIVE"
        }
        binding.tvHeaderModeBadge.text = modeText
        binding.tvHeaderModeBadge.setBackgroundResource(R.drawable.bg_pill_on)
        binding.tvHeaderModeBadge.setTextColor(colorCyan)

        // Only update the currently visible tab to minimize CPU/layout work on Tab A 2016
        when (activeTab) {
            MfdTab.OVERVIEW -> renderOverview(snapshot, vehicle, weapons, actor, game, blinkOn)
            MfdTab.FLIGHT -> renderFlight(vehicle)
            MfdTab.COMBAT -> renderCombat(vehicle, weapons, blinkOn)
            MfdTab.VITALS -> renderVitals(snapshot, actor, game)
            MfdTab.DECK -> Unit
        }
        lastRenderedSeq = snapshot.receivedFrameCount
    }

    private fun renderOverview(
        snapshot: TelemetrySnapshot,
        vehicle: VehicleState?,
        weapons: WeaponsFrame?,
        actor: ActorFrame?,
        game: GameFrame?,
        blinkOn: Boolean
    ) {
        val ov = binding.pageOverview
        val flight = vehicle?.takeIf { it.hasFlight() }?.flight
        val inst = flight?.takeIf { it.hasInstruments() }?.instruments
        val fState = flight?.takeIf { it.hasState() }?.state
        val fSet = flight?.takeIf { it.hasSettings() }?.settings

        if (inst != null) {
            ov.compassOverview.setHeading(inst.heading, true)
            ov.tvSpeed.text = String.format(Locale.US, "%.0f m/s", inst.speed)
            ov.tvAltitude.text = if (inst.hasAltitude()) TelemetryFormatters.formatDistance(inst.altitude.toDouble()) else "SPACE"
            ov.tvRadarAlt.text = "RDR ${TelemetryFormatters.formatDistance(inst.radarAltitude.toDouble())}"

            if (inst.hasGMeter()) {
                ov.tvGForce.text = String.format(Locale.US, "%.1f G", inst.gMeter.current)
                ov.tvGPeak.text = String.format(Locale.US, "MAX %.1fG", inst.gMeter.max)
            } else {
                ov.tvGForce.text = "--- G"
                ov.tvGPeak.text = "MAX ---"
            }

            ov.barH2Fuel.setGauge(
                "H2 FUEL",
                TelemetryFormatters.formatPercent(inst.hydrogenFuel),
                inst.hydrogenFuel,
                if (inst.hydrogenFuel < 0.2f) colorRed else colorCyan
            )
            if (inst.hasQuantumFuel()) {
                ov.barQtFuel.setGauge(
                    "QT FUEL",
                    TelemetryFormatters.formatPercent(inst.quantumFuel),
                    inst.quantumFuel,
                    if (inst.quantumFuel < 0.15f) colorAmber else 0xFFB388FF.toInt()
                )
            } else {
                ov.barQtFuel.setGauge("QT FUEL", "N/A", 0f, colorTextMuted)
            }
            if (inst.hasBoost()) {
                val b = inst.boost
                val bColor = when {
                    b.critical -> colorRed
                    b.engaged -> colorAmber
                    else -> colorGreen
                }
                val bLabel = if (b.engaged) "BOOST [ON]" else if (b.critical) "BOOST [CRIT]" else "BOOST"
                ov.barBoost.setGauge(bLabel, TelemetryFormatters.formatPercent(b.reserves), b.reserves, bColor)
            } else {
                ov.barBoost.setGauge("BOOST", "---", 0f, colorTextMuted)
            }
        } else {
            ov.compassOverview.setHeading(0f, false)
            ov.tvSpeed.text = "--- m/s"
            ov.tvAltitude.text = "---"
            ov.tvRadarAlt.text = "RDR ---"
            ov.tvGForce.text = "--- G"
            ov.tvGPeak.text = "MAX ---"
            ov.barH2Fuel.setGauge("H2 FUEL", "---", 0f, colorTextMuted)
            ov.barQtFuel.setGauge("QT FUEL", "---", 0f, colorTextMuted)
            ov.barBoost.setGauge("BOOST", "---", 0f, colorTextMuted)
        }

        // Quick Flight Pills
        val mm = vehicle?.takeIf { it.hasMasterMode() }?.masterMode
        if (mm != null) {
            ov.pillMode.text = TelemetryFormatters.formatMasterMode(mm.mode, mm.spooled)
            setPillStyle(ov.pillMode, if (mm.spooled) PillTone.CYAN else PillTone.AMBER)
        } else {
            ov.pillMode.text = "MODE ---"
            setPillStyle(ov.pillMode, PillTone.OFF)
        }

        val gear = fState?.takeIf { it.hasGear() }?.gear
        ov.pillGear.text = "GEAR ${TelemetryFormatters.formatDeployment(gear)}"
        setPillStyle(
            ov.pillGear,
            when (gear) {
                VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED -> PillTone.GREEN
                VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING,
                VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING -> PillTone.AMBER
                else -> PillTone.OFF
            }
        )

        val vtol = fState?.takeIf { it.hasVtol() }?.vtol
        ov.pillVtol.text = "VTOL ${TelemetryFormatters.formatDeployment(vtol)}"
        setPillStyle(
            ov.pillVtol,
            if (vtol == VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED) PillTone.CYAN else PillTone.OFF
        )

        val coupled = fSet?.takeIf { it.hasIfcsCoupled() }?.ifcsCoupled
        if (coupled != null) {
            ov.pillCoupled.text = if (coupled.active) "COUPLED" else "DECOUPLED"
            setPillStyle(ov.pillCoupled, if (coupled.active) PillTone.CYAN else PillTone.AMBER)
        } else {
            ov.pillCoupled.text = "IFCS ---"
            setPillStyle(ov.pillCoupled, PillTone.OFF)
        }

        // Shields & Hull Canvas
        val shields = vehicle?.takeIf { it.hasShields() }?.shields
        ov.shieldHullOverview.updateState(
            shieldsPresent = shields != null,
            overallLevel = shields?.level ?: 0f,
            faceValues = shields?.facesList ?: emptyList(),
            hullPresent = vehicle?.hasHealth() == true,
            hullRatio = vehicle?.health ?: 0f
        )

        // Annunciators
        val ann = vehicle?.takeIf { it.hasAnnunciators() }?.annunciators
        applyAnnunciator(ov.annPwr, ann?.pwr, blinkOn)
        applyAnnunciator(ov.annWpn, ann?.wpn, blinkOn)
        applyAnnunciator(ov.annThr, ann?.thr, blinkOn)
        applyAnnunciator(ov.annShld, ann?.shld, blinkOn)
        applyAnnunciator(ov.annCool, ann?.cool, blinkOn)
        applyAnnunciator(ov.annQdrv, ann?.qdrv, blinkOn)
        applyAnnunciator(ov.annRadr, ann?.radr, blinkOn)
        applyAnnunciator(ov.annProx, ann?.prox, blinkOn)
        applyAnnunciator(ov.annHit, ann?.hit, blinkOn)
        applyAnnunciator(ov.annMisl, ann?.misl, blinkOn)

        // Quantum summary
        val qt = vehicle?.takeIf { it.hasQuantumTravel() }?.quantumTravel
        ov.tvQuantumSummary.text = if (qt != null) {
            val stateName = TelemetryFormatters.formatQuantumState(qt.state)
            val dest = if (qt.hasDestination()) " -> ${qt.destination.displayName}" else ""
            val eta = if (qt.hasEtaSeconds()) " | ETA ${TelemetryFormatters.formatEta(qt.etaSeconds)}" else ""
            val dist = if (qt.hasRemainingDistanceM()) " (${TelemetryFormatters.formatDistance(qt.remainingDistanceM)})" else ""
            "QT: $stateName$dest$eta$dist"
        } else {
            "QT: NO QUANTUM DRIVE"
        }

        // Quick Pilot Vitals + Countermeasures
        val vitals = actor?.takeIf { it.hasVitals() }?.vitals
        if (vitals != null) {
            val hpPct = gaugeRatio(vitals.health.current, vitals.health.max)
            val o2Pct = gaugeRatio(vitals.oxygen.current, vitals.oxygen.max)
            ov.tvQuickHp.text = "HP ${TelemetryFormatters.formatPercent(hpPct)}"
            setPillStyle(ov.tvQuickHp, if (hpPct < 0.35f) PillTone.RED else if (hpPct < 0.7f) PillTone.AMBER else PillTone.GREEN)
            ov.tvQuickO2.text = "O2 ${TelemetryFormatters.formatPercent(o2Pct)}"
            setPillStyle(ov.tvQuickO2, if (o2Pct < 0.3f) PillTone.RED else PillTone.CYAN)
            ov.tvQuickBpm.text = "${vitals.heartRate.roundToInt()} BPM"
            setPillStyle(ov.tvQuickBpm, if (vitals.heartRate > 125f) PillTone.AMBER else PillTone.OFF)
        } else {
            ov.tvQuickHp.text = "HP ---"
            ov.tvQuickO2.text = "O2 ---"
            ov.tvQuickBpm.text = "BPM ---"
        }

        if (weapons != null && weapons.countermeasuresCount > 0) {
            var decoys = 0
            var noise = 0
            for (cm in weapons.countermeasuresList) {
                when (cm.type) {
                    Countermeasures.CountermeasureType.COUNTERMEASURE_TYPE_DECOY -> decoys += cm.amount
                    Countermeasures.CountermeasureType.COUNTERMEASURE_TYPE_NOISE -> noise += cm.amount
                    else -> Unit
                }
            }
            ov.tvQuickCm.text = "D:$decoys N:$noise"
            setPillStyle(ov.tvQuickCm, if (decoys <= 4) PillTone.AMBER else PillTone.CYAN)
        } else {
            ov.tvQuickCm.text = "CM ---"
            setPillStyle(ov.tvQuickCm, PillTone.OFF)
        }

        // Location & Contract
        val aState = actor?.takeIf { it.hasState() }?.state
        val loc = aState?.takeIf { it.hasLocation() }?.location
        if (loc != null && loc.hierarchyCount > 0) {
            val path = loc.hierarchyList.joinToString(" > ") { it.displayName.ifBlank { it.id } }
            val law = buildString {
                if (loc.hasJurisdiction()) append(" [${loc.jurisdiction.displayName}]")
                if (loc.armisticeZone) append(" [ARMISTICE]")
                if (aState.crimeStat > 0) append(" [CS-${aState.crimeStat}]")
            }
            ov.tvLocationSummary.text = "LOC: $path$law"
        } else {
            ov.tvLocationSummary.text = "LOC: DEEP SPACE / UNKNOWN"
        }

        val contract = snapshot.cachedContract
        if (contract != null) {
            val obj = if (contract.hasCurrentObjective()) "\nOBJ: ${contract.currentObjective.text}" else ""
            ov.tvContractSummary.text = "CONTRACT: ${contract.title} (${contract.objectivesCompleted}/${contract.objectivesTotal})$obj"
        } else {
            ov.tvContractSummary.text = "CONTRACT: NONE"
        }

        val dbg = game?.takeIf { it.hasDebug() }?.debug
        ov.tvDebugSummary.text = if (dbg != null) {
            val ping = if (dbg.hasNetwork()) String.format(Locale.US, " | PING %.0fms", dbg.network.pingMs) else ""
            val srv = if (dbg.hasServer()) String.format(Locale.US, " | SRV %.1f FPS", dbg.server.fps) else ""
            String.format(Locale.US, "CLIENT %.1f FPS%s%s", dbg.fps, srv, ping)
        } else {
            "SEQ #${snapshot.receivedFrameCount}"
        }
    }

    private fun renderFlight(vehicle: VehicleState?) {
        val fl = binding.pageFlight
        val flight = vehicle?.takeIf { it.hasFlight() }?.flight
        val inst = flight?.takeIf { it.hasInstruments() }?.instruments
        val fState = flight?.takeIf { it.hasState() }?.state
        val fSet = flight?.takeIf { it.hasSettings() }?.settings

        if (inst != null) {
            fl.compassFlight.setHeading(inst.heading, true)
            fl.tvFlightSpeed.text = String.format(Locale.US, "%.1f m/s", inst.speed)
            fl.tvVsi.text = String.format(Locale.US, "%+.1f m/s", inst.verticalSpeedIndicator)
            fl.tvFlightAlt.text = if (inst.hasAltitude()) TelemetryFormatters.formatDistance(inst.altitude.toDouble()) else "SPACE"
            fl.tvFlightRadarAlt.text = TelemetryFormatters.formatDistance(inst.radarAltitude.toDouble())
            fl.tvFlightG.text = if (inst.hasGMeter()) {
                String.format(Locale.US, "%.2f G / %.2f G", inst.gMeter.current, inst.gMeter.max)
            } else "---"
            fl.tvAtmoDensity.text = String.format(Locale.US, "%.3f kg/m³", inst.atmosphericDensity)

            fl.barFlightH2.setGauge("HYDROGEN FUEL", TelemetryFormatters.formatPercent(inst.hydrogenFuel), inst.hydrogenFuel, if (inst.hydrogenFuel < 0.2f) colorRed else colorCyan)
            if (inst.hasQuantumFuel()) {
                fl.barFlightQt.setGauge("QUANTUM FUEL", TelemetryFormatters.formatPercent(inst.quantumFuel), inst.quantumFuel, 0xFFB388FF.toInt())
            } else {
                fl.barFlightQt.setGauge("QUANTUM FUEL", "N/A", 0f, colorTextMuted)
            }
            if (inst.hasBoost()) {
                val b = inst.boost
                val c = when {
                    b.critical -> colorRed
                    b.engaged -> colorAmber
                    else -> colorGreen
                }
                fl.barFlightBoost.setGauge(if (b.engaged) "THRUSTER BOOST [ENGAGED]" else "THRUSTER BOOST", TelemetryFormatters.formatPercent(b.reserves), b.reserves, c)
            }
        } else {
            fl.compassFlight.setHeading(0f, false)
            fl.tvFlightSpeed.text = "--- m/s"
            fl.tvVsi.text = "---"
            fl.tvFlightAlt.text = "---"
            fl.tvFlightRadarAlt.text = "---"
            fl.tvFlightG.text = "---"
            fl.tvAtmoDensity.text = "---"
        }

        val landedTxt = if (fState?.isLanded == true) "LANDED" else "AIRBORNE"
        val doorsTxt = vehicle?.takeIf { it.hasDoors() }?.doors?.let { d ->
            val o = if (d.openState == VehicleDoorState.DoorOpenState.DOOR_OPEN_STATE_OPENED) "OPEN" else "SHUT"
            val l = if (d.lockState == VehicleDoorState.DoorLockState.DOOR_LOCK_STATE_LOCKED) "LCK" else "UNL"
            "$o/$l"
        } ?: "---"
        fl.tvSurfaceDoors.text = "$landedTxt • $doorsTxt"

        // Quantum Drive Panel
        val qt = vehicle?.takeIf { it.hasQuantumTravel() }?.quantumTravel
        if (qt != null) {
            fl.tvQtState.text = "STATE: ${TelemetryFormatters.formatQuantumState(qt.state)}"
            fl.tvQtDest.text = if (qt.hasDestination()) "DEST: ${qt.destination.displayName}" else "DEST: ---"
            fl.barQtSpool.setGauge("SPOOL", TelemetryFormatters.formatPercent(qt.spoolRatio), qt.spoolRatio, colorCyan)
            fl.barQtCalib.setGauge("CALIBRATION", TelemetryFormatters.formatPercent(qt.calibrationRatio), qt.calibrationRatio, colorGreen)
            val eta = if (qt.hasEtaSeconds()) TelemetryFormatters.formatEta(qt.etaSeconds) else "---"
            val dist = if (qt.hasRemainingDistanceM()) TelemetryFormatters.formatDistance(qt.remainingDistanceM) else "---"
            fl.tvQtEtaDist.text = "ETA: $eta   REMAINING: $dist"
        } else {
            fl.tvQtState.text = "STATE: NO QUANTUM DRIVE"
            fl.tvQtDest.text = "DEST: ---"
            fl.barQtSpool.setGauge("SPOOL", "---", 0f, colorTextMuted)
            fl.barQtCalib.setGauge("CALIBRATION", "---", 0f, colorTextMuted)
            fl.tvQtEtaDist.text = "ETA: ---   REMAINING: ---"
        }

        // IFCS & Mechanical pills
        val mm = vehicle?.takeIf { it.hasMasterMode() }?.masterMode
        fl.pillFlightMode.text = if (mm != null) TelemetryFormatters.formatMasterMode(mm.mode, mm.spooled) else "MODE ---"
        setPillStyle(fl.pillFlightMode, if (mm != null) PillTone.CYAN else PillTone.OFF)

        val gear = fState?.takeIf { it.hasGear() }?.gear
        fl.pillFlightGear.text = "GEAR ${TelemetryFormatters.formatDeployment(gear)}"
        setPillStyle(fl.pillFlightGear, if (gear == VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED) PillTone.GREEN else PillTone.OFF)

        val vtol = fState?.takeIf { it.hasVtol() }?.vtol
        fl.pillFlightVtol.text = "VTOL ${TelemetryFormatters.formatDeployment(vtol)}"
        setPillStyle(fl.pillFlightVtol, if (vtol == VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED) PillTone.CYAN else PillTone.OFF)

        val lights = vehicle?.lightsEnabled == true
        fl.pillFlightLights.text = if (lights) "LIGHTS ON" else "LIGHTS OFF"
        setPillStyle(fl.pillFlightLights, if (lights) PillTone.AMBER else PillTone.OFF)

        applyAvailabilityPill(fl.pillIfcsCoupled, "COUPLED", "DECOUPLED", fSet?.takeIf { it.hasIfcsCoupled() }?.ifcsCoupled)
        applyAvailabilityPill(fl.pillIfcsCruise, "CRUISE", "CRUISE", fSet?.takeIf { it.hasIfcsCruiseMode() }?.ifcsCruiseMode)
        applyAvailabilityPill(fl.pillIfcsSpdLim, "SPD LIM", "SPD LIM", fSet?.takeIf { it.hasIfcsSpeedLimiter() }?.ifcsSpeedLimiter)
        applyAvailabilityPill(fl.pillIfcsGSafe, "G-SAFE", "G-SAFE", fSet?.takeIf { it.hasIfcsGSafe() }?.ifcsGSafe)
        applyAvailabilityPill(fl.pillIfcsEsp, "ESP", "ESP", fSet?.takeIf { it.hasIfcsEsp() }?.ifcsEsp)
        applyAvailabilityPill(fl.pillIfcsGrav, "GRAV CMP", "GRAV CMP", fSet?.takeIf { it.hasIfcsGravityCompensation() }?.ifcsGravityCompensation)
        applyAvailabilityPill(fl.pillIfcsProx, "PROX AST", "PROX AST", fSet?.takeIf { it.hasIfcsProximityAssist() }?.ifcsProximityAssist)
        val nvg = fSet?.flightLightAmplification == true
        fl.pillIfcsNvg.text = if (nvg) "NVG ON" else "NVG OFF"
        setPillStyle(fl.pillIfcsNvg, if (nvg) PillTone.GREEN else PillTone.OFF)
    }

    private fun renderCombat(vehicle: VehicleState?, weapons: WeaponsFrame?, blinkOn: Boolean) {
        val cb = binding.pageCombat
        val shields = vehicle?.takeIf { it.hasShields() }?.shields
        cb.shieldHullCombat.updateState(
            shieldsPresent = shields != null,
            overallLevel = shields?.level ?: 0f,
            faceValues = shields?.facesList ?: emptyList(),
            hullPresent = vehicle?.hasHealth() == true,
            hullRatio = vehicle?.health ?: 0f
        )

        val shTxt = if (shields != null) TelemetryFormatters.formatPercent(shields.level) else "N/A"
        val hlTxt = if (vehicle?.hasHealth() == true) TelemetryFormatters.formatPercent(vehicle.health) else "N/A"
        cb.tvShieldOverall.text = "SHIELDS: $shTxt   HULL: $hlTxt"

        val pwr = vehicle?.takeIf { it.hasPower() }?.power
        setBoolPill(cb.pwrPlant, pwr?.powerplants == true)
        setBoolPill(cb.pwrEng, pwr?.engines == true)
        setBoolPill(cb.pwrWpn, pwr?.weapons == true)
        setBoolPill(cb.pwrShldGen, pwr?.shieldGenerators == true)
        setBoolPill(cb.pwrShldEmit, pwr?.shieldEmitters == true)
        setBoolPill(cb.pwrCool, pwr?.coolers == true)
        setBoolPill(cb.pwrSens, pwr?.sensors == true)
        setBoolPill(cb.pwrLife, pwr?.lifeSupport == true)
        setBoolPill(cb.pwrGrav, pwr?.gravityGenerators == true)

        if (weapons != null) {
            cb.tvWeaponPreset.text = "PRESET #${weapons.presetIndex + 1}: ${weapons.presetName.ifBlank { "DEFAULT" }}"
            var decoys = 0
            var noise = 0
            for (cm in weapons.countermeasuresList) {
                when (cm.type) {
                    Countermeasures.CountermeasureType.COUNTERMEASURE_TYPE_DECOY -> decoys += cm.amount
                    Countermeasures.CountermeasureType.COUNTERMEASURE_TYPE_NOISE -> noise += cm.amount
                    else -> Unit
                }
            }
            cb.tvCountermeasures.text = "DECOY: $decoys  NOISE: $noise"

            val ws = if (weapons.hasSettings()) weapons.settings else null
            setBoolPill(cb.pillWpnStagger, ws?.staggeredFire == true)
            setBoolPill(cb.pillWpnGimbal, ws?.gimbalsLocked == true)
            setBoolPill(cb.pillWpnLag, ws?.useLagPips == true)
            setBoolPill(cb.pillWpnSingle, ws?.useSinglePips == true)

            if (weapons.weaponsCount > 0) {
                cb.tvWeaponsList.text = weapons.weaponsList.joinToString("\n") { w ->
                    val tag = when {
                        w.readyToFire -> "[RDY]"
                        w.isPowered -> "[PWR]"
                        else -> "[OFF]"
                    }
                    val grp = if (w.containedInPreset) "*" else " "
                    "$grp $tag ${w.name}"
                }
            } else {
                cb.tvWeaponsList.text = "No weapons reported"
            }
        } else {
            cb.tvWeaponPreset.text = "PRESET: ---"
            cb.tvCountermeasures.text = "DECOY: --  NOISE: --"
            cb.tvWeaponsList.text = "Weapons telemetry inactive"
        }

        val ann = vehicle?.takeIf { it.hasAnnunciators() }?.annunciators
        applyAnnunciator(cb.cAnnPwr, ann?.pwr, blinkOn)
        applyAnnunciator(cb.cAnnWpn, ann?.wpn, blinkOn)
        applyAnnunciator(cb.cAnnThr, ann?.thr, blinkOn)
        applyAnnunciator(cb.cAnnShld, ann?.shld, blinkOn)
        applyAnnunciator(cb.cAnnCool, ann?.cool, blinkOn)
        applyAnnunciator(cb.cAnnQdrv, ann?.qdrv, blinkOn)
        applyAnnunciator(cb.cAnnRadr, ann?.radr, blinkOn)
        applyAnnunciator(cb.cAnnProx, ann?.prox, blinkOn)
        applyAnnunciator(cb.cAnnHit, ann?.hit, blinkOn)
        applyAnnunciator(cb.cAnnMisl, ann?.misl, blinkOn)
    }

    private fun renderVitals(snapshot: TelemetrySnapshot, actor: ActorFrame?, game: GameFrame?) {
        val vt = binding.pageVitals
        val vitals = actor?.takeIf { it.hasVitals() }?.vitals
        val env = actor?.takeIf { it.hasEnvironment() }?.environment
        val aState = actor?.takeIf { it.hasState() }?.state

        if (vitals != null) {
            val hp = gaugeRatio(vitals.health.current, vitals.health.max)
            val o2 = gaugeRatio(vitals.oxygen.current, vitals.oxygen.max)
            val thirst = gaugeRatio(vitals.thirst.current, vitals.thirst.max)
            val hunger = gaugeRatio(vitals.hunger.current, vitals.hunger.max)

            vt.barHealth.setGauge("HEALTH", TelemetryFormatters.formatPercent(hp), hp, if (hp < 0.35f) colorRed else colorGreen)
            vt.barOxygen.setGauge("OXYGEN", TelemetryFormatters.formatPercent(o2), o2, if (o2 < 0.25f) colorRed else colorCyan)
            vt.barThirst.setGauge("HYDRATION", TelemetryFormatters.formatPercent(thirst), thirst, if (thirst < 0.25f) colorAmber else colorCyan)
            vt.barHunger.setGauge("NUTRITION", TelemetryFormatters.formatPercent(hunger), hunger, if (hunger < 0.25f) colorAmber else colorGreen)

            vt.tvHeartRate.text = "${vitals.heartRate.roundToInt()} BPM"
            setPillStyle(vt.tvHeartRate, if (vitals.heartRate > 125f) PillTone.AMBER else PillTone.CYAN)
            vt.tvBodyTemp.text = String.format(Locale.US, "%.1f°C", vitals.bodyTemperature.current)
            setPillStyle(vt.tvBodyTemp, if (vitals.bodyTemperature.current < 35f || vitals.bodyTemperature.current > 39f) PillTone.AMBER else PillTone.GREEN)
            vt.tvGravity.text = String.format(Locale.US, "%.2f G", vitals.gravity)
            vt.tvPressure.text = String.format(Locale.US, "%.2f ATM", vitals.pressure)

            val intoxTxt = when (vitals.intoxicationLevel) {
                0 -> "SOBER"
                1 -> "MILD BDL"
                2 -> "INTOX"
                else -> "OVERDOSE"
            }
            vt.tvIntox.text = intoxTxt
            setPillStyle(vt.tvIntox, if (vitals.intoxicationLevel >= 2) PillTone.RED else if (vitals.intoxicationLevel == 1) PillTone.AMBER else PillTone.OFF)
        }

        if (env != null) {
            vt.tvExtTemp.text = String.format(Locale.US, "EXT %.1f°C", env.externalTemperature)
            vt.tvRadiation.text = String.format(Locale.US, "RAD %.2f", env.ambientRadiationRate)
            setPillStyle(vt.tvRadiation, if (env.ambientRadiationRate > 0.5f) PillTone.RED else PillTone.OFF)
            vt.tvBreathable.text = if (env.breathableAtmosphere) "ATMO OK" else "NO O2"
            setPillStyle(vt.tvBreathable, if (env.breathableAtmosphere) PillTone.GREEN else PillTone.AMBER)
        }

        if (aState != null) {
            val handle = aState.playerName.ifBlank { "CITIZEN" }
            val loco = TelemetryFormatters.formatLocomotion(aState.locomotion)
            val role = TelemetryFormatters.formatCrewRole(aState.crewRole)
            val seat = if (aState.seatName.isNotBlank()) " (${aState.seatName})" else ""
            vt.tvPlayerInfo.text = "$handle • $loco ${role}$seat • ${TelemetryFormatters.formatUec(aState.uecBalance)}"

            val loc = if (aState.hasLocation()) aState.location else null
            vt.tvLocationFull.text = if (loc != null && loc.hierarchyCount > 0) {
                "LOC: " + loc.hierarchyList.joinToString(" > ") { it.displayName.ifBlank { it.id } }
            } else {
                "LOC: UNKNOWN"
            }

            val jur = if (loc != null && loc.hasJurisdiction()) loc.jurisdiction.displayName else "UNMONITORED"
            val arm = if (loc?.armisticeZone == true) "ARMISTICE" else "WEAPONS FREE"
            vt.tvJurisdiction.text = "LAW: $jur  •  $arm  •  CRIMESTAT: ${aState.crimeStat}"
        }

        val contract = snapshot.cachedContract
        vt.tvContractFull.text = if (contract != null) {
            buildString {
                append("CONTRACT: ${contract.title} (${contract.objectivesCompleted}/${contract.objectivesTotal})")
                if (contract.giverName.isNotBlank()) append("\nGIVER: ${contract.giverName}")
                if (contract.hasCurrentObjective()) append("\nOBJECTIVE: ${contract.currentObjective.text}")
            }
        } else {
            "NO TRACKED CONTRACT"
        }

        val dbg = game?.takeIf { it.hasDebug() }?.debug
        vt.tvGamePerf.text = if (dbg != null) {
            buildString {
                append(String.format(Locale.US, "CLIENT: %.1f FPS (%.1f ms) | MAIN %.1fms | RDR %.1fms", dbg.fps, dbg.frameTimeMs, dbg.mainThreadMs, dbg.renderThreadMs))
                if (dbg.hasGpuMs()) append(String.format(Locale.US, " | GPU %.1fms", dbg.gpuMs))
                if (dbg.hasVram()) append("\nVRAM: ${dbg.vram.usedMb} / ${dbg.vram.budgetMb} MiB")
                if (dbg.hasServer()) append(String.format(Locale.US, "\nSERVER: %.1f FPS (min %.1fms / max %.1fms, hitches %d)", dbg.server.fps, dbg.server.minFrameTimeMs, dbg.server.maxFrameTimeMs, dbg.server.hitchCount))
                if (dbg.hasNetwork()) append(String.format(Locale.US, "\nNET: %.0f ms ping | %.1f%% loss", dbg.network.pingMs, dbg.network.packetLossPercent))
                if (dbg.hasShardName()) append(" | SHARD: ${dbg.shardName}")
            }
        } else {
            val mode = game?.gameMode?.ifBlank { "---" } ?: "---"
            "MODE: $mode  •  FRAMES: ${snapshot.receivedFrameCount}\n(Enable 'Game Telemetry Debug Info' in SC options for FPS/Ping/VRAM)"
        }

        vt.tvEventLog.text = if (snapshot.recentEvents.isNotEmpty()) {
            "EVENTS: " + snapshot.recentEvents.takeLast(5).joinToString("  •  ") {
                TelemetryFormatters.formatEvent(it.type)
            }
        } else {
            "EVENTS: NONE"
        }
    }

    private fun showConnectionDialog() {
        val view = layoutInflater.inflate(R.layout.dialog_connection, null)
        val etHost = view.findViewById<EditText>(R.id.etHost)
        val etPort = view.findViewById<EditText>(R.id.etPort)
        val etPass = view.findViewById<EditText>(R.id.etPassphrase)
        val etFps = view.findViewById<EditText>(R.id.etFpsCap)
        val tvErr = view.findViewById<TextView>(R.id.tvDialogError)

        etHost.setText(config.host)
        etPort.setText(config.port.toString())
        etPass.setText(config.passphrase)
        etFps.setText(config.uiFpsCap.toString())

        view.findViewById<View>(R.id.btnPresetUsb).setOnClickListener {
            etHost.setText("127.0.0.1")
            etPort.setText("2942")
        }
        view.findViewById<View>(R.id.btnPresetLan).setOnClickListener {
            if (etHost.text.toString() == "127.0.0.1" || etHost.text.isNullOrBlank()) {
                etHost.setText("192.168.1.")
                etHost.setSelection(etHost.text.length)
            }
            etPort.setText("2942")
        }

        val dialog = AlertDialog.Builder(this)
            .setView(view)
            .setPositiveButton("CONNECT", null)
            .setNeutralButton("DISCONNECT") { _, _ -> TelemetryRepository.disconnect() }
            .setNegativeButton("CANCEL", null)
            .create()

        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val host = etHost.text.toString().trim()
                val port = etPort.text.toString().trim().toIntOrNull()
                val fps = etFps.text.toString().trim().toIntOrNull() ?: ConnectionConfig.DEFAULT_UI_FPS
                val passRes = ConnectionConfig.validatePassphrase(etPass.text.toString())

                when {
                    host.isEmpty() -> {
                        tvErr.text = "Enter your gaming PC's LAN IP or 127.0.0.1 (for USB adb reverse)."
                        tvErr.visibility = View.VISIBLE
                    }
                    port == null || port !in 1024..65535 -> {
                        tvErr.text = "Port must be between 1024 and 65535 (default 2942)."
                        tvErr.visibility = View.VISIBLE
                    }
                    passRes.isFailure -> {
                        tvErr.text = passRes.exceptionOrNull()?.message ?: "Invalid passphrase."
                        tvErr.visibility = View.VISIBLE
                    }
                    else -> {
                        val updated = ConnectionConfig(
                            host = host,
                            port = port,
                            passphrase = passRes.getOrDefault(""),
                            uiFpsCap = fps.coerceIn(5, 30),
                            autoModeEnabled = config.autoModeEnabled
                        )
                        config = updated
                        ConnectionConfig.save(this, updated)
                        TelemetryRepository.connect(updated)
                        dialog.dismiss()
                    }
                }
            }
        }
        dialog.show()
    }

    private enum class PillTone { OFF, CYAN, GREEN, AMBER, RED }

    private fun setPillStyle(view: TextView, tone: PillTone) {
        when (tone) {
            PillTone.OFF -> {
                view.setBackgroundResource(R.drawable.bg_pill_off)
                view.setTextColor(colorTextMuted)
            }
            PillTone.CYAN -> {
                view.setBackgroundResource(R.drawable.bg_pill_on)
                view.setTextColor(colorCyan)
            }
            PillTone.GREEN -> {
                view.setBackgroundResource(R.drawable.bg_pill_nominal)
                view.setTextColor(colorGreen)
            }
            PillTone.AMBER -> {
                view.setBackgroundResource(R.drawable.bg_pill_warn)
                view.setTextColor(colorAmber)
            }
            PillTone.RED -> {
                view.setBackgroundResource(R.drawable.bg_pill_alert)
                view.setTextColor(colorRed)
            }
        }
    }

    private fun setBoolPill(view: TextView, active: Boolean) {
        setPillStyle(view, if (active) PillTone.GREEN else PillTone.OFF)
    }

    private fun applyAvailabilityPill(view: TextView, onLabel: String, offLabel: String, avail: Availability?) {
        if (avail == null || !avail.enabled) {
            view.text = offLabel
            setPillStyle(view, PillTone.OFF)
        } else {
            view.text = if (avail.active) onLabel else offLabel
            setPillStyle(view, if (avail.active) PillTone.CYAN else PillTone.OFF)
        }
    }

    private fun applyAnnunciator(view: TextView, state: VehicleAnnunciator.AnnunciatorState?, blinkOn: Boolean) {
        val tone = when (state) {
            VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_NOMINAL -> PillTone.GREEN
            VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MINOR_ON -> PillTone.AMBER
            VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MINOR_FLASHING -> if (blinkOn) PillTone.AMBER else PillTone.OFF
            VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MAJOR_ON -> PillTone.RED
            VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MAJOR_FLASHING -> if (blinkOn) PillTone.RED else PillTone.OFF
            else -> PillTone.OFF
        }
        setPillStyle(view, tone)
    }

    private fun gaugeRatio(current: Float, max: Float): Float =
        if (max > 0f) (current / max).coerceIn(0f, 1f) else 0f

    companion object {
        private const val KEY_ACTIVE_TAB = "active_tab"
        private const val KEY_LAST_AUTO_CONTEXT = "last_auto_context"
    }
}
