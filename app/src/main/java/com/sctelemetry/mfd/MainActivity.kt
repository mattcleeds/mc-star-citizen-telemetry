package com.sctelemetry.mfd

import android.graphics.PorterDuff
import android.graphics.Typeface
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.view.View
import android.view.WindowManager
import android.widget.EditText
import android.widget.ImageView
import android.widget.TextView
import android.widget.Toast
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
import com.sctelemetry.mfd.ui.ControlsLayoutStore
import com.sctelemetry.mfd.ui.ControlsSituation
import com.sctelemetry.mfd.ui.ControlsSubPage
import com.sctelemetry.mfd.ui.CustomControlsLayout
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
import kotlinx.coroutines.withContext
import org.json.JSONObject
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
import java.net.HttpURLConnection
import java.net.URL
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
    private var cycleModesEnabled = false
    private var cycleModeIndex = 0
    private var lastActionsState = ActionsState()
    private var lastSituational: SituationalSnapshot = SituationalContextResolver.resolve(null, false)

    // Dirty-tracking so Controls grid/pinned bar only rebuilds when state actually changes
    private var customControlsLayout: CustomControlsLayout? = null
    private var lastLayoutStamp: Long = Long.MIN_VALUE
    private var lastLayoutPollMs: Long = 0L
    private var lastBridgeHelloMs: Long = 0L
    private var lastBuiltControlsKey: String? = null
    private var lastBuiltPinnedKey: String? = null
    private var lastRenderedEvents: List<com.sctelemetry.mfd.data.EventLogEntry>? = null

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

    private val cycleModesTick = object : Runnable {
        override fun run() {
            if (!cycleModesEnabled || TelemetryRepository.status.value !is ConnectionStatus.DemoMode) {
                return
            }
            cycleModeIndex = (cycleModeIndex + 1) % DEMO_CYCLE_SEQUENCE.size
            val nextAction = DEMO_CYCLE_SEQUENCE[cycleModeIndex]
            if (nextAction != "demo_gunfire_pulse") {
                onFootCombatActive = false
            }
            TelemetryRepository.triggerAction(nextAction, null)
            scheduleNextCycleTick()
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
        cycleModesEnabled = savedInstanceState?.getBoolean(KEY_CYCLE_MODES, false) ?: false
        cycleModeIndex = savedInstanceState?.getInt(KEY_CYCLE_INDEX, 0) ?: 0

        setupHeaderButtons()
        setupControlsPanel()
        setupCompactShieldViews()
        refreshCustomControlsLayout(force = true)
        updateCycleModesButton()
        applyFunctionMode(functionMode, persist = false)
        selectControlsSubPage(controlsSubPage)
        applyImmersiveMode()

        // Attempt to connect with the last known connection on fresh app launch
        if (savedInstanceState == null && !autoConnectAttempted) {
            autoConnectAttempted = true
            if (config.canAutoConnect() && TelemetryRepository.status.value is ConnectionStatus.Disconnected) {
                TelemetryRepository.connect(config)
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(KEY_FUNCTION_MODE, functionMode.name)
        outState.putString(KEY_CONTROLS_SUBPAGE, controlsSubPage.name)
        outState.putBoolean(KEY_ON_FOOT_COMBAT, onFootCombatActive)
        outState.putBoolean(KEY_CYCLE_MODES, cycleModesEnabled)
        outState.putInt(KEY_CYCLE_INDEX, cycleModeIndex)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) applyImmersiveMode()
    }

    override fun onStart() {
        super.onStart()
        refreshCustomControlsLayout(force = true)
        observeRepository()
        notifyBridgeOnLaunch()
        uiHandler.removeCallbacks(refreshTick)
        uiHandler.post(refreshTick)
        if (cycleModesEnabled && TelemetryRepository.status.value is ConnectionStatus.DemoMode) {
            scheduleNextCycleTick()
        }
    }

    /**
     * Notifies the PC Bridge app when this tablet launches or resumes so USB-connected
     * tablets can be version-checked and updated automatically if a newer APK is bundled.
     */
    private fun notifyBridgeOnLaunch() {
        val now = SystemClock.uptimeMillis()
        if (now - lastBridgeHelloMs < BRIDGE_HELLO_DEBOUNCE_MS) return
        lastBridgeHelloMs = now

        val configuredHost = config.host.trim()
        val candidates = mutableListOf("127.0.0.1" to "usb")
        if (configuredHost.isNotEmpty() && configuredHost != "127.0.0.1" && !configuredHost.equals("localhost", ignoreCase = true)) {
            candidates.add(configuredHost to "wifi")
        }

        statusJobs += uiScope.launch(Dispatchers.IO) {
            for ((host, transport) in candidates) {
                val reply = postTabletHello(host, BRIDGE_WEB_PORT, transport) ?: continue
                val updateAvailable = reply.optBoolean("updateAvailable", false)
                val updateStarted = reply.optBoolean("updateStarted", false)
                val targetVersion = reply.optString("targetVersion", "").trim()
                if (updateAvailable && targetVersion.isNotBlank()) {
                    withContext(Dispatchers.Main) {
                        val msg = if (updateStarted) {
                            "Updating SC Telemetry MFD to v$targetVersion..."
                        } else {
                            "SC Telemetry MFD v$targetVersion available on Bridge"
                        }
                        Toast.makeText(
                            this@MainActivity,
                            msg,
                            if (updateStarted) Toast.LENGTH_LONG else Toast.LENGTH_SHORT
                        ).show()
                    }
                }
                break
            }
        }
    }

    private fun postTabletHello(host: String, port: Int, transport: String): JSONObject? {
        var conn: HttpURLConnection? = null
        return try {
            val url = URL("http://$host:$port/api/tablet-hello")
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = if (transport == "usb") 800 else 1500
                readTimeout = 1500
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
            val body = JSONObject().apply {
                put("versionName", BuildConfig.VERSION_NAME)
                put("versionCode", BuildConfig.VERSION_CODE)
                put("transport", transport)
            }.toString().toByteArray(Charsets.UTF_8)
            conn.outputStream.use { it.write(body) }
            if (conn.responseCode == HttpURLConnection.HTTP_OK) {
                val raw = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                JSONObject(raw)
            } else {
                null
            }
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    override fun onStop() {
        super.onStop()
        uiHandler.removeCallbacks(refreshTick)
        uiHandler.removeCallbacks(cycleModesTick)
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
        binding.btnCycleModes.setOnClickListener {
            if (TelemetryRepository.status.value !is ConnectionStatus.DemoMode) return@setOnClickListener
            cycleModesEnabled = !cycleModesEnabled
            updateCycleModesButton()
            uiHandler.removeCallbacks(cycleModesTick)
            if (cycleModesEnabled) {
                scheduleNextCycleTick()
            }
        }
        binding.btnDemo.setOnClickListener {
            if (TelemetryRepository.status.value is ConnectionStatus.DemoMode) {
                setCycleModesStopped()
                TelemetryRepository.disconnect()
            } else {
                cycleModeIndex = 0
                TelemetryRepository.startDemo()
            }
        }
        binding.btnConnect.setOnClickListener { showConnectionDialog() }
    }

    private fun scheduleNextCycleTick() {
        uiHandler.removeCallbacks(cycleModesTick)
        val intervalMs = config.demoCycleSeconds
            .coerceIn(ConnectionConfig.MIN_DEMO_CYCLE_SECONDS, ConnectionConfig.MAX_DEMO_CYCLE_SECONDS) * 1000L
        uiHandler.postDelayed(cycleModesTick, intervalMs)
    }

    private fun setCycleModesStopped() {
        cycleModesEnabled = false
        uiHandler.removeCallbacks(cycleModesTick)
        updateCycleModesButton()
    }

    private fun updateCycleModesButton() {
        binding.btnCycleModes.text = "CYCLE MODES"
        setPillStyle(binding.btnCycleModes, if (cycleModesEnabled) PillTone.GREEN else PillTone.OFF)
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

    private fun setupCompactShieldViews() {
        val mfd = binding.viewMfd
        // NAV and Refuel keep compact shield rings without outer numbers;
        // Scan, Mining, and Salvage match SCM's full-size ShieldHullView with face percentages.
        mfd.shieldHullNav.setShowFaceLabels(false)
        mfd.shieldHullRefuel.setShowFaceLabels(false)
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
        binding.btnCycleModes.visibility = if (isDemo) View.VISIBLE else View.GONE
        if (!isDemo && cycleModesEnabled) {
            setCycleModesStopped()
        } else if (isDemo) {
            updateCycleModesButton()
        }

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
                val isUsbLocal = status.endpoint.startsWith("127.0.0.1:") || status.endpoint.startsWith("localhost:")
                binding.tvConnectionStatus.text = if (isUsbLocal) {
                    "LIVE STAR CITIZEN TELEMETRY • USB CONNECTION"
                } else {
                    "LIVE STAR CITIZEN TELEMETRY • LAN WIFI CONNECTION"
                }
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
                TopRightPanelMode.VEHICLE_SCANNING,
                TopRightPanelMode.GUNNER_DEFENSE -> PillTone.AMBER
                TopRightPanelMode.ON_FOOT_EXPANDED ->
                    if (onFootCombatActive) PillTone.RED else PillTone.GREEN
                else -> PillTone.CYAN
            }
        )

        val gunfireActive = frame.hasForceFeedback() &&
            frame.forceFeedback.gunfire > SituationalContextResolver.GUNFIRE_COMBAT_THRESHOLD

        if (functionMode == AppFunctionMode.MFD) {
            renderFixedPlayerStrip(actor, game)
            renderTopLeftQuarter(situational, vehicle, weapons, turret, actor, gunfireActive)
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
                    1 -> "MILD INTOX"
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
        weapons: WeaponsFrame?,
        turret: TurretFrame?,
        actor: ActorFrame?,
        gunfireActive: Boolean
    ) {
        val mfd = binding.viewMfd
        val showVitals = situational.topLeft == TopLeftPanelMode.VITALS
        val showCopilot = situational.topLeft == TopLeftPanelMode.COPILOT_MFD
        val showGunner = situational.topLeft == TopLeftPanelMode.GUNNER_MFD
        val showPilot = !showVitals && !showCopilot && !showGunner

        mfd.tlVitals.visibility = if (showVitals) View.VISIBLE else View.GONE
        mfd.tlVehicleMfd.visibility = if (showPilot) View.VISIBLE else View.GONE
        mfd.tlCopilotMfd.root.visibility = if (showCopilot) View.VISIBLE else View.GONE
        mfd.tlGunnerMfd.root.visibility = if (showGunner) View.VISIBLE else View.GONE

        if (showCopilot) {
            renderTopLeftCopilot(situational, vehicle, actor)
            return
        }
        if (showGunner) {
            renderTopLeftGunner(vehicle, weapons, turret, actor, gunfireActive)
            return
        }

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
                    1 -> "MILD INTOX"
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

        val lampOn = fSet?.flightLightAmplification == true
        mfd.pillMfdLamp.text = "LAMP"
        setPillStyle(mfd.pillMfdLamp, if (lampOn) PillTone.AMBER else PillTone.OFF)
    }

    private fun renderTopLeftCopilot(
        situational: SituationalSnapshot,
        vehicle: VehicleState?,
        actor: ActorFrame?
    ) {
        val mfd = binding.viewMfd.tlCopilotMfd
        val aState = actor?.takeIf { it.hasState() }?.state
        val vTypeLabel = TelemetryFormatters.formatVehicleType(situational.vehicleType)
        mfd.tvCopilotTlHeader.text = "$vTypeLabel • COPILOT"

        val opMode = if (aState != null && aState.hasOperatorMode()) aState.operatorMode else null
        val opText = if (opMode != null) TelemetryFormatters.formatOperatorMode(opMode) else "STANDBY"
        val opActive = opMode != null &&
            opMode != sc.game.telemetry.v1.Types.ActorOperatorMode.ACTOR_OPERATOR_MODE_UNSPECIFIED &&
            opMode != sc.game.telemetry.v1.Types.ActorOperatorMode.ACTOR_OPERATOR_MODE_INACTIVE
        mfd.tvCopilotOpBadge.text = if (opText == "---") "OP: STANDBY" else "OP: $opText"
        setPillStyle(mfd.tvCopilotOpBadge, if (opActive) PillTone.CYAN else PillTone.OFF)

        val flight = vehicle?.takeIf { it.hasFlight() }?.flight
        val inst = flight?.takeIf { it.hasInstruments() }?.instruments
        val fState = flight?.takeIf { it.hasState() }?.state
        val pwr = vehicle?.takeIf { it.hasPower() }?.power

        if (inst != null) {
            mfd.tvCopilotSpeed.text = String.format(Locale.US, "%.0f m/s", inst.speed)
            mfd.tvCopilotVsi.text = String.format(Locale.US, "VSI %+.0f", inst.verticalSpeedIndicator)
            mfd.tvCopilotHeading.text = String.format(Locale.US, "%03d°", inst.heading.roundToInt() % 360)
            mfd.tvCopilotGForce.text = if (inst.hasGMeter()) {
                String.format(Locale.US, "%.1f G", inst.gMeter.current)
            } else "--- G"
            mfd.tvCopilotAlt.text = if (inst.hasAltitude()) {
                TelemetryFormatters.formatDistance(inst.altitude.toDouble())
            } else "SPACE"
            mfd.tvCopilotRadarAlt.text = "RDR ${TelemetryFormatters.formatDistance(inst.radarAltitude.toDouble())}"

            mfd.barCopilotH2.setGauge(
                "H2 FUEL",
                TelemetryFormatters.formatPercent(inst.hydrogenFuel),
                inst.hydrogenFuel,
                if (inst.hydrogenFuel < 0.2f) colorRed else colorCyan
            )
            if (inst.hasQuantumFuel()) {
                mfd.barCopilotQt.setGauge(
                    "QT FUEL",
                    TelemetryFormatters.formatPercent(inst.quantumFuel),
                    inst.quantumFuel,
                    if (inst.quantumFuel < 0.15f) colorAmber else colorPurple
                )
            } else {
                mfd.barCopilotQt.setGauge("QT FUEL", "N/A", 0f, colorTextMuted)
            }
        } else {
            mfd.tvCopilotSpeed.text = "--- m/s"
            mfd.tvCopilotVsi.text = "VSI ---"
            mfd.tvCopilotHeading.text = "---°"
            mfd.tvCopilotGForce.text = "--- G"
            mfd.tvCopilotAlt.text = "---"
            mfd.tvCopilotRadarAlt.text = "RDR ---"
            mfd.barCopilotH2.setGauge("H2 FUEL", "---", 0f, colorTextMuted)
            mfd.barCopilotQt.setGauge("QT FUEL", "---", 0f, colorTextMuted)
        }

        val mm = vehicle?.takeIf { it.hasMasterMode() }?.masterMode
        if (mm != null) {
            mfd.tvCopilotMasterMode.text = TelemetryFormatters.formatMasterMode(mm.mode, mm.spooled)
            mfd.tvCopilotMasterMode.setTextColor(
                when {
                    !mm.spooled -> colorAmber
                    mm.mode == VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION -> colorPurple
                    else -> colorCyan
                }
            )
        } else {
            mfd.tvCopilotMasterMode.text = "---"
            mfd.tvCopilotMasterMode.setTextColor(colorTextMuted)
        }
        mfd.tvCopilotSeatName.text = aState?.seatName?.ifBlank { "COPILOT" }?.uppercase(Locale.US) ?: "COPILOT"

        val qt = vehicle?.takeIf { it.hasQuantumTravel() }?.quantumTravel
        if (qt != null) {
            mfd.tvCopilotQtState.text = TelemetryFormatters.formatQuantumState(qt.state)
            setPillStyle(
                mfd.tvCopilotQtState,
                when (qt.state) {
                    QuantumTravelState.QUANTUM_TRAVEL_STATE_TRAVELING -> PillTone.GREEN
                    QuantumTravelState.QUANTUM_TRAVEL_STATE_ALIGNING,
                    QuantumTravelState.QUANTUM_TRAVEL_STATE_IDLE -> PillTone.CYAN
                    QuantumTravelState.QUANTUM_TRAVEL_STATE_COOLDOWN -> PillTone.AMBER
                    else -> PillTone.OFF
                }
            )
            mfd.tvCopilotQtDest.text = if (qt.hasDestination()) "DEST: ${qt.destination.displayName}" else "DEST: NO TARGET"
            val parts = mutableListOf(
                "SPL ${TelemetryFormatters.formatPercent(qt.spoolRatio)}",
                "CAL ${TelemetryFormatters.formatPercent(qt.calibrationRatio)}"
            )
            if (qt.hasEtaSeconds()) parts.add("ETA ${TelemetryFormatters.formatEta(qt.etaSeconds)}")
            if (qt.hasRemainingDistanceM()) parts.add(TelemetryFormatters.formatDistance(qt.remainingDistanceM))
            mfd.tvCopilotQtProgress.text = parts.joinToString(" • ")
        } else {
            mfd.tvCopilotQtState.text = "NO QDRV"
            setPillStyle(mfd.tvCopilotQtState, PillTone.OFF)
            mfd.tvCopilotQtDest.text = "DEST: NO QUANTUM DRIVE"
            mfd.tvCopilotQtProgress.text = "QUANTUM SYSTEM UNAVAILABLE"
        }

        // Full 9-bus power matrix
        setBoolPill(mfd.pillCopilotPwrPlant, pwr?.powerplants == true)
        setBoolPill(mfd.pillCopilotPwrEng, pwr?.engines == true)
        setBoolPill(mfd.pillCopilotPwrWpn, pwr?.weapons == true)
        setBoolPill(mfd.pillCopilotPwrCool, pwr?.coolers == true)
        setBoolPill(mfd.pillCopilotPwrSens, pwr?.sensors == true)
        setBoolPill(mfd.pillCopilotPwrShdGen, pwr?.shieldGenerators == true)
        setBoolPill(mfd.pillCopilotPwrShdEmt, pwr?.shieldEmitters == true)
        setBoolPill(mfd.pillCopilotPwrLife, pwr?.lifeSupport == true)
        setBoolPill(mfd.pillCopilotPwrGrav, pwr?.gravityGenerators == true)

        // Ship utility & access row
        val gear = fState?.takeIf { it.hasGear() }?.gear
        mfd.pillCopilotGear.text = "GEAR ${TelemetryFormatters.formatDeployment(gear)}"
        setPillStyle(
            mfd.pillCopilotGear,
            when (gear) {
                VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED -> PillTone.GREEN
                VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING,
                VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING -> PillTone.AMBER
                else -> PillTone.OFF
            }
        )

        val doors = vehicle?.takeIf { it.hasDoors() }?.doors
        val doorsOpen = doors?.openState == VehicleDoorState.DoorOpenState.DOOR_OPEN_STATE_OPENED
        mfd.pillCopilotDoors.text = when (doors?.openState) {
            VehicleDoorState.DoorOpenState.DOOR_OPEN_STATE_OPENED -> "DOORS OPEN"
            VehicleDoorState.DoorOpenState.DOOR_OPEN_STATE_CLOSED -> "DOORS SHUT"
            else -> "DOORS ---"
        }
        setPillStyle(mfd.pillCopilotDoors, if (doorsOpen) PillTone.RED else if (doors != null) PillTone.GREEN else PillTone.OFF)

        val doorsLocked = doors?.lockState == VehicleDoorState.DoorLockState.DOOR_LOCK_STATE_LOCKED
        mfd.pillCopilotLocks.text = when (doors?.lockState) {
            VehicleDoorState.DoorLockState.DOOR_LOCK_STATE_LOCKED -> "LOCKED"
            VehicleDoorState.DoorLockState.DOOR_LOCK_STATE_UNLOCKED -> "UNLOCKED"
            else -> "LOCKS ---"
        }
        setPillStyle(mfd.pillCopilotLocks, if (doorsLocked) PillTone.CYAN else if (doors != null) PillTone.AMBER else PillTone.OFF)

        val lights = vehicle?.lightsEnabled == true
        mfd.pillCopilotLights.text = if (lights) "LIGHTS ON" else "LIGHTS"
        setPillStyle(mfd.pillCopilotLights, if (lights) PillTone.AMBER else PillTone.OFF)
    }

    private fun renderTopLeftGunner(
        vehicle: VehicleState?,
        weapons: WeaponsFrame?,
        turret: TurretFrame?,
        actor: ActorFrame?,
        gunfireActive: Boolean
    ) {
        val mfd = binding.viewMfd.tlGunnerMfd
        val aState = actor?.takeIf { it.hasState() }?.state
        val opMode = if (aState != null && aState.hasOperatorMode()) aState.operatorMode else null
        val opText = if (opMode != null) TelemetryFormatters.formatOperatorMode(opMode) else "TURRET"
        mfd.tvGunnerOpBadge.text = if (opText == "---") "OP: TURRET" else "OP: $opText"
        setPillStyle(mfd.tvGunnerOpBadge, PillTone.AMBER)

        val seatLabel = aState?.seatName?.ifBlank { "MANNED TURRET" }?.uppercase(Locale.US) ?: "MANNED TURRET"
        mfd.tvGunnerSeatName.text = seatLabel

        val mm = vehicle?.takeIf { it.hasMasterMode() }?.masterMode?.mode
        val inNavMode = mm == VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION

        if (weapons != null) {
            val total = weapons.weaponsCount
            val ready = weapons.weaponsList.count { it.readyToFire }
            val powered = weapons.weaponsList.count { it.isPowered }

            mfd.tvGunnerReadyCount.text = "$ready / $total READY"
            mfd.tvGunnerReadyCount.setTextColor(
                when {
                    total == 0 -> colorTextMuted
                    ready == total -> colorGreen
                    ready > 0 || powered > 0 -> colorAmber
                    else -> colorRed
                }
            )
            mfd.tvGunnerPreset.text = "PRESET #${weapons.presetIndex + 1}: ${weapons.presetName.ifBlank { "TURRET" }}"

            when {
                gunfireActive -> {
                    mfd.tvGunnerFiringBadge.text = "FIRING"
                    setPillStyle(mfd.tvGunnerFiringBadge, PillTone.RED)
                }
                inNavMode -> {
                    mfd.tvGunnerFiringBadge.text = "NAV SAFE"
                    setPillStyle(mfd.tvGunnerFiringBadge, PillTone.AMBER)
                }
                ready > 0 -> {
                    mfd.tvGunnerFiringBadge.text = "ARMED"
                    setPillStyle(mfd.tvGunnerFiringBadge, PillTone.GREEN)
                }
                powered > 0 -> {
                    mfd.tvGunnerFiringBadge.text = "POWERED"
                    setPillStyle(mfd.tvGunnerFiringBadge, PillTone.AMBER)
                }
                else -> {
                    mfd.tvGunnerFiringBadge.text = "OFFLINE"
                    setPillStyle(mfd.tvGunnerFiringBadge, PillTone.OFF)
                }
            }

            if (total > 0) {
                mfd.tvGunnerWeaponsList.text = weapons.weaponsList.take(6).joinToString("\n") { w ->
                    val tag = when {
                        w.readyToFire -> "[RDY]"
                        w.isPowered -> "[PWR]"
                        else -> "[OFF]"
                    }
                    val grp = if (w.containedInPreset) "*" else " "
                    "$grp$tag ${w.name}"
                }
            } else {
                mfd.tvGunnerWeaponsList.text = "No turret weapons reported"
            }

            val ws = if (weapons.hasSettings()) weapons.settings else null
            setBoolPill(mfd.pillGunnerStagger, ws?.staggeredFire == true)
            setBoolPill(mfd.pillGunnerGimbal, ws?.gimbalsLocked == true)
            setBoolPill(mfd.pillGunnerLagPip, ws?.useLagPips == true)
            setBoolPill(mfd.pillGunnerSinglePip, ws?.useSinglePips == true)
            setBoolPill(mfd.pillGunnerFadePip, ws?.useFadingPips == true)
            setBoolPill(mfd.pillGunnerPrecLines, ws?.precisionLines == true)
            setBoolPill(mfd.pillGunnerMagUi, ws?.magnifiedUi == true)
        } else {
            mfd.tvGunnerReadyCount.text = "--- READY"
            mfd.tvGunnerReadyCount.setTextColor(colorTextMuted)
            mfd.tvGunnerPreset.text = "PRESET: ---"
            mfd.tvGunnerFiringBadge.text = if (inNavMode) "NAV SAFE" else "STANDBY"
            setPillStyle(mfd.tvGunnerFiringBadge, if (inNavMode) PillTone.AMBER else PillTone.OFF)
            mfd.tvGunnerWeaponsList.text = "Waiting for turret weapons telemetry"
            setBoolPill(mfd.pillGunnerStagger, false)
            setBoolPill(mfd.pillGunnerGimbal, false)
            setBoolPill(mfd.pillGunnerLagPip, false)
            setBoolPill(mfd.pillGunnerSinglePip, false)
            setBoolPill(mfd.pillGunnerFadePip, false)
            setBoolPill(mfd.pillGunnerPrecLines, false)
            setBoolPill(mfd.pillGunnerMagUi, false)
        }

        val fSet = vehicle?.takeIf { it.hasFlight() }?.flight?.takeIf { it.hasSettings() }?.settings
        val lampOn = turret?.lightAmplification == true || fSet?.flightLightAmplification == true
        setPillStyle(mfd.pillGunnerLamp, if (lampOn) PillTone.AMBER else PillTone.OFF)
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
        val showScan = mode == TopRightPanelMode.VEHICLE_SCANNING
        val showMine = mode == TopRightPanelMode.VEHICLE_MINING
        val showSalv = mode == TopRightPanelMode.VEHICLE_SALVAGE
        val showRefuel = mode == TopRightPanelMode.VEHICLE_REFUEL
        val showCopilot = mode == TopRightPanelMode.COPILOT_TACTICAL
        val showGunner = mode == TopRightPanelMode.GUNNER_DEFENSE
        val showCombat = !showOnFoot && !showNav && !showScan && !showMine && !showSalv && !showRefuel && !showCopilot && !showGunner

        mfd.trOnFootExpanded.visibility = if (showOnFoot) View.VISIBLE else View.GONE
        mfd.trCombatScm.visibility = if (showCombat) View.VISIBLE else View.GONE
        mfd.trNavQuantum.visibility = if (showNav) View.VISIBLE else View.GONE
        mfd.trScanningMode.visibility = if (showScan) View.VISIBLE else View.GONE
        mfd.trMiningMode.visibility = if (showMine) View.VISIBLE else View.GONE
        mfd.trSalvageMode.visibility = if (showSalv) View.VISIBLE else View.GONE
        mfd.trRefuelMode.visibility = if (showRefuel) View.VISIBLE else View.GONE
        mfd.trCopilotTactical.root.visibility = if (showCopilot) View.VISIBLE else View.GONE
        mfd.trGunnerDefense.root.visibility = if (showGunner) View.VISIBLE else View.GONE

        when {
            showOnFoot -> renderTopRightOnFoot(actor)
            showNav -> renderTopRightNavQuantum(vehicle, blinkOn)
            showScan -> renderTopRightScanning(vehicle, blinkOn)
            showMine -> renderTopRightMining(vehicle, actor)
            showSalv -> renderTopRightSalvage(vehicle, actor, blinkOn)
            showRefuel -> renderTopRightRefuel(vehicle)
            showCopilot -> renderTopRightCopilot(vehicle, weapons, turret, actor, blinkOn)
            showGunner -> renderTopRightGunner(vehicle, weapons, turret, blinkOn)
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
            mfd.tvExpBodyTemp.text = String.format(Locale.US, "TEMP: %.1f°C", temp)
            mfd.tvExpBodyTemp.setTextColor(if (temp < 35f || temp > 39f) colorAmber else colorGreen)

            mfd.tvExpIntox.text = when (vitals.intoxicationLevel) {
                0 -> "SOBER"
                1 -> "MILD INTOX"
                2 -> "INTOXICATED"
                else -> "OVERDOSE"
            }
            mfd.tvExpIntox.setTextColor(if (vitals.intoxicationLevel >= 2) colorRed else if (vitals.intoxicationLevel == 1) colorAmber else colorTextSecondary)
            mfd.tvExpGravity.text = String.format(Locale.US, "GRAV: %.2fG", vitals.gravity)
            mfd.tvExpPressure.text = String.format(Locale.US, "ATM: %.2f", vitals.pressure)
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
            hullRatio = vehicle?.health ?: 0f,
            vehicleName = vehicle?.name.orEmpty(),
            vehicleClassName = vehicle?.className.orEmpty(),
            vehicleType = vehicle?.type ?: sc.game.telemetry.v1.Types.VehicleType.VEHICLE_TYPE_UNSPECIFIED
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
                mfd.pillTrTurretNvg.text = "LAMP"
                setPillStyle(mfd.pillTrTurretNvg, if (turret.lightAmplification) PillTone.AMBER else PillTone.OFF)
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
        applyAnnunciator(mfd.annRadr, ann?.radr, blinkOn)
        applyAnnunciator(mfd.annProx, ann?.prox, blinkOn)
        applyAnnunciator(mfd.annHit, ann?.hit, blinkOn)
        applyAnnunciator(mfd.annMisl, ann?.misl, blinkOn)
        applyInAirAndDoorPills(mfd.annScmInAir, mfd.annScmDoorOpen, vehicle)
    }

    private fun applyInAirAndDoorPills(inAirView: TextView, doorOpenView: TextView, vehicle: VehicleState?) {
        val fState = vehicle?.takeIf { it.hasFlight() }?.flight?.takeIf { it.hasState() }?.state
        val inAir = fState != null && !fState.isLanded
        inAirView.text = "IN AIR"
        setPillStyle(inAirView, if (inAir) PillTone.AMBER else PillTone.OFF)

        val doorsOpen = vehicle?.takeIf { it.hasDoors() }?.doors?.openState == VehicleDoorState.DoorOpenState.DOOR_OPEN_STATE_OPENED
        doorOpenView.text = "DOOR OPEN"
        setPillStyle(doorOpenView, if (doorsOpen) PillTone.RED else PillTone.OFF)
    }

    private fun renderTopRightNavQuantum(vehicle: VehicleState?, blinkOn: Boolean) {
        val mfd = binding.viewMfd
        updateCompactShieldHull(mfd.shieldHullNav, vehicle)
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

        mfd.pillNavQtAnn.text = "QT"
        applyAnnunciator(mfd.pillNavQtAnn, ann?.qdrv, blinkOn)
        applyInAirAndDoorPills(mfd.pillNavInAir, mfd.pillNavDoorOpen, vehicle)
    }

    private fun updateCompactShieldHull(view: com.sctelemetry.mfd.ui.ShieldHullView, vehicle: VehicleState?) {
        val shields = vehicle?.takeIf { it.hasShields() }?.shields
        view.updateState(
            shieldsPresent = shields != null,
            overallLevel = shields?.level ?: 0f,
            faceValues = shields?.facesList ?: emptyList(),
            hullPresent = vehicle?.hasHealth() == true,
            hullRatio = vehicle?.health ?: 0f,
            vehicleName = vehicle?.name.orEmpty(),
            vehicleClassName = vehicle?.className.orEmpty(),
            vehicleType = vehicle?.type ?: sc.game.telemetry.v1.Types.VehicleType.VEHICLE_TYPE_UNSPECIFIED
        )
    }

    private fun renderTopRightScanning(vehicle: VehicleState?, blinkOn: Boolean) {
        val mfd = binding.viewMfd
        updateCompactShieldHull(mfd.shieldHullScan, vehicle)

        val pwr = vehicle?.takeIf { it.hasPower() }?.power
        val ann = vehicle?.takeIf { it.hasAnnunciators() }?.annunciators
        val flight = vehicle?.takeIf { it.hasFlight() }?.flight
        val inst = flight?.takeIf { it.hasInstruments() }?.instruments
        val fSet = flight?.takeIf { it.hasSettings() }?.settings

        val sensorsOn = pwr?.sensors == true
        val pinging = ann?.radr == VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MINOR_FLASHING ||
            ann?.radr == VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MAJOR_FLASHING
        mfd.tvScanRadarStatus.text = when {
            !sensorsOn -> "OFFLINE"
            pinging -> "PINGING"
            else -> "ACTIVE"
        }
        mfd.tvScanRadarStatus.setTextColor(
            when {
                !sensorsOn -> colorRed
                pinging -> colorAmber
                else -> colorCyan
            }
        )

        if (inst != null) {
            mfd.tvScanHeading.text = String.format(Locale.US, "HDG %03d°", inst.heading.roundToInt() % 360)
            mfd.tvScanRadarAlt.text = TelemetryFormatters.formatDistance(inst.radarAltitude.toDouble())
            mfd.tvScanAslAlt.text = if (inst.hasAltitude()) "ASL ${TelemetryFormatters.formatDistance(inst.altitude.toDouble())}" else "ASL SPACE"
            mfd.tvScanAtmo.text = if (inst.atmosphericDensity > 0.001f) {
                String.format(Locale.US, "%.2f kg/m³", inst.atmosphericDensity)
            } else "VACUUM"
            mfd.tvScanSpeed.text = String.format(Locale.US, "SPD %.0f m/s", inst.speed)
        } else {
            mfd.tvScanHeading.text = "HDG ---°"
            mfd.tvScanRadarAlt.text = "---"
            mfd.tvScanAslAlt.text = "ASL ---"
            mfd.tvScanAtmo.text = "---"
            mfd.tvScanSpeed.text = "SPD ---"
        }

        setBoolPill(mfd.pillScanSensPwr, sensorsOn)
        applyAnnunciator(mfd.pillScanRadrAnn, ann?.radr, blinkOn)
        applyAnnunciator(mfd.pillScanProxAnn, ann?.prox, blinkOn)
        applyAnnunciator(mfd.pillScanHitAnn, ann?.hit, blinkOn)
        applyAnnunciator(mfd.pillScanMislAnn, ann?.misl, blinkOn)

        val advLabels = fSet?.advancedHudLabels == true
        setPillStyle(mfd.pillScanAdvHud, if (advLabels) PillTone.CYAN else PillTone.OFF)
        applyAvailabilityPill(mfd.pillScanCoupled, "COUPLED", "DECPLD", fSet?.takeIf { it.hasIfcsCoupled() }?.ifcsCoupled)
        applyInAirAndDoorPills(mfd.pillScanInAir, mfd.pillScanDoorOpen, vehicle)
    }

    private fun renderTopRightMining(vehicle: VehicleState?, actor: ActorFrame?) {
        val mfd = binding.viewMfd
        updateCompactShieldHull(mfd.shieldHullMine, vehicle)

        val flight = vehicle?.takeIf { it.hasFlight() }?.flight
        val inst = flight?.takeIf { it.hasInstruments() }?.instruments
        val fState = flight?.takeIf { it.hasState() }?.state
        val fSet = flight?.takeIf { it.hasSettings() }?.settings
        val pwr = vehicle?.takeIf { it.hasPower() }?.power
        val vitals = actor?.takeIf { it.hasVitals() }?.vitals

        if (inst != null) {
            mfd.tvMineSpeed.text = String.format(Locale.US, "%.1f m/s", inst.speed)
            mfd.tvMineVsi.text = String.format(Locale.US, "VSI %+.1f m/s", inst.verticalSpeedIndicator)
            mfd.tvMineRadarAlt.text = TelemetryFormatters.formatDistance(inst.radarAltitude.toDouble())
            mfd.tvMineBoost.text = if (inst.hasBoost()) {
                "BOOST ${TelemetryFormatters.formatPercent(inst.boost.reserves)}"
            } else "BOOST ---"
        } else {
            mfd.tvMineSpeed.text = "--- m/s"
            mfd.tvMineVsi.text = "VSI ---"
            mfd.tvMineRadarAlt.text = "---"
            mfd.tvMineBoost.text = "BOOST ---"
        }

        mfd.tvMineSurface.text = if (fState?.isLanded == true) "LANDED" else "HOVERING"
        mfd.tvMineGravity.text = if (vitals != null) String.format(Locale.US, "%.2f G", vitals.gravity) else "--- G"

        val vtol = fState?.takeIf { it.hasVtol() }?.vtol
        mfd.pillMineVtol.text = "VTOL ${TelemetryFormatters.formatDeployment(vtol)}"
        setPillStyle(
            mfd.pillMineVtol,
            if (vtol == VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED) PillTone.CYAN else PillTone.OFF
        )
        applyAvailabilityPill(mfd.pillMineGravCmp, "GRAV CMP", "GRAV CMP", fSet?.takeIf { it.hasIfcsGravityCompensation() }?.ifcsGravityCompensation)
        applyAvailabilityPill(mfd.pillMineCoupled, "COUPLED", "DECPLD", fSet?.takeIf { it.hasIfcsCoupled() }?.ifcsCoupled)
        applyAvailabilityPill(mfd.pillMineProx, "PROX AST", "PROX AST", fSet?.takeIf { it.hasIfcsProximityAssist() }?.ifcsProximityAssist)
        applyAvailabilityPill(mfd.pillMineStab, "STAB", "STAB", fSet?.takeIf { it.hasIfcsStability() }?.ifcsStability)

        setBoolPill(mfd.pillMinePwrPlant, pwr?.powerplants == true)
        setBoolPill(mfd.pillMinePwrEng, pwr?.engines == true)
        setBoolPill(mfd.pillMinePwrLaser, pwr?.weapons == true)
        setBoolPill(mfd.pillMinePwrCool, pwr?.coolers == true)
        setBoolPill(mfd.pillMinePwrShld, pwr?.shieldGenerators == true)
        setBoolPill(mfd.pillMinePwrSens, pwr?.sensors == true)
        applyInAirAndDoorPills(mfd.pillMineInAir, mfd.pillMineDoorOpen, vehicle)
    }

    private fun renderTopRightSalvage(vehicle: VehicleState?, actor: ActorFrame?, blinkOn: Boolean) {
        val mfd = binding.viewMfd
        updateCompactShieldHull(mfd.shieldHullSalv, vehicle)

        val flight = vehicle?.takeIf { it.hasFlight() }?.flight
        val inst = flight?.takeIf { it.hasInstruments() }?.instruments
        val fState = flight?.takeIf { it.hasState() }?.state
        val fSet = flight?.takeIf { it.hasSettings() }?.settings
        val pwr = vehicle?.takeIf { it.hasPower() }?.power
        val ann = vehicle?.takeIf { it.hasAnnunciators() }?.annunciators
        val vitals = actor?.takeIf { it.hasVitals() }?.vitals

        if (inst != null) {
            mfd.tvSalvSpeed.text = String.format(Locale.US, "%.1f m/s", inst.speed)
            mfd.tvSalvRadarAlt.text = "RDR ${TelemetryFormatters.formatDistance(inst.radarAltitude.toDouble())}"
        } else {
            mfd.tvSalvSpeed.text = "--- m/s"
            mfd.tvSalvRadarAlt.text = "RDR ---"
        }

        val doorsOpen = vehicle?.takeIf { it.hasDoors() }?.doors?.openState == VehicleDoorState.DoorOpenState.DOOR_OPEN_STATE_OPENED
        mfd.tvSalvDoors.text = if (vehicle?.hasDoors() == true) (if (doorsOpen) "BAY OPEN" else "BAY SHUT") else "---"
        mfd.tvSalvDoors.setTextColor(if (doorsOpen) colorAmber else colorGreen)
        mfd.tvSalvGravity.text = if (vitals != null) String.format(Locale.US, "GRAV %.2f G", vitals.gravity) else "GRAV ---"

        val lights = vehicle?.lightsEnabled == true
        val nvg = fSet?.flightLightAmplification == true
        mfd.tvSalvOptics.text = when {
            lights && nvg -> "LTS + LAMP"
            lights -> "LIGHTS ON"
            nvg -> "LAMP"
            else -> "LIGHTS OFF"
        }
        mfd.tvSalvOptics.setTextColor(if (lights || nvg) colorAmber else colorTextMuted)

        val coupledActive = fSet?.takeIf { it.hasIfcsCoupled() }?.ifcsCoupled?.active
        mfd.tvSalvFlightMode.text = when (coupledActive) {
            true -> "COUPLED"
            false -> "DECOUPLED"
            else -> "IFCS ---"
        }

        applyAvailabilityPill(mfd.pillSalvCoupled, "COUPLED", "DECPLD", fSet?.takeIf { it.hasIfcsCoupled() }?.ifcsCoupled)
        val vtol = fState?.takeIf { it.hasVtol() }?.vtol
        mfd.pillSalvVtol.text = "VTOL ${TelemetryFormatters.formatDeployment(vtol)}"
        setPillStyle(
            mfd.pillSalvVtol,
            if (vtol == VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED) PillTone.CYAN else PillTone.OFF
        )
        applyAnnunciator(mfd.pillSalvProx, ann?.prox, blinkOn)
        setBoolPill(mfd.pillSalvLife, pwr?.lifeSupport == true)
        setBoolPill(mfd.pillSalvGravGen, pwr?.gravityGenerators == true)

        setBoolPill(mfd.pillSalvPwrPlant, pwr?.powerplants == true)
        setBoolPill(mfd.pillSalvPwrEng, pwr?.engines == true)
        setBoolPill(mfd.pillSalvPwrBeam, pwr?.weapons == true)
        setBoolPill(mfd.pillSalvPwrCool, pwr?.coolers == true)
        setBoolPill(mfd.pillSalvPwrShld, pwr?.shieldGenerators == true)
        setBoolPill(mfd.pillSalvPwrSens, pwr?.sensors == true)
        applyInAirAndDoorPills(mfd.pillSalvInAir, mfd.pillSalvDoorOpen, vehicle)
    }

    private fun renderTopRightRefuel(vehicle: VehicleState?) {
        val mfd = binding.viewMfd
        updateCompactShieldHull(mfd.shieldHullRefuel, vehicle)

        val flight = vehicle?.takeIf { it.hasFlight() }?.flight
        val inst = flight?.takeIf { it.hasInstruments() }?.instruments
        val fSet = flight?.takeIf { it.hasSettings() }?.settings

        if (inst != null) {
            mfd.barRefuelH2.setGauge("HYDROGEN FUEL", TelemetryFormatters.formatPercent(inst.hydrogenFuel), inst.hydrogenFuel, colorCyan)
            if (inst.hasQuantumFuel()) {
                mfd.barRefuelQt.setGauge("QUANTUM FUEL", TelemetryFormatters.formatPercent(inst.quantumFuel), inst.quantumFuel, colorPurple)
            } else {
                mfd.barRefuelQt.setGauge("QUANTUM FUEL", "N/A", 0f, colorTextMuted)
            }
            mfd.tvRefuelStatus.text = String.format(
                Locale.US,
                "SPD %.1f m/s  •  RDR ALT %s",
                inst.speed,
                TelemetryFormatters.formatDistance(inst.radarAltitude.toDouble())
            )
        } else {
            mfd.barRefuelH2.setGauge("HYDROGEN FUEL", "---", 0f, colorTextMuted)
            mfd.barRefuelQt.setGauge("QUANTUM FUEL", "---", 0f, colorTextMuted)
            mfd.tvRefuelStatus.text = "SPD --- m/s  •  RDR ALT ---"
        }

        applyAvailabilityPill(mfd.pillRefuelCoupled, "COUPLED", "DECPLD", fSet?.takeIf { it.hasIfcsCoupled() }?.ifcsCoupled)
        applyAvailabilityPill(mfd.pillRefuelProx, "PROX AST", "PROX AST", fSet?.takeIf { it.hasIfcsProximityAssist() }?.ifcsProximityAssist)
        applyInAirAndDoorPills(mfd.pillRefuelInAir, mfd.pillRefuelDoorOpen, vehicle)
    }

    private fun renderTopRightCopilot(
        vehicle: VehicleState?,
        weapons: WeaponsFrame?,
        turret: TurretFrame?,
        actor: ActorFrame?,
        blinkOn: Boolean
    ) {
        val mfd = binding.viewMfd.trCopilotTactical
        updateCompactShieldHull(mfd.shieldHullCopilot, vehicle)

        val shields = vehicle?.takeIf { it.hasShields() }?.shields
        val shTxt = if (shields != null) TelemetryFormatters.formatPercent(shields.level) else "N/A"
        val hlTxt = if (vehicle?.hasHealth() == true) TelemetryFormatters.formatPercent(vehicle.health) else "N/A"
        mfd.tvCopilotShieldSummary.text = "SHD $shTxt   HULL $hlTxt"

        val flight = vehicle?.takeIf { it.hasFlight() }?.flight
        val inst = flight?.takeIf { it.hasInstruments() }?.instruments
        val fState = flight?.takeIf { it.hasState() }?.state
        val fSet = flight?.takeIf { it.hasSettings() }?.settings
        val aState = actor?.takeIf { it.hasState() }?.state

        applyAvailabilityPill(mfd.pillCopilotCoupled, "CPLD", "DCPL", fSet?.takeIf { it.hasIfcsCoupled() }?.ifcsCoupled)
        val vtol = fState?.takeIf { it.hasVtol() }?.vtol
        mfd.pillCopilotVtol.text = "VTOL ${TelemetryFormatters.formatDeployment(vtol)}"
        setPillStyle(
            mfd.pillCopilotVtol,
            if (vtol == VehicleComponentDeploymentState.VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED) PillTone.CYAN else PillTone.OFF
        )
        if (inst != null && inst.hasBoost()) {
            val b = inst.boost
            mfd.pillCopilotBoost.text = "BST ${TelemetryFormatters.formatPercent(b.reserves)}"
            setPillStyle(
                mfd.pillCopilotBoost,
                when {
                    b.critical -> PillTone.RED
                    b.engaged -> PillTone.AMBER
                    else -> PillTone.GREEN
                }
            )
        } else {
            mfd.pillCopilotBoost.text = "BST ---"
            setPillStyle(mfd.pillCopilotBoost, PillTone.OFF)
        }
        val lampOn = turret?.lightAmplification == true || fSet?.flightLightAmplification == true
        setPillStyle(mfd.pillCopilotLamp, if (lampOn) PillTone.AMBER else PillTone.OFF)

        if (weapons != null) {
            var decoys = 0
            var noise = 0
            for (cm in weapons.countermeasuresList) {
                when (cm.type) {
                    Countermeasures.CountermeasureType.COUNTERMEASURE_TYPE_DECOY -> decoys += cm.amount
                    Countermeasures.CountermeasureType.COUNTERMEASURE_TYPE_NOISE -> noise += cm.amount
                    else -> Unit
                }
            }
            mfd.tvCopilotCountermeasures.text = "DECOY:$decoys  NOISE:$noise"
        } else {
            mfd.tvCopilotCountermeasures.text = "D:-- N:--"
        }

        if (weapons != null && weapons.weaponsCount > 0) {
            mfd.tvCopilotPresetOrSeat.text = "PRESET #${weapons.presetIndex + 1}: ${weapons.presetName.ifBlank { "STATION" }}"
            mfd.tvCopilotWeaponsOrSystems.text = weapons.weaponsList.take(6).joinToString("\n") { w ->
                val tag = when {
                    w.readyToFire -> "[RDY]"
                    w.isPowered -> "[PWR]"
                    else -> "[OFF]"
                }
                val grp = if (w.containedInPreset) "*" else " "
                "$grp$tag ${w.name}"
            }
        } else {
            val seatLabel = aState?.seatName?.ifBlank { "COPILOT" }?.uppercase(Locale.US) ?: "COPILOT"
            mfd.tvCopilotPresetOrSeat.text = "SEAT: $seatLabel"
            val coreStr = if (fSet?.takeIf { it.hasIfcsCore() }?.ifcsCore?.active == true) "ON" else "OFF"
            val gSafeStr = if (fSet?.takeIf { it.hasIfcsGSafe() }?.ifcsGSafe?.active == true) "ON" else "OFF"
            val espStr = if (fSet?.takeIf { it.hasIfcsEsp() }?.ifcsEsp?.active == true) "ON" else "OFF"
            val proxStr = if (fSet?.takeIf { it.hasIfcsProximityAssist() }?.ifcsProximityAssist?.active == true) "ON" else "OFF"
            val gravStr = if (fSet?.takeIf { it.hasIfcsGravityCompensation() }?.ifcsGravityCompensation?.active == true) "ON" else "OFF"
            val stabStr = if (fSet?.takeIf { it.hasIfcsStability() }?.ifcsStability?.active == true) "ON" else "OFF"
            val atmoStr = if (inst != null) {
                if (inst.atmosphericDensity > 0.001f) String.format(Locale.US, "%.2f kg/m³", inst.atmosphericDensity) else "VACUUM"
            } else "---"
            val peakGStr = if (inst != null && inst.hasGMeter()) String.format(Locale.US, "%.1fG", inst.gMeter.max) else "---"
            mfd.tvCopilotWeaponsOrSystems.text = listOf(
                "IFCS: CORE $coreStr • G-SAFE $gSafeStr • ESP $espStr",
                "ASSIST: PROX $proxStr • GRAV $gravStr • STAB $stabStr",
                "ATMO: $atmoStr • PEAK G: $peakGStr",
                "STATION WEAPONS: NONE ASSIGNED"
            ).joinToString("\n")
        }

        val ann = vehicle?.takeIf { it.hasAnnunciators() }?.annunciators
        applyAnnunciator(mfd.annCopilotPwr, ann?.pwr, blinkOn)
        applyAnnunciator(mfd.annCopilotWpn, ann?.wpn, blinkOn)
        applyAnnunciator(mfd.annCopilotThr, ann?.thr, blinkOn)
        applyAnnunciator(mfd.annCopilotShld, ann?.shld, blinkOn)
        applyAnnunciator(mfd.annCopilotCool, ann?.cool, blinkOn)
        applyAnnunciator(mfd.annCopilotQdrv, ann?.qdrv, blinkOn)
        applyAnnunciator(mfd.annCopilotRadr, ann?.radr, blinkOn)
        applyAnnunciator(mfd.annCopilotProx, ann?.prox, blinkOn)
        applyAnnunciator(mfd.annCopilotHit, ann?.hit, blinkOn)
        applyAnnunciator(mfd.annCopilotMisl, ann?.misl, blinkOn)
        applyInAirAndDoorPills(mfd.annCopilotInAir, mfd.annCopilotDoorOpen, vehicle)
    }

    private fun renderTopRightGunner(
        vehicle: VehicleState?,
        weapons: WeaponsFrame?,
        turret: TurretFrame?,
        blinkOn: Boolean
    ) {
        val mfd = binding.viewMfd.trGunnerDefense
        updateCompactShieldHull(mfd.shieldHullGunner, vehicle)

        if (weapons != null) {
            var decoys = 0
            var noise = 0
            for (cm in weapons.countermeasuresList) {
                when (cm.type) {
                    Countermeasures.CountermeasureType.COUNTERMEASURE_TYPE_DECOY -> decoys += cm.amount
                    Countermeasures.CountermeasureType.COUNTERMEASURE_TYPE_NOISE -> noise += cm.amount
                    else -> Unit
                }
            }
            mfd.tvGunnerCountermeasures.text = "DECOY:$decoys  NOISE:$noise"
        } else {
            mfd.tvGunnerCountermeasures.text = "D:-- N:--"
        }

        val mm = vehicle?.takeIf { it.hasMasterMode() }?.masterMode
        if (mm != null) {
            mfd.tvGunnerMasterMode.text = TelemetryFormatters.formatMasterMode(mm.mode, mm.spooled)
            setPillStyle(
                mfd.tvGunnerMasterMode,
                when {
                    !mm.spooled || mm.mode == VehicleMasterMode.VEHICLE_MASTER_MODE_NAVIGATION -> PillTone.AMBER
                    else -> PillTone.CYAN
                }
            )
        } else {
            mfd.tvGunnerMasterMode.text = "MODE ---"
            setPillStyle(mfd.tvGunnerMasterMode, PillTone.OFF)
        }

        val shields = vehicle?.takeIf { it.hasShields() }?.shields
        if (shields != null) {
            mfd.tvGunnerShieldPct.text = "SHD ${TelemetryFormatters.formatPercent(shields.level)}"
            mfd.tvGunnerShieldPct.setTextColor(
                when {
                    shields.level < 0.25f -> colorRed
                    shields.level < 0.60f -> colorAmber
                    else -> colorCyan
                }
            )
        } else {
            mfd.tvGunnerShieldPct.text = "SHD N/A"
            mfd.tvGunnerShieldPct.setTextColor(colorTextMuted)
        }

        if (vehicle?.hasHealth() == true) {
            mfd.tvGunnerHullPct.text = "HULL ${TelemetryFormatters.formatPercent(vehicle.health)}"
            mfd.tvGunnerHullPct.setTextColor(
                when {
                    vehicle.health < 0.35f -> colorRed
                    vehicle.health < 0.70f -> colorAmber
                    else -> colorGreen
                }
            )
        } else {
            mfd.tvGunnerHullPct.text = "HULL N/A"
            mfd.tvGunnerHullPct.setTextColor(colorTextMuted)
        }

        val ann = vehicle?.takeIf { it.hasAnnunciators() }?.annunciators
        val mislAlert = ann?.misl == VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MAJOR_FLASHING ||
            ann?.misl == VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MAJOR_ON ||
            ann?.misl == VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MINOR_FLASHING
        val hitAlert = ann?.hit == VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MAJOR_FLASHING ||
            ann?.hit == VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MAJOR_ON ||
            ann?.hit == VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MINOR_FLASHING
        val proxAlert = ann?.prox == VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MINOR_FLASHING ||
            ann?.prox == VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MINOR_ON ||
            ann?.prox == VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MAJOR_FLASHING ||
            ann?.prox == VehicleAnnunciator.AnnunciatorState.ANNUNCIATOR_STATE_MAJOR_ON

        when {
            mislAlert -> {
                mfd.tvGunnerThreatStatus.text = "MISSILE LOCK!"
                mfd.tvGunnerThreatStatus.setTextColor(if (blinkOn) colorRed else colorAmber)
            }
            hitAlert -> {
                mfd.tvGunnerThreatStatus.text = "TAKING FIRE!"
                mfd.tvGunnerThreatStatus.setTextColor(if (blinkOn) colorRed else colorAmber)
            }
            proxAlert -> {
                mfd.tvGunnerThreatStatus.text = "PROXIMITY"
                mfd.tvGunnerThreatStatus.setTextColor(colorAmber)
            }
            else -> {
                mfd.tvGunnerThreatStatus.text = "ALL CLEAR"
                mfd.tvGunnerThreatStatus.setTextColor(colorGreen)
            }
        }

        val flight = vehicle?.takeIf { it.hasFlight() }?.flight
        val inst = flight?.takeIf { it.hasInstruments() }?.instruments
        val fSet = flight?.takeIf { it.hasSettings() }?.settings
        val lampOn = turret?.lightAmplification == true || fSet?.flightLightAmplification == true
        mfd.tvGunnerLampStatus.text = if (lampOn) "LAMP ON" else "LAMP OFF"
        mfd.tvGunnerLampStatus.setTextColor(if (lampOn) colorAmber else colorTextMuted)

        if (inst != null) {
            mfd.tvGunnerHostSpeed.text = String.format(Locale.US, "%.0f m/s", inst.speed)
            mfd.tvGunnerHostHeading.text = String.format(Locale.US, "HDG %03d°", inst.heading.roundToInt() % 360)
            val gText = if (inst.hasGMeter()) String.format(Locale.US, "%.1f G", inst.gMeter.current) else "--- G"
            val boostOrRdr = if (inst.hasBoost() && inst.boost.engaged) {
                "BOOST ON"
            } else {
                "RDR ${TelemetryFormatters.formatDistance(inst.radarAltitude.toDouble())}"
            }
            mfd.tvGunnerHostGForce.text = "$gText  •  $boostOrRdr"
        } else {
            mfd.tvGunnerHostSpeed.text = "--- m/s"
            mfd.tvGunnerHostHeading.text = "HDG ---°"
            mfd.tvGunnerHostGForce.text = "--- G  •  RDR ---"
        }

        applyAnnunciator(mfd.annGunnerWpn, ann?.wpn, blinkOn)
        applyAnnunciator(mfd.annGunnerShld, ann?.shld, blinkOn)
        applyAnnunciator(mfd.annGunnerPwr, ann?.pwr, blinkOn)
        applyAnnunciator(mfd.annGunnerCool, ann?.cool, blinkOn)
        applyAnnunciator(mfd.annGunnerRadr, ann?.radr, blinkOn)
        applyAnnunciator(mfd.annGunnerHit, ann?.hit, blinkOn)
        applyAnnunciator(mfd.annGunnerMisl, ann?.misl, blinkOn)
        applyAnnunciator(mfd.annGunnerProx, ann?.prox, blinkOn)
        applyAnnunciator(mfd.annGunnerThr, ann?.thr, blinkOn)
        applyInAirAndDoorPills(mfd.annGunnerInAir, mfd.annGunnerDoorOpen, vehicle)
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
            mfd.tvMissionGiver.text = contract.giverName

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
            mfd.tvBottomJurisdiction.text = "UNMONITORED"
        }

        if (snapshot.recentEvents != lastRenderedEvents) {
            lastRenderedEvents = snapshot.recentEvents
            if (snapshot.recentEvents.isNotEmpty()) {
                val recent = snapshot.recentEvents.takeLast(6).asReversed()
                val sb = SpannableStringBuilder()
                recent.forEachIndexed { idx, ev ->
                    if (idx > 0) sb.append('\n')
                    val start = sb.length
                    sb.append(TelemetryFormatters.formatEvent(ev.type, ev.detail))
                    if (idx == 0) {
                        sb.setSpan(StyleSpan(Typeface.BOLD), start, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                        sb.setSpan(ForegroundColorSpan(colorTextPrimary), start, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    }
                }
                mfd.tvBottomEvents.text = sb
            } else {
                mfd.tvBottomEvents.text = ""
            }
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

    private fun refreshCustomControlsLayout(force: Boolean): Boolean {
        val now = SystemClock.uptimeMillis()
        if (!force && (now - lastLayoutPollMs) < 1500L) return false
        lastLayoutPollMs = now
        val stamp = ControlsLayoutStore.getCurrentStamp(this)
        if (!force && stamp == lastLayoutStamp) return false
        lastLayoutStamp = stamp
        customControlsLayout = ControlsLayoutStore.load(this)
        return true
    }

    private fun updateControlsView(forceRebuild: Boolean) {
        val layoutChanged = refreshCustomControlsLayout(force = forceRebuild)
        val rebuild = forceRebuild || layoutChanged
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

        val layoutTag = "${lastLayoutStamp}|${customControlsLayout?.updatedAt.orEmpty()}"
        val actionsTag = "${lastActionsState.loading}|${lastActionsState.error.orEmpty()}|${lastActionsState.actions.size}"
        val pinnedKey = "${situational.controlsSituation}|${situational.seatRole}|$layoutTag|$actionsTag"
        if (rebuild || pinnedKey != lastBuiltPinnedKey) {
            lastBuiltPinnedKey = pinnedKey
            val pinned = ControlsCatalog.resolvePinnedActions(
                actions = lastActionsState.actions,
                situation = situational.controlsSituation,
                customLayout = customControlsLayout,
                seatRole = situational.seatRole
            )
            DeckBuilder.populatePinnedBar(this, ctrl.pinnedActionsContainer, pinned) { name, holdMs ->
                TelemetryRepository.triggerAction(name, holdMs)
            }
        }

        val gridKey = "${controlsSubPage}|${situational.controlsSituation}|${situational.seatRole}|$layoutTag|$actionsTag"
        if (rebuild || gridKey != lastBuiltControlsKey) {
            lastBuiltControlsKey = gridKey
            val sections = ControlsCatalog.buildSections(
                subPage = controlsSubPage,
                actions = lastActionsState.actions,
                situation = situational.controlsSituation,
                customLayout = customControlsLayout,
                seatRole = situational.seatRole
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
        view.findViewById<TextView>(R.id.tvDialogVersion).text = BuildConfig.APP_VERSION_DISPLAY
        val etHost = view.findViewById<EditText>(R.id.etHost)
        val etPort = view.findViewById<EditText>(R.id.etPort)
        val etPass = view.findViewById<EditText>(R.id.etPassphrase)
        val etFps = view.findViewById<EditText>(R.id.etFpsCap)
        val etCycleSec = view.findViewById<EditText>(R.id.etDemoCycleSec)
        val tvErr = view.findViewById<TextView>(R.id.tvDialogError)

        etHost.setText(config.host)
        etPort.setText(config.port.toString())
        etPass.setText(config.passphrase)
        etFps.setText(config.uiFpsCap.toString())
        etCycleSec.setText(config.demoCycleSeconds.toString())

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

        val inDemoMode = TelemetryRepository.status.value is ConnectionStatus.DemoMode
        val dialog = AlertDialog.Builder(this)
            .setView(view)
            .setPositiveButton("CONNECT", null)
            .setNeutralButton(if (inDemoMode) "SAVE SETTINGS" else "DISCONNECT", null)
            .setNegativeButton("CANCEL", null)
            .create()

        dialog.setOnShowListener {
            fun readValidatedConfig(markConnected: Boolean): ConnectionConfig? {
                val host = etHost.text.toString().trim()
                val port = etPort.text.toString().trim().toIntOrNull()
                val fps = etFps.text.toString().trim().toIntOrNull() ?: ConnectionConfig.DEFAULT_UI_FPS
                val cycleSec = etCycleSec.text.toString().trim().toIntOrNull()
                val passRes = ConnectionConfig.validatePassphrase(etPass.text.toString())

                return when {
                    host.isEmpty() -> {
                        tvErr.text = "Enter your gaming PC's LAN IP or 127.0.0.1 (for USB adb reverse)."
                        tvErr.visibility = View.VISIBLE
                        null
                    }
                    port == null || port !in 1024..65535 -> {
                        tvErr.text = "Port must be between 1024 and 65535 (default 2942)."
                        tvErr.visibility = View.VISIBLE
                        null
                    }
                    cycleSec == null || cycleSec !in ConnectionConfig.MIN_DEMO_CYCLE_SECONDS..ConnectionConfig.MAX_DEMO_CYCLE_SECONDS -> {
                        tvErr.text = "Cycle Modes interval must be between ${ConnectionConfig.MIN_DEMO_CYCLE_SECONDS} and ${ConnectionConfig.MAX_DEMO_CYCLE_SECONDS} seconds."
                        tvErr.visibility = View.VISIBLE
                        null
                    }
                    passRes.isFailure -> {
                        tvErr.text = passRes.exceptionOrNull()?.message ?: "Invalid passphrase."
                        tvErr.visibility = View.VISIBLE
                        null
                    }
                    else -> ConnectionConfig(
                        host = host,
                        port = port,
                        passphrase = passRes.getOrDefault(""),
                        uiFpsCap = fps.coerceIn(5, 30),
                        functionMode = functionMode,
                        demoCycleSeconds = cycleSec,
                        hasSavedConnection = markConnected || config.hasSavedConnection
                    )
                }
            }

            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val updated = readValidatedConfig(markConnected = true) ?: return@setOnClickListener
                config = updated
                ConnectionConfig.save(this, updated)
                setCycleModesStopped()
                TelemetryRepository.connect(updated)
                dialog.dismiss()
            }

            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
                if (inDemoMode) {
                    val updated = readValidatedConfig(markConnected = false) ?: return@setOnClickListener
                    config = updated
                    ConnectionConfig.save(this, updated)
                    if (cycleModesEnabled) scheduleNextCycleTick()
                    dialog.dismiss()
                } else {
                    setCycleModesStopped()
                    TelemetryRepository.disconnect()
                    dialog.dismiss()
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
        @Volatile private var autoConnectAttempted = false

        private const val KEY_FUNCTION_MODE = "function_mode"
        private const val KEY_CONTROLS_SUBPAGE = "controls_subpage"
        private const val KEY_ON_FOOT_COMBAT = "on_foot_combat"
        private const val KEY_CYCLE_MODES = "cycle_modes"
        private const val KEY_CYCLE_INDEX = "cycle_index"
        private const val BRIDGE_WEB_PORT = 8080
        private const val BRIDGE_HELLO_DEBOUNCE_MS = 10_000L

        private val DEMO_CYCLE_SEQUENCE = listOf(
            "demo_mode_scm",
            "demo_mode_nav",
            "demo_mode_missile",
            "demo_mode_scan",
            "demo_mode_mining",
            "demo_mode_salvage",
            "demo_mode_copilot",
            "demo_mode_gunner",
            "demo_mode_ground",
            "demo_mode_gravlev",
            "demo_mode_on_foot",
            "demo_mode_eva",
            "demo_gunfire_pulse"
        )
    }
}
