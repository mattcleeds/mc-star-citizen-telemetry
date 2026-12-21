package com.sctelemetry.mfd

import android.graphics.PorterDuff
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.WindowManager
import android.widget.EditText
import android.widget.ImageView
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.sctelemetry.mfd.data.ActionTriggerResult
import com.sctelemetry.mfd.data.ActionsState
import com.sctelemetry.mfd.data.AppFunctionMode
import com.sctelemetry.mfd.data.ConnectionConfig
import com.sctelemetry.mfd.data.ConnectionStatus
import com.sctelemetry.mfd.data.TelemetryRepository
import com.sctelemetry.mfd.data.TelemetrySnapshot
import com.sctelemetry.mfd.databinding.ActivityMainBinding
import com.sctelemetry.mfd.ui.ControlsCatalog
import com.sctelemetry.mfd.ui.ControlsSituation
import com.sctelemetry.mfd.ui.ControlsSubPage
import com.sctelemetry.mfd.ui.DeckBuilder
import com.sctelemetry.mfd.ui.SituationalContextResolver
import com.sctelemetry.mfd.ui.SituationalSnapshot
import com.sctelemetry.mfd.ui.TelemetryFormatters
import com.sctelemetry.mfd.ui.TopLeftPanelMode
import com.sctelemetry.mfd.ui.TopRightPanelMode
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
import sc.game.telemetry.v1.Types.TurretFrame
import sc.game.telemetry.v1.Types.VehicleAnnunciator
import sc.game.telemetry.v1.Types.VehicleComponentDeploymentState
import sc.game.telemetry.v1.Types.VehicleDoorState
import sc.game.telemetry.v1.Types.VehicleMasterMode
import sc.game.telemetry.v1.Types.VehicleState
import sc.game.telemetry.v1.Types.WeaponsFrame
import java.util.Locale
import kotlin.math.roundToInt

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var config: ConnectionConfig

    private val uiScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val statusJobs = mutableListOf<Job>()
    private val uiHandler = Handler(Looper.getMainLooper())

    private var functionMode = AppFunctionMode.MFD
    private var controlsSubPage = ControlsSubPage.MAIN
    private var onFootCombatActive = false
    private var lastActionsState = ActionsState()
    private var lastSituational: SituationalSnapshot = SituationalContextResolver.resolve(null, false)

    // Dirty-tracking so Controls grid/pinned bar only rebuilds when state actually changes
    private var lastBuiltControlsKey: Triple<ControlsSubPage, ControlsSituation, ActionsState>? = null
    private var lastBuiltPinnedKey: Pair<ControlsSituation, ActionsState>? = null

    private var colorCyan = 0
    private var colorGreen = 0
    private var colorAmber = 0
    private var colorRed = 0
    private var colorPurple = 0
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
        colorPurple = ContextCompat.getColor(this, R.color.mfd_purple)
        colorTextPrimary = ContextCompat.getColor(this, R.color.mfd_text_primary)
        colorTextSecondary = ContextCompat.getColor(this, R.color.mfd_text_secondary)
        colorTextMuted = ContextCompat.getColor(this, R.color.mfd_text_muted)

        config = ConnectionConfig.load(this)
        functionMode = savedInstanceState?.getString(KEY_FUNCTION_MODE)
            ?.let { runCatching { AppFunctionMode.valueOf(it) }.getOrNull() }
            ?: config.functionMode
        controlsSubPage = savedInstanceState?.getString(KEY_CONTROLS_SUBPAGE)
            ?.let { runCatching { ControlsSubPage.valueOf(it) }.getOrNull() }
            ?: ControlsSubPage.MAIN
        onFootCombatActive = savedInstanceState?.getBoolean(KEY_ON_FOOT_COMBAT, false) ?: false

        setupHeaderButtons()
        setupControlsPanel()
        applyFunctionMode(functionMode, persist = false)
        selectControlsSubPage(controlsSubPage)
        applyImmersiveMode()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(KEY_FUNCTION_MODE, functionMode.name)
        outState.putString(KEY_CONTROLS_SUBPAGE, controlsSubPage.name)
        outState.putBoolean(KEY_ON_FOOT_COMBAT, onFootCombatActive)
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
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            )
    }

    private fun setupHeaderButtons() {
        binding.btnFuncMfd.setOnClickListener { applyFunctionMode(AppFunctionMode.MFD, persist = true) }
        binding.btnFuncControls.setOnClickListener { applyFunctionMode(AppFunctionMode.CONTROLS, persist = true) }
        binding.btnDemo.setOnClickListener {
            if (TelemetryRepository.status.value is ConnectionStatus.DemoMode) {
                TelemetryRepository.disconnect()
            } else {
                TelemetryRepository.startDemo()
            }
        }
        binding.btnConnect.setOnClickListener { showConnectionDialog() }
    }

    private fun setupControlsPanel() {
        val ctrl = binding.viewControls
        ctrl.btnCtrlMain.setOnClickListener { selectControlsSubPage(ControlsSubPage.MAIN) }
        ctrl.btnCtrlEmotes.setOnClickListener { selectControlsSubPage(ControlsSubPage.EMOTES) }
        ctrl.btnCtrlAll.setOnClickListener { selectControlsSubPage(ControlsSubPage.ALL) }
        ctrl.btnRefreshActions.setOnClickListener { TelemetryRepository.refreshActions() }
        ctrl.btnOnFootCombatToggle.setOnClickListener {
            onFootCombatActive = !onFootCombatActive
            updateControlsView(forceRebuild = true)
        }
        DeckBuilder.populateDemoScenarioBar(this, ctrl.demoScenarioBar) { actionName, holdMs ->
            TelemetryRepository.triggerAction(actionName, holdMs)
        }
    }

    private fun applyFunctionMode(mode: AppFunctionMode, persist: Boolean) {
        functionMode = mode
        if (persist && config.functionMode != mode) {
            config = config.copy(functionMode = mode)
            ConnectionConfig.save(this, config)
        }

        val isMfd = mode == AppFunctionMode.MFD
        binding.viewMfd.root.visibility = if (isMfd) View.VISIBLE else View.GONE
        binding.viewControls.root.visibility = if (isMfd) View.GONE else View.VISIBLE

        setPillStyle(binding.btnFuncMfd, if (isMfd) PillTone.CYAN else PillTone.OFF)
        setPillStyle(binding.btnFuncControls, if (!isMfd) PillTone.CYAN else PillTone.OFF)

        if (isMfd) {
            renderLatestSnapshot()
        } else {
            updateControlsView(forceRebuild = false)
        }
    }

    private fun selectControlsSubPage(page: ControlsSubPage) {
        controlsSubPage = page
        val ctrl = binding.viewControls
        setSubTabSelected(ctrl.btnCtrlMain, page == ControlsSubPage.MAIN)
        setSubTabSelected(ctrl.btnCtrlEmotes, page == ControlsSubPage.EMOTES)
        setSubTabSelected(ctrl.btnCtrlAll, page == ControlsSubPage.ALL)
        updateControlsView(forceRebuild = true)
    }

    private fun setSubTabSelected(view: TextView, selected: Boolean) {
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
                lastActionsState = state
                updateControlsView(forceRebuild = true)
            }
        }

        statusJobs += uiScope.launch {
            TelemetryRepository.lastActionResult.collectLatest { res ->
                if (res != null) renderActionFeedback(res)
            }
        }
    }

    private fun renderConnectionStatus(status: ConnectionStatus) {
        val isDemo = status is ConnectionStatus.DemoMode
        binding.viewControls.demoScenarioBar.visibility = if (isDemo) View.VISIBLE else View.GONE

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
        binding.viewControls.tvControlsFeedback.text = "$label: $statusTxt$detail"
        binding.viewControls.tvControlsFeedback.setTextColor(
            when (res.status) {
                TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_OK -> colorGreen
                TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_RATE_LIMITED,
                TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_FILTERED,
                TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_MAP_INACTIVE -> colorAmber
                else -> colorRed
            }
        )
    }

    private fun renderLatestSnapshot() {
        val snapshot = TelemetryRepository.getLatestSnapshot()
        val frame = snapshot.frame ?: return

        // Clear on-foot combat latch when seated; auto-arm if gunfire haptic fires while on foot
        if (SituationalContextResolver.isSeatedInVehicle(frame)) {
            onFootCombatActive = false
        } else if (SituationalContextResolver.hasOnFootGunfire(frame)) {
            onFootCombatActive = true
        }

        val situational = SituationalContextResolver.resolve(frame, onFootCombatActive)
        lastSituational = situational

        val blinkOn = ((SystemClock.uptimeMillis() / 350L) % 2L) == 0L
        val vehicle = if (frame.hasVehicle() && frame.vehicle.hasState()) frame.vehicle.state else null
        val actor = if (frame.hasActor()) frame.actor else null
        val weapons = if (frame.hasWeapons()) frame.weapons else null
        val turret = if (frame.hasTurret()) frame.turret else null
        val game = if (frame.hasGame()) frame.game else null

        // Always update compact app header
        binding.tvVehicleHeader.text = when {
            !situational.isOnFootOrUnknown && vehicle != null && vehicle.name.isNotBlank() ->
                vehicle.name.uppercase(Locale.US)
            actor != null && actor.hasState() -> {
                val handle = actor.state.playerName.ifBlank { "CITIZEN" }
                "$handle • ${TelemetryFormatters.formatLocomotion(actor.state.locomotion)}"
            }
            game != null -> TelemetryFormatters.formatGameState(game.state)
            else -> "SC TELEMETRY MFD"
        }

        binding.tvHeaderModeBadge.text = situational.situationBadge
        setPillStyle(
            binding.tvHeaderModeBadge,
            when (situational.topRight) {
                TopRightPanelMode.VEHICLE_MINING,
                TopRightPanelMode.VEHICLE_SALVAGE,
                TopRightPanelMode.VEHICLE_SCANNING -> PillTone.AMBER
                TopRightPanelMode.ON_FOOT_EXPANDED ->
                    if (onFootCombatActive) PillTone.RED else PillTone.GREEN
                else -> PillTone.CYAN
            }
        )

        if (functionMode == AppFunctionMode.MFD) {
            renderFixedPlayerStrip(actor, game)
            renderTopLeftQuarter(situational, vehicle, actor)
            renderTopRightQuarter(situational, vehicle, weapons, turret, actor, blinkOn)
            renderBottomPanel(snapshot, vehicle, actor, game)
        } else {
            updateControlsView(forceRebuild = false)
        }
    }

    private fun renderFixedPlayerStrip(actor: ActorFrame?, game: GameFrame?) {
        val mfd = binding.viewMfd
        val vitals = actor?.takeIf { it.hasVitals() }?.vitals
        val aState = actor?.takeIf { it.hasState() }?.state

        if (vitals != null) {
            val hp = gaugeRatio(vitals.health.current, vitals.health.max)
            val o2 = gaugeRatio(vitals.oxygen.current, vitals.oxygen.max)
            val hyd = gaugeRatio(vitals.thirst.current, vitals.thirst.max)
            val nut = gaugeRatio(vitals.hunger.current, vitals.hunger.max)
            val bodyTemp = vitals.bodyTemperature.current

            val hpColor = when {
                hp < 0.35f -> colorRed
                hp < 0.70f -> colorAmber
                else -> colorGreen
            }
            setStripMetric(mfd.ivStripHealth, mfd.tvStripHealth, TelemetryFormatters.formatPercent(hp), hpColor)

            val o2Color = if (o2 < 0.30f) colorRed else colorCyan
            setStripMetric(mfd.ivStripO2, mfd.tvStripO2, TelemetryFormatters.formatPercent(o2), o2Color)

            val hydColor = if (hyd < 0.25f) colorAmber else colorCyan
            setStripMetric(mfd.ivStripHydration, mfd.tvStripHydration, TelemetryFormatters.formatPercent(hyd), hydColor)

            val nutColor = if (nut < 0.25f) colorAmber else colorGreen
            setStripMetric(mfd.ivStripNutrition, mfd.tvStripNutrition, TelemetryFormatters.formatPercent(nut), nutColor)

            val tempColor = if (bodyTemp < 35f || bodyTemp > 39f) colorAmber else colorGreen
            setStripMetric(mfd.ivStripTemp, mfd.tvStripTemp, String.format(Locale.US, "%.1f°", bodyTemp), tempColor)

            val bpmColor = if (vitals.heartRate > 125f) colorAmber else colorCyan
            setStripMetric(mfd.ivStripHeart, mfd.tvStripHeart, "${vitals.heartRate.roundToInt()}", bpmColor)

            mfd.tvStripGravity.text = String.format(Locale.US, "%.1fG", vitals.gravity)

            if (vitals.intoxicationLevel > 0) {
                mfd.tvStripIntox.visibility = View.VISIBLE
                mfd.tvStripIntox.text = when (vitals.intoxicationLevel) {
                    1 -> "MILD BDL"
                    2 -> "INTOX"
                    else -> "OVERDOSE"
                }
                setPillStyle(mfd.tvStripIntox, if (vitals.intoxicationLevel >= 2) PillTone.RED else PillTone.AMBER)
            } else {
                mfd.tvStripIntox.visibility = View.GONE
            }
        } else {
            setStripMetric(mfd.ivStripHealth, mfd.tvStripHealth, "---", colorTextMuted)
            setStripMetric(mfd.ivStripO2, mfd.tvStripO2, "---", colorTextMuted)
            setStripMetric(mfd.ivStripHydration, mfd.tvStripHydration, "---", colorTextMuted)
            setStripMetric(mfd.ivStripNutrition, mfd.tvStripNutrition, "---", colorTextMuted)
            setStripMetric(mfd.ivStripTemp, mfd.tvStripTemp, "---", colorTextMuted)
            setStripMetric(mfd.ivStripHeart, mfd.tvStripHeart, "---", colorTextMuted)
            mfd.tvStripGravity.text = "---G"
            mfd.tvStripIntox.visibility = View.GONE
        }

        if (aState != null) {
            setStripMetric(mfd.ivStripUec, mfd.tvStripUec, TelemetryFormatters.formatCompactUec(aState.uecBalance), colorAmber)
            val cs = aState.crimeStat
            val csColor = when {
                cs >= 3 -> colorRed
                cs > 0 -> colorAmber
                else -> colorTextMuted
            }
            setStripMetric(mfd.ivStripCrimeStat, mfd.tvStripCrimeStat, "CS $cs", csColor)

            val loc = if (aState.hasLocation()) aState.location else null
            if (loc != null) {
                if (loc.armisticeZone) {
                    mfd.tvStripLaw.text = "ARM"
                    setPillStyle(mfd.tvStripLaw, PillTone.GREEN)
                } else {
                    mfd.tvStripLaw.text = "FREE"
                    setPillStyle(mfd.tvStripLaw, PillTone.AMBER)
                }
            } else {
                mfd.tvStripLaw.text = "---"
                setPillStyle(mfd.tvStripLaw, PillTone.OFF)
            }
        } else {
            setStripMetric(mfd.ivStripUec, mfd.tvStripUec, "---", colorTextMuted)
            setStripMetric(mfd.ivStripCrimeStat, mfd.tvStripCrimeStat, "CS -", colorTextMuted)
            mfd.tvStripLaw.text = "---"
            setPillStyle(mfd.tvStripLaw, PillTone.OFF)
        }

        val dbg = game?.takeIf { it.hasDebug() }?.debug
        mfd.tvStripExtra.text = when {
            dbg != null -> {
                val ping = if (dbg.hasNetwork()) String.format(Locale.US, " %.0fms", dbg.network.pingMs) else ""
                String.format(Locale.US, "%.0fFPS%s", dbg.fps, ping)
            }
            aState != null && aState.playerName.isNotBlank() -> aState.playerName
            else -> ""
        }
    }

    private fun renderTopLeftQuarter(
        situational: SituationalSnapshot,
        vehicle: VehicleState?,
        actor: ActorFrame?
    ) {
        val mfd = binding.viewMfd
        val showVitals = situational.topLeft == TopLeftPanelMode.VITALS
        mfd.tlVitals.visibility = if (showVitals) View.VISIBLE else View.GONE
        mfd.tlVehicleMfd.visibility = if (showVitals) View.GONE else View.VISIBLE

        if (showVitals) {
            val vitals = actor?.takeIf { it.hasVitals() }?.vitals
            val loco = actor?.takeIf { it.hasState() }?.state?.locomotion
            mfd.tvVitalsLocoBadge.text = if (loco != null) TelemetryFormatters.formatLocomotion(loco) else "UNKNOWN"

            if (vitals != null) {
                val hp = gaugeRatio(vitals.health.current, vitals.health.max)
                val o2 = gaugeRatio(vitals.oxygen.current, vitals.oxygen.max)
                val thirst = gaugeRatio(vitals.thirst.current, vitals.thirst.max)
                val hunger = gaugeRatio(vitals.hunger.current, vitals.hunger.max)

                mfd.barTlHealth.setGauge("HEALTH", TelemetryFormatters.formatPercent(hp), hp, if (hp < 0.35f) colorRed else colorGreen)
                mfd.barTlOxygen.setGauge("OXYGEN", TelemetryFormatters.formatPercent(o2), o2, if (o2 < 0.25f) colorRed else colorCyan)
                mfd.barTlHydration.setGauge("HYDRATION", TelemetryFormatters.formatPercent(thirst), thirst, if (thirst < 0.25f) colorAmber else colorCyan)
                mfd.barTlNutrition.setGauge("NUTRITION", TelemetryFormatters.formatPercent(hunger), hunger, if (hunger < 0.25f) colorAmber else colorGreen)

                mfd.pillTlHeartRate.text = "${vitals.heartRate.roundToInt()} BPM"
                setPillStyle(mfd.pillTlHeartRate, if (vitals.heartRate > 125f) PillTone.AMBER else PillTone.CYAN)

                mfd.pillTlBodyTemp.text = String.format(Locale.US, "%.1f°C", vitals.bodyTemperature.current)
                setPillStyle(mfd.pillTlBodyTemp, if (vitals.bodyTemperature.current < 35f || vitals.bodyTemperature.current > 39f) PillTone.AMBER else PillTone.GREEN)

                mfd.pillTlIntox.text = when (vitals.intoxicationLevel) {
                    0 -> "SOBER"
                    1 -> "MILD BDL"
                    2 -> "INTOX"
                    else -> "OVERDOSE"
                }
                setPillStyle(mfd.pillTlIntox, if (vitals.intoxicationLevel >= 2) PillTone.RED else if (vitals.intoxicationLevel == 1) PillTone.AMBER else PillTone.OFF)

                mfd.pillTlPressure.text = String.format(Locale.US, "%.2f ATM", vitals.pressure)
                setPillStyle(mfd.pillTlPressure, if (vitals.pressure < 0.1f) PillTone.AMBER else PillTone.CYAN)
            } else {
                mfd.barTlHealth.setGauge("HEALTH", "---", 0f, colorTextMuted)
                mfd.barTlOxygen.setGauge("OXYGEN", "---", 0f, colorTextMuted)
                mfd.barTlHydration.setGauge("HYDRATION", "---", 0f, colorTextMuted)
                mfd.barTlNutrition.setGauge("NUTRITION", "---", 0f, colorTextMuted)
            }
            return
        }

        // Seated Vehicle MFD (Ship / Ground / GravLev / Boat)
        val aState = actor?.takeIf { it.hasState() }?.state
        val role = aState?.let { TelemetryFormatters.formatCrewRole(it.crewRole) }.orEmpty()
        val vTypeLabel = TelemetryFormatters.formatVehicleType(situational.vehicleType)
        mfd.tvTlMfdHeader.text = "$vTypeLabel MFD"
        mfd.tvTlSeatBadge.text = if (role.isNotEmpty()) "$vTypeLabel • $role" else vTypeLabel

        val flight = vehicle?.takeIf { it.hasFlight() }?.flight
        val inst = flight?.takeIf { it.hasInstruments() }?.instruments
        val fState = flight?.takeIf { it.hasState() }?.state
        val fSet = flight?.takeIf { it.hasSettings() }?.settings

        if (inst != null) {
            mfd.compassMfd.setHeading(inst.heading, true)
            mfd.tvMfdSpeed.text = String.format(Locale.US, "%.0f m/s", inst.speed)
            mfd.tvMfdVsi.text = String.format(Locale.US, "%+.0f m/s", inst.verticalSpeedIndicator)
            mfd.tvMfdAlt.text = if (inst.hasAltitude()) TelemetryFormatters.formatDistance(inst.altitude.toDouble()) else "SPACE"
            mfd.tvMfdRadarAlt.text = "RDR ${TelemetryFormatters.formatDistance(inst.radarAltitude.toDouble())}"

            if (inst.hasGMeter()) {
                mfd.tvMfdGForce.text = String.format(Locale.US, "%.1f G", inst.gMeter.current)
                mfd.tvMfdGPeak.text = String.format(Locale.US, "PK %.1fG", inst.gMeter.max)
            } else {
                mfd.tvMfdGForce.text = "--- G"
                mfd.tvMfdGPeak.text = "PK ---"
            }

            mfd.barMfdH2.setGauge(
                "H2 FUEL",
                TelemetryFormatters.formatPercent(inst.hydrogenFuel),
                inst.hydrogenFuel,
                if (inst.hydrogenFuel < 0.2f) colorRed else colorCyan
            )
            if (inst.hasQuantumFuel()) {
                mfd.barMfdQt.setGauge(
                    "QT FUEL",
                    TelemetryFormatters.formatPercent(inst.quantumFuel),
                    inst.quantumFuel,
                    if (inst.quantumFuel < 0.15f) colorAmber else colorPurple
                )
            } else {
                mfd.barMfdQt.setGauge("QT FUEL", "N/A", 0f, colorTextMuted)
            }
            if (inst.hasBoost()) {
                val b = inst.boost
                val bColor = when {
                    b.critical -> colorRed
                    b.engaged -> colorAmber
                    else -> colorGreen
                }
                val bLabel = when {
                    b.engaged -> "BOOST [ON]"
                    b.critical -> "BOOST [CRIT]"
                    else -> "BOOST"
                }
                mfd.barMfdBoost.setGauge(bLabel, TelemetryFormatters.formatPercent(b.reserves), b.reserves, bColor)
            } else {
                mfd.barMfdBoost.setGauge("BOOST", "---", 0f, colorTextMuted)
            }
        } else {
            mfd.compassMfd.setHeading(0f, false)
            mfd.tvMfdSpeed.text = "--- m/s"
            mfd.tvMfdVsi.text = "---"
            mfd.tvMfdAlt.text = "---"
            mfd.tvMfdRadarAlt.text = "RDR ---"
            mfd.tvMfdGForce.text = "--- G"
            mfd.tvMfdGPeak.text = "PK ---"
            mfd.barMfdH2.setGauge("H2 FUEL", "---", 0f, colorTextMuted)
            mfd.barMfdQt.setGauge("QT FUEL", "---", 0f, colorTextMuted)
            mfd.barMfdBoost.setGauge("BOOST", "---", 0f, colorTextMuted)
        }

        // Pills row 1
        val mm = vehicle?.takeIf { it.hasMasterMode() }?.masterMode
        if (mm != null) {
            mfd.pillMfdMode.text = TelemetryFormatters.formatMasterMode(mm.mode, mm.spooled)
            setPillStyle(mfd.pillMfdMode, if (mm.spooled) PillTone.CYAN else PillTone.AMBER)
        } else {
            mfd.pillMfdMode.text = "MODE ---"
            setPillStyle(mfd.pillMfdMode, PillTone.OFF)
        }

        val gear = fState?.takeIf { it.hasGear() }?.gear
        mfd.pillMfdGear.text = "GEAR ${TelemetryFormatters.formatDeployment(gear)}"
        setPillStyle(
            mfd.pillMfdGear,
            when (gear) {
                VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED -> PillTone.GREEN
                VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING,
                VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING -> PillTone.AMBER
                else -> PillTone.OFF
            }
        )

        val vtol = fState?.takeIf { it.hasVtol() }?.vtol
        mfd.pillMfdVtol.text = "VTOL ${TelemetryFormatters.formatDeployment(vtol)}"
        setPillStyle(
            mfd.pillMfdVtol,
            if (vtol == VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED) PillTone.CYAN else PillTone.OFF
        )

        applyAvailabilityPill(mfd.pillMfdCoupled, "COUPLED", "DECPLD", fSet?.takeIf { it.hasIfcsCoupled() }?.ifcsCoupled)

        // Pills row 2
        applyAvailabilityPill(mfd.pillMfdCruise, "CRUISE", "CRUISE", fSet?.takeIf { it.hasIfcsCruiseMode() }?.ifcsCruiseMode)
        applyAvailabilityPill(mfd.pillMfdSpdLim, "SPD LIM", "SPD LIM", fSet?.takeIf { it.hasIfcsSpeedLimiter() }?.ifcsSpeedLimiter)

        val lights = vehicle?.lightsEnabled == true
        mfd.pillMfdLights.text = if (lights) "LIGHTS ON" else "LIGHTS"
        setPillStyle(mfd.pillMfdLights, if (lights) PillTone.AMBER else PillTone.OFF)

        val landedTxt = if (fState?.isLanded == true) "LND" else "AIR"
        val doorsOpen = vehicle?.takeIf { it.hasDoors() }?.doors?.openState == VehicleDoorState.DoorOpenState.DOOR_OPEN_STATE_OPENED
        val doorsTxt = if (vehicle?.hasDoors() == true) (if (doorsOpen) "OPEN" else "SHUT") else "---"
        mfd.pillMfdSurfaceDoors.text = "$landedTxt • $doorsTxt"
        setPillStyle(mfd.pillMfdSurfaceDoors, if (doorsOpen) PillTone.AMBER else PillTone.OFF)
    }

    private fun renderTopRightQuarter(
        situational: SituationalSnapshot,
        vehicle: VehicleState?,
        weapons: WeaponsFrame?,
        turret: TurretFrame?,
        actor: ActorFrame?,
        blinkOn: Boolean
    ) {
        val mfd = binding.viewMfd
        val mode = situational.topRight

        val showOnFoot = mode == TopRightPanelMode.ON_FOOT_EXPANDED
        val showNav = mode == TopRightPanelMode.VEHICLE_NAV_QUANTUM
        val showUtility = mode == TopRightPanelMode.VEHICLE_SCANNING ||
            mode == TopRightPanelMode.VEHICLE_MINING ||
            mode == TopRightPanelMode.VEHICLE_SALVAGE ||
            mode == TopRightPanelMode.VEHICLE_REFUEL
        val showCombat = !showOnFoot && !showNav && !showUtility

        mfd.trOnFootExpanded.visibility = if (showOnFoot) View.VISIBLE else View.GONE
        mfd.trCombatScm.visibility = if (showCombat) View.VISIBLE else View.GONE
        mfd.trNavQuantum.visibility = if (showNav) View.VISIBLE else View.GONE
        mfd.trUtilityMode.visibility = if (showUtility) View.VISIBLE else View.GONE

        when {
            showOnFoot -> renderTopRightOnFoot(actor)
            showNav -> renderTopRightNavQuantum(vehicle, blinkOn)
            showUtility -> renderTopRightUtility(mode, vehicle, blinkOn)
            else -> renderTopRightCombat(mode, vehicle, weapons, turret, blinkOn)
        }
    }

    private fun renderTopRightOnFoot(actor: ActorFrame?) {
        val mfd = binding.viewMfd
        val vitals = actor?.takeIf { it.hasVitals() }?.vitals
        val env = actor?.takeIf { it.hasEnvironment() }?.environment
        val aState = actor?.takeIf { it.hasState() }?.state

        if (vitals != null) {
            mfd.tvExpHeartRate.text = "${vitals.heartRate.roundToInt()} BPM"
            mfd.tvExpHeartRate.setTextColor(if (vitals.heartRate > 125f) colorAmber else colorCyan)

            val temp = vitals.bodyTemperature.current
            mfd.tvExpBodyTemp.text = String.format(Locale.US, "BODY: %.1f°C", temp)
            mfd.tvExpBodyTemp.setTextColor(if (temp < 35f || temp > 39f) colorAmber else colorGreen)

            mfd.tvExpIntox.text = when (vitals.intoxicationLevel) {
                0 -> "STATUS: SOBER"
                1 -> "STATUS: MILD BDL"
                2 -> "STATUS: INTOXICATED"
                else -> "STATUS: OVERDOSE"
            }
            mfd.tvExpIntox.setTextColor(if (vitals.intoxicationLevel >= 2) colorRed else if (vitals.intoxicationLevel == 1) colorAmber else colorTextSecondary)
            mfd.tvExpGravPress.text = String.format(Locale.US, "GRAV %.2fG • %.2f ATM", vitals.gravity, vitals.pressure)
        }

        if (env != null) {
            mfd.tvExpExtTemp.text = String.format(Locale.US, "%.1f°C", env.externalTemperature)
            mfd.tvExpExtTemp.setTextColor(
                if (env.externalTemperature < -60f || env.externalTemperature > 60f) colorAmber else colorTextPrimary
            )
            mfd.tvExpRadiation.text = String.format(Locale.US, "RADIATION: %.2f", env.ambientRadiationRate)
            mfd.tvExpRadiation.setTextColor(if (env.ambientRadiationRate > 0.5f) colorRed else colorTextSecondary)
            mfd.tvExpBreathable.text = if (env.breathableAtmosphere) "BREATHABLE" else "HELMET REQ"
            mfd.tvExpBreathable.setTextColor(if (env.breathableAtmosphere) colorGreen else colorAmber)
        }

        if (aState != null) {
            mfd.tvExpHandle.text = aState.playerName.ifBlank { "CITIZEN" }
            mfd.tvExpUec.text = TelemetryFormatters.formatUec(aState.uecBalance)
            mfd.tvExpCrimeStat.text = "CRIMESTAT: ${aState.crimeStat}"
            mfd.tvExpCrimeStat.setTextColor(if (aState.crimeStat > 0) colorRed else colorTextSecondary)

            val loc = if (aState.hasLocation()) aState.location else null
            if (loc != null) {
                mfd.tvExpArmistice.text = if (loc.armisticeZone) "ARMISTICE ZONE" else "WEAPONS FREE"
                mfd.tvExpArmistice.setTextColor(if (loc.armisticeZone) colorGreen else colorAmber)
                mfd.tvExpJurisdiction.text = if (loc.hasJurisdiction()) loc.jurisdiction.displayName else "UNMONITORED"
            } else {
                mfd.tvExpArmistice.text = "UNKNOWN ZONE"
                mfd.tvExpArmistice.setTextColor(colorTextMuted)
                mfd.tvExpJurisdiction.text = "---"
            }
        }
    }

    private fun renderTopRightCombat(
        mode: TopRightPanelMode,
        vehicle: VehicleState?,
        weapons: WeaponsFrame?,
        turret: TurretFrame?,
        blinkOn: Boolean
    ) {
        val mfd = binding.viewMfd
        mfd.tvTrCombatHeader.text = when (mode) {
            TopRightPanelMode.VEHICLE_MISSILE -> "SCM • MISSILE & ORDNANCE OPS"
            TopRightPanelMode.VEHICLE_TURRET -> "TURRET • SHIELDS & WEAPONS"
            else -> {
                val mm = vehicle?.takeIf { it.hasMasterMode() }?.masterMode?.mode
                if (mm == VehicleMasterMode.VEHICLE_MASTER_MODE_STEALTH) "STEALTH • DEFENSE & WEAPONS"
                else "SCM • SHIELDS & WEAPONS"
            }
        }

        val shields = vehicle?.takeIf { it.hasShields() }?.shields
        mfd.shieldHullCombat.updateState(
            shieldsPresent = shields != null,
            overallLevel = shields?.level ?: 0f,
            faceValues = shields?.facesList ?: emptyList(),
            hullPresent = vehicle?.hasHealth() == true,
            hullRatio = vehicle?.health ?: 0f
        )

        val shTxt = if (shields != null) TelemetryFormatters.formatPercent(shields.level) else "N/A"
        val hlTxt = if (vehicle?.hasHealth() == true) TelemetryFormatters.formatPercent(vehicle.health) else "N/A"
        mfd.tvTrShieldSummary.text = "SHD $shTxt   HULL $hlTxt"

        if (weapons != null) {
            mfd.tvTrWeaponPreset.text = "PRESET #${weapons.presetIndex + 1}: ${weapons.presetName.ifBlank { "DEFAULT" }}"
            var decoys = 0
            var noise = 0
            for (cm in weapons.countermeasuresList) {
                when (cm.type) {
                    Countermeasures.CountermeasureType.COUNTERMEASURE_TYPE_DECOY -> decoys += cm.amount
                    Countermeasures.CountermeasureType.COUNTERMEASURE_TYPE_NOISE -> noise += cm.amount
                    else -> Unit
                }
            }
            mfd.tvTrCountermeasures.text = "DECOY:$decoys  NOISE:$noise"

            val ws = if (weapons.hasSettings()) weapons.settings else null
            setBoolPill(mfd.pillTrStagger, ws?.staggeredFire == true)
            setBoolPill(mfd.pillTrGimbal, ws?.gimbalsLocked == true)
            setBoolPill(mfd.pillTrLagPip, ws?.useLagPips == true)
            if (mode == TopRightPanelMode.VEHICLE_TURRET && turret != null) {
                mfd.pillTrTurretNvg.text = if (turret.lightAmplification) "NVG ON" else "NVG"
                setBoolPill(mfd.pillTrTurretNvg, turret.lightAmplification)
            } else {
                mfd.pillTrTurretNvg.text = "1-PIP"
                setBoolPill(mfd.pillTrTurretNvg, ws?.useSinglePips == true)
            }

            if (weapons.weaponsCount > 0) {
                mfd.tvTrWeaponsList.text = weapons.weaponsList.take(5).joinToString("\n") { w ->
                    val tag = when {
                        w.readyToFire -> "[RDY]"
                        w.isPowered -> "[PWR]"
                        else -> "[OFF]"
                    }
                    val grp = if (w.containedInPreset) "*" else " "
                    "$grp$tag ${w.name}"
                }
            } else {
                mfd.tvTrWeaponsList.text = "No weapons reported"
            }
        } else {
            mfd.tvTrWeaponPreset.text = "PRESET: ---"
            mfd.tvTrCountermeasures.text = "D:-- N:--"
            mfd.tvTrWeaponsList.text = "Weapons telemetry inactive"
        }

        val ann = vehicle?.takeIf { it.hasAnnunciators() }?.annunciators
        applyAnnunciator(mfd.annPwr, ann?.pwr, blinkOn)
        applyAnnunciator(mfd.annWpn, ann?.wpn, blinkOn)
        applyAnnunciator(mfd.annThr, ann?.thr, blinkOn)
        applyAnnunciator(mfd.annShld, ann?.shld, blinkOn)
        applyAnnunciator(mfd.annCool, ann?.cool, blinkOn)
        applyAnnunciator(mfd.annQdrv, ann?.qdrv, blinkOn)
        applyAnnunciator(mfd.annRadr, ann?.radr, blinkOn)
        applyAnnunciator(mfd.annProx, ann?.prox, blinkOn)
        applyAnnunciator(mfd.annHit, ann?.hit, blinkOn)
        applyAnnunciator(mfd.annMisl, ann?.misl, blinkOn)
    }

    private fun renderTopRightNavQuantum(vehicle: VehicleState?, blinkOn: Boolean) {
        val mfd = binding.viewMfd
        val qt = vehicle?.takeIf { it.hasQuantumTravel() }?.quantumTravel
        val flight = vehicle?.takeIf { it.hasFlight() }?.flight
        val inst = flight?.takeIf { it.hasInstruments() }?.instruments
        val fSet = flight?.takeIf { it.hasSettings() }?.settings
        val ann = vehicle?.takeIf { it.hasAnnunciators() }?.annunciators

        if (qt != null) {
            mfd.tvNavQtStateBadge.text = TelemetryFormatters.formatQuantumState(qt.state)
            setPillStyle(
                mfd.tvNavQtStateBadge,
                when (qt.state) {
                    QuantumTravelState.QUANTUM_TRAVEL_STATE_TRAVELING -> PillTone.GREEN
                    QuantumTravelState.QUANTUM_TRAVEL_STATE_ALIGNING -> PillTone.CYAN
                    QuantumTravelState.QUANTUM_TRAVEL_STATE_COOLDOWN -> PillTone.AMBER
                    QuantumTravelState.QUANTUM_TRAVEL_STATE_IDLE -> PillTone.CYAN
                    else -> PillTone.OFF
                }
            )
            mfd.tvNavQtDest.text = if (qt.hasDestination()) "DEST: ${qt.destination.displayName}" else "DEST: NO TARGET LOCKED"
            mfd.barNavSpool.setGauge("QT SPOOL", TelemetryFormatters.formatPercent(qt.spoolRatio), qt.spoolRatio, colorCyan)
            mfd.barNavCalib.setGauge("CALIBRATION", TelemetryFormatters.formatPercent(qt.calibrationRatio), qt.calibrationRatio, colorGreen)
            mfd.tvNavEta.text = if (qt.hasEtaSeconds()) TelemetryFormatters.formatEta(qt.etaSeconds) else "---"
            mfd.tvNavDist.text = if (qt.hasRemainingDistanceM()) TelemetryFormatters.formatDistance(qt.remainingDistanceM) else "---"
        } else {
            mfd.tvNavQtStateBadge.text = "NO QDRV"
            setPillStyle(mfd.tvNavQtStateBadge, PillTone.OFF)
            mfd.tvNavQtDest.text = "DEST: NO QUANTUM DRIVE"
            mfd.barNavSpool.setGauge("QT SPOOL", "---", 0f, colorTextMuted)
            mfd.barNavCalib.setGauge("CALIBRATION", "---", 0f, colorTextMuted)
            mfd.tvNavEta.text = "---"
            mfd.tvNavDist.text = "---"
        }

        mfd.tvNavQtFuel.text = if (inst != null && inst.hasQuantumFuel()) {
            TelemetryFormatters.formatPercent(inst.quantumFuel)
        } else "N/A"

        applyAvailabilityPill(mfd.pillNavGSafe, "G-SAFE", "G-SAFE", fSet?.takeIf { it.hasIfcsGSafe() }?.ifcsGSafe)
        applyAvailabilityPill(mfd.pillNavEsp, "ESP", "ESP", fSet?.takeIf { it.hasIfcsEsp() }?.ifcsEsp)
        applyAvailabilityPill(mfd.pillNavGrav, "GRAV CMP", "GRAV CMP", fSet?.takeIf { it.hasIfcsGravityCompensation() }?.ifcsGravityCompensation)
        applyAvailabilityPill(mfd.pillNavProx, "PROX AST", "PROX AST", fSet?.takeIf { it.hasIfcsProximityAssist() }?.ifcsProximityAssist)
        applyAvailabilityPill(mfd.pillNavWind, "WIND CMP", "WIND CMP", fSet?.takeIf { it.hasIfcsWindCompensation() }?.ifcsWindCompensation)
        applyAvailabilityPill(mfd.pillNavStab, "STAB", "STAB", fSet?.takeIf { it.hasIfcsStability() }?.ifcsStability)

        val nvg = fSet?.flightLightAmplification == true
        mfd.pillNavNvg.text = if (nvg) "NVG ON" else "NVG"
        setBoolPill(mfd.pillNavNvg, nvg)

        applyAnnunciator(mfd.pillNavQdrvAnn, ann?.qdrv, blinkOn)
    }

    private fun renderTopRightUtility(
        mode: TopRightPanelMode,
        vehicle: VehicleState?,
        blinkOn: Boolean
    ) {
        val mfd = binding.viewMfd
        when (mode) {
            TopRightPanelMode.VEHICLE_SCANNING -> {
                mfd.tvTrUtilityHeader.text = "SCANNING • SENSORS & RADAR"
                mfd.tvTrUtilityBadge.text = "SCAN"
                mfd.tvUtilNote.text = "Sensors active. Long-press PING in Controls to pulse."
            }
            TopRightPanelMode.VEHICLE_MINING -> {
                mfd.tvTrUtilityHeader.text = "MINING • POWER & STATION-KEEPING"
                mfd.tvTrUtilityBadge.text = "MINING"
                mfd.tvUtilNote.text = "SC v1 gRPC exposes Mining mode & ship systems (laser/rock metrics pending CIG SDK)."
            }
            TopRightPanelMode.VEHICLE_SALVAGE -> {
                mfd.tvTrUtilityHeader.text = "SALVAGE • POWER & STATION-KEEPING"
                mfd.tvTrUtilityBadge.text = "SALVAGE"
                mfd.tvUtilNote.text = "SC v1 gRPC exposes Salvage mode & ship systems (beam/buffer metrics pending CIG SDK)."
            }
            else -> {
                mfd.tvTrUtilityHeader.text = "REFUEL • FUEL & POWER"
                mfd.tvTrUtilityBadge.text = "REFUEL"
                mfd.tvUtilNote.text = "Monitor H2/QT gauges & proximity assist while refueling."
            }
        }

        val shields = vehicle?.takeIf { it.hasShields() }?.shields
        mfd.shieldHullUtility.updateState(
            shieldsPresent = shields != null,
            overallLevel = shields?.level ?: 0f,
            faceValues = shields?.facesList ?: emptyList(),
            hullPresent = vehicle?.hasHealth() == true,
            hullRatio = vehicle?.health ?: 0f
        )

        val pwr = vehicle?.takeIf { it.hasPower() }?.power
        setBoolPill(mfd.uPwrPlant, pwr?.powerplants == true)
        setBoolPill(mfd.uPwrEng, pwr?.engines == true)
        setBoolPill(mfd.uPwrWpn, pwr?.weapons == true)
        setBoolPill(mfd.uPwrShldGen, pwr?.shieldGenerators == true)
        setBoolPill(mfd.uPwrShldEmit, pwr?.shieldEmitters == true)
        setBoolPill(mfd.uPwrCool, pwr?.coolers == true)
        setBoolPill(mfd.uPwrSens, pwr?.sensors == true)
        setBoolPill(mfd.uPwrLife, pwr?.lifeSupport == true)
        setBoolPill(mfd.uPwrGrav, pwr?.gravityGenerators == true)

        val ann = vehicle?.takeIf { it.hasAnnunciators() }?.annunciators
        applyAnnunciator(mfd.pillUtilRadr, ann?.radr, blinkOn)
        applyAnnunciator(mfd.pillUtilProx, ann?.prox, blinkOn)

        val flight = vehicle?.takeIf { it.hasFlight() }?.flight
        val fSet = flight?.takeIf { it.hasSettings() }?.settings
        val inst = flight?.takeIf { it.hasInstruments() }?.instruments
        applyAvailabilityPill(mfd.pillUtilGravCmp, "GRAV CMP", "GRAV CMP", fSet?.takeIf { it.hasIfcsGravityCompensation() }?.ifcsGravityCompensation)

        val nvg = fSet?.flightLightAmplification == true
        mfd.pillUtilNvg.text = if (nvg) "NVG ON" else "NVG"
        setBoolPill(mfd.pillUtilNvg, nvg)

        mfd.tvUtilMetrics.text = if (inst != null) {
            String.format(
                Locale.US,
                "RDR ALT %s  •  SPD %.0f m/s  •  ATMO %.2f kg/m³",
                TelemetryFormatters.formatDistance(inst.radarAltitude.toDouble()),
                inst.speed,
                inst.atmosphericDensity
            )
        } else {
            "RDR ALT ---  •  ATMO ---"
        }
    }

    private fun renderBottomPanel(
        snapshot: TelemetrySnapshot,
        vehicle: VehicleState?,
        actor: ActorFrame?,
        game: GameFrame?
    ) {
        val mfd = binding.viewMfd

        // Col 1: Active Mission / Contract
        val contract = snapshot.cachedContract
        if (contract != null) {
            mfd.tvMissionTitle.text = contract.title.ifBlank { "ACTIVE CONTRACT" }
            mfd.tvMissionProgress.text = "${contract.objectivesCompleted}/${contract.objectivesTotal}"
            setPillStyle(mfd.tvMissionProgress, PillTone.CYAN)
            mfd.tvMissionObjective.text = if (contract.hasCurrentObjective()) {
                contract.currentObjective.text
            } else {
                "No active objective text"
            }
            mfd.tvMissionGiver.text = if (contract.giverName.isNotBlank()) "GIVER: ${contract.giverName}" else ""

            if (contract.hasEndsAtUnixMs()) {
                val nowMs = snapshot.frame?.takeIf { it.hasHeader() }?.header?.gameTimeUnixMs
                    ?: System.currentTimeMillis()
                mfd.tvMissionTimer.visibility = View.VISIBLE
                mfd.tvMissionTimer.text = "⏱ ${TelemetryFormatters.formatCountdown(contract.endsAtUnixMs, nowMs)}"
            } else {
                mfd.tvMissionTimer.visibility = View.GONE
            }
        } else {
            mfd.tvMissionTitle.text = "NO TRACKED CONTRACT"
            mfd.tvMissionProgress.text = "0/0"
            setPillStyle(mfd.tvMissionProgress, PillTone.OFF)
            mfd.tvMissionTimer.visibility = View.GONE
            mfd.tvMissionObjective.text = "Track a mission in mobiGlas to display live objectives."
            mfd.tvMissionGiver.text = ""
        }

        // Col 2: Location, Jurisdiction & Recent Events
        val aState = actor?.takeIf { it.hasState() }?.state
        val loc = aState?.takeIf { it.hasLocation() }?.location
        if (loc != null && loc.hierarchyCount > 0) {
            mfd.tvBottomLocation.text = loc.hierarchyList.joinToString(" › ") { it.displayName.ifBlank { it.id } }
            val jur = if (loc.hasJurisdiction()) loc.jurisdiction.displayName else "UNMONITORED"
            val arm = if (loc.armisticeZone) "ARMISTICE" else "WEAPONS FREE"
            mfd.tvBottomJurisdiction.text = "$jur  •  $arm"
        } else {
            mfd.tvBottomLocation.text = "DEEP SPACE / UNKNOWN"
            mfd.tvBottomJurisdiction.text = "LAW: UNMONITORED"
        }

        mfd.tvBottomEvents.text = if (snapshot.recentEvents.isNotEmpty()) {
            "EVT: " + snapshot.recentEvents.takeLast(3).joinToString(" • ") {
                TelemetryFormatters.formatEvent(it.type)
            }
        } else {
            "EVT: NONE"
        }

        // Col 3: In Atmo, Breathable, External Environment & Performance
        val inst = vehicle?.takeIf { it.hasFlight() }?.flight?.takeIf { it.hasInstruments() }?.instruments
        val vitals = actor?.takeIf { it.hasVitals() }?.vitals
        val env = actor?.takeIf { it.hasEnvironment() }?.environment

        val inAtmo: Boolean
        val atmoLabel: String
        when {
            inst != null -> {
                inAtmo = inst.atmosphericDensity > 0.001f
                atmoLabel = if (inAtmo) String.format(Locale.US, "ATMO %.2f", inst.atmosphericDensity) else "VACUUM"
            }
            vitals != null -> {
                inAtmo = vitals.pressure > 0.01f
                atmoLabel = if (inAtmo) String.format(Locale.US, "ATMO %.1f", vitals.pressure) else "VACUUM"
            }
            else -> {
                inAtmo = false
                atmoLabel = "ATMO ---"
            }
        }
        mfd.pillBottomAtmo.text = atmoLabel
        setPillStyle(mfd.pillBottomAtmo, if (inAtmo) PillTone.CYAN else PillTone.OFF)

        if (env != null) {
            mfd.pillBottomBreathable.text = if (env.breathableAtmosphere) "BREATHABLE" else "NO O2"
            setPillStyle(mfd.pillBottomBreathable, if (env.breathableAtmosphere) PillTone.GREEN else PillTone.AMBER)

            mfd.pillBottomExtTemp.text = String.format(Locale.US, "EXT %.0f°C", env.externalTemperature)
            setPillStyle(
                mfd.pillBottomExtTemp,
                if (env.externalTemperature < -60f || env.externalTemperature > 60f) PillTone.AMBER else PillTone.OFF
            )

            mfd.pillBottomRad.text = String.format(Locale.US, "RAD %.2f", env.ambientRadiationRate)
            setPillStyle(mfd.pillBottomRad, if (env.ambientRadiationRate > 0.5f) PillTone.RED else PillTone.OFF)
        } else {
            mfd.pillBottomBreathable.text = "O2 ---"
            setPillStyle(mfd.pillBottomBreathable, PillTone.OFF)
            mfd.pillBottomExtTemp.text = "EXT ---"
            setPillStyle(mfd.pillBottomExtTemp, PillTone.OFF)
            mfd.pillBottomRad.text = "RAD ---"
            setPillStyle(mfd.pillBottomRad, PillTone.OFF)
        }

        val dbg = game?.takeIf { it.hasDebug() }?.debug
        mfd.tvBottomPerf.text = if (dbg != null) {
            val srv = if (dbg.hasServer()) String.format(Locale.US, " | SRV %.0f", dbg.server.fps) else ""
            val ping = if (dbg.hasNetwork()) String.format(Locale.US, " | %.0fms", dbg.network.pingMs) else ""
            val shard = if (dbg.hasShardName()) " | ${dbg.shardName}" else ""
            String.format(Locale.US, "FPS %.0f%s%s%s", dbg.fps, srv, ping, shard)
        } else {
            val gm = game?.gameMode?.ifBlank { "SC" } ?: "SC"
            "$gm  •  SEQ #${snapshot.receivedFrameCount}"
        }
    }

    private fun updateControlsView(forceRebuild: Boolean) {
        val ctrl = binding.viewControls
        val frame = TelemetryRepository.getLatestSnapshot().frame
        val situational = SituationalContextResolver.resolve(frame, onFootCombatActive)
        lastSituational = situational

        ctrl.tvControlsSituation.text = situational.situationBadge
        setPillStyle(
            ctrl.tvControlsSituation,
            if (situational.controlsSituation == ControlsSituation.ON_FOOT_COMBAT) PillTone.RED else PillTone.CYAN
        )

        val showCombatToggle = situational.isOnFootOrUnknown && controlsSubPage == ControlsSubPage.MAIN
        ctrl.btnOnFootCombatToggle.visibility = if (showCombatToggle) View.VISIBLE else View.GONE
        if (showCombatToggle) {
            ctrl.btnOnFootCombatToggle.text = if (onFootCombatActive) "COMBAT: ON" else "COMBAT: OFF"
            setPillStyle(ctrl.btnOnFootCombatToggle, if (onFootCombatActive) PillTone.RED else PillTone.OFF)
        }

        val pinnedKey = situational.controlsSituation to lastActionsState
        if (forceRebuild || pinnedKey != lastBuiltPinnedKey) {
            lastBuiltPinnedKey = pinnedKey
            val pinned = ControlsCatalog.resolvePinnedActions(lastActionsState.actions, situational.controlsSituation)
            DeckBuilder.populatePinnedBar(this, ctrl.pinnedActionsContainer, pinned) { name, holdMs ->
                TelemetryRepository.triggerAction(name, holdMs)
            }
        }

        val gridKey = Triple(controlsSubPage, situational.controlsSituation, lastActionsState)
        if (forceRebuild || gridKey != lastBuiltControlsKey) {
            lastBuiltControlsKey = gridKey
            val sections = ControlsCatalog.buildSections(
                subPage = controlsSubPage,
                actions = lastActionsState.actions,
                situation = situational.controlsSituation
            )
            val emptyMsg = when (controlsSubPage) {
                ControlsSubPage.EMOTES ->
                    "No emotes reported by Star Citizen yet.\n\nTap DEMO to preview character emotes, or CONNECT with 'Game Telemetry Actions' enabled."
                else ->
                    "No actions loaded yet.\n\nTap DEMO to try interactive situational controls, or CONNECT to Star Citizen with 'Game Telemetry Actions' enabled."
            }
            DeckBuilder.populateCategorizedGrid(
                context = this,
                container = ctrl.controlsGridContainer,
                sections = sections,
                loading = lastActionsState.loading,
                error = lastActionsState.error,
                emptyMessage = emptyMsg,
                onTrigger = { name, holdMs -> TelemetryRepository.triggerAction(name, holdMs) }
            )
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
                            functionMode = functionMode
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

    private fun setStripMetric(icon: ImageView, label: TextView, text: String, color: Int) {
        icon.setColorFilter(color, PorterDuff.Mode.SRC_IN)
        label.text = text
        label.setTextColor(color)
    }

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
        private const val KEY_FUNCTION_MODE = "function_mode"
        private const val KEY_CONTROLS_SUBPAGE = "controls_subpage"
        private const val KEY_ON_FOOT_COMBAT = "on_foot_combat"
    }
}
