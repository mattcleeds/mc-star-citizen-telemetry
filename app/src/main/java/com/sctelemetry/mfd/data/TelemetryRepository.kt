package com.sctelemetry.mfd.data

import io.grpc.Status
import io.grpc.StatusRuntimeException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import sc.game.telemetry.v1.Api.TelemetryStreamResponse
import sc.game.telemetry.v1.Api.TriggerGameActionStatus
import sc.game.telemetry.v1.Types.ContractDetails
import java.util.concurrent.atomic.AtomicReference

/**
 * App-scoped singleton repository that keeps the gRPC connection alive across
 * Activity screen rotations and coalesces incoming 20Hz telemetry frames so older
 * tablets never build up a backlog on the main UI thread.
 */
object TelemetryRepository {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val _status = MutableStateFlow<ConnectionStatus>(ConnectionStatus.Disconnected)
    val status: StateFlow<ConnectionStatus> = _status.asStateFlow()

    private val _actions = MutableStateFlow(ActionsState())
    val actions: StateFlow<ActionsState> = _actions.asStateFlow()

    private val _lastActionResult = MutableStateFlow<ActionTriggerResult?>(null)
    val lastActionResult: StateFlow<ActionTriggerResult?> = _lastActionResult.asStateFlow()

    // Lock-free coalesced latest snapshot — UI polls/reads at its capped refresh rate (e.g. 15Hz)
    private val latestSnapshotRef = AtomicReference(TelemetrySnapshot.EMPTY)

    @Volatile private var streamJob: Job? = null
    @Volatile private var activeClient: TelemetryGrpcClient? = null
    @Volatile private var demoSimulator: DemoTelemetrySimulator? = null
    @Volatile private var cachedContract: ContractDetails? = null
    @Volatile private var cachedContractRevision: Int = -1
    private val eventLog = ArrayDeque<EventLogEntry>(16)
    @Volatile private var cachedEventsList: List<EventLogEntry> = emptyList()
    @Volatile private var frameCounter = 0L

    fun getLatestSnapshot(): TelemetrySnapshot = latestSnapshotRef.get()

    fun connect(config: ConnectionConfig) {
        disconnect()
        val endpoint = "${config.host.trim()}:${config.port}"
        val cleanPassphrase = config.passphrase.trim()

        streamJob = scope.launch {
            var backoffMs = 1000L
            while (isActive) {
                _status.value = ConnectionStatus.Connecting(endpoint)
                val client = TelemetryGrpcClient(config.host.trim(), config.port, cleanPassphrase)
                activeClient = client
                try {
                    client.streamFrames(
                        isActive = { isActive },
                        onConnected = {
                            backoffMs = 1000L
                            _status.value = ConnectionStatus.Connected(endpoint)
                            launch { refreshActionsInternal(client) }
                        },
                        onFrame = { frame ->
                            ingestFrame(frame)
                        }
                    )
                    if (!isActive) break
                    // Stream ended cleanly — retry after short pause
                    _status.value = ConnectionStatus.Reconnecting(endpoint, "Stream ended", 2)
                    delay(2000L)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: StatusRuntimeException) {
                    when (e.status.code) {
                        Status.Code.UNAUTHENTICATED -> {
                            _status.value = ConnectionStatus.AuthFailed(
                                TelemetryGrpcClient.describeGrpcError(e.status)
                            )
                            break
                        }
                        Status.Code.RESOURCE_EXHAUSTED -> {
                            val waitSec = 3
                            _status.value = ConnectionStatus.Reconnecting(
                                endpoint,
                                TelemetryGrpcClient.describeGrpcError(e.status),
                                waitSec
                            )
                            delay(waitSec * 1000L)
                        }
                        else -> {
                            val waitSec = (backoffMs / 1000L).toInt().coerceAtLeast(1)
                            _status.value = ConnectionStatus.Reconnecting(
                                endpoint,
                                TelemetryGrpcClient.describeGrpcError(e.status),
                                waitSec
                            )
                            delay(backoffMs)
                            backoffMs = (backoffMs * 2).coerceAtMost(10_000L)
                        }
                    }
                } catch (t: Throwable) {
                    val waitSec = (backoffMs / 1000L).toInt().coerceAtLeast(1)
                    _status.value = ConnectionStatus.Reconnecting(
                        endpoint,
                        t.message ?: "Connection error",
                        waitSec
                    )
                    delay(backoffMs)
                    backoffMs = (backoffMs * 2).coerceAtMost(10_000L)
                } finally {
                    client.shutdown()
                    if (activeClient === client) activeClient = null
                }
            }
        }
    }

    fun startDemo() {
        disconnect()
        val sim = DemoTelemetrySimulator()
        demoSimulator = sim
        _status.value = ConnectionStatus.DemoMode
        _actions.value = ActionsState(actions = sim.listActions(), loading = false, error = null)

        streamJob = scope.launch {
            while (isActive) {
                ingestFrame(sim.nextFrame())
                delay(50L) // 20 Hz matching Star Citizen default
            }
        }
    }

    fun disconnect() {
        streamJob?.cancel()
        streamJob = null
        activeClient?.shutdown()
        activeClient = null
        demoSimulator = null
        _status.value = ConnectionStatus.Disconnected
        _actions.value = ActionsState()
    }

    fun refreshActions() {
        val sim = demoSimulator
        if (sim != null) {
            _actions.value = ActionsState(actions = sim.listActions(), loading = false, error = null)
            return
        }
        val client = activeClient ?: return
        scope.launch { refreshActionsInternal(client) }
    }

    fun triggerAction(actionName: String, holdMs: Int? = null) {
        scope.launch {
            val sim = demoSimulator
            if (sim != null) {
                _lastActionResult.value = sim.triggerAction(actionName, holdMs)
                return@launch
            }
            val client = activeClient
            if (client == null) {
                _lastActionResult.value = ActionTriggerResult(
                    actionName,
                    TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_FAILED,
                    "Not connected"
                )
                return@launch
            }
            _lastActionResult.value = client.triggerGameAction(actionName, holdMs)
        }
    }

    private suspend fun refreshActionsInternal(client: TelemetryGrpcClient) = withContext(Dispatchers.IO) {
        _actions.value = _actions.value.copy(loading = true, error = null)
        try {
            val list = client.listTriggerableActions()
            _actions.value = ActionsState(actions = list, loading = false, error = null)
        } catch (e: StatusRuntimeException) {
            _actions.value = ActionsState(
                actions = emptyList(),
                loading = false,
                error = TelemetryGrpcClient.describeGrpcError(e.status)
            )
        } catch (t: Throwable) {
            _actions.value = ActionsState(
                actions = emptyList(),
                loading = false,
                error = t.message ?: "Failed to load actions"
            )
        }
    }

    private fun ingestFrame(frame: TelemetryStreamResponse) {
        val now = System.currentTimeMillis()
        frameCounter++

        // Preserve ActorContract.details per CIG SDK docs (sent once per revision)
        if (frame.hasActor() && frame.actor.hasState() && frame.actor.state.hasTrackedContract()) {
            val tracked = frame.actor.state.trackedContract
            val rev = tracked.revision
            if (tracked.hasDetails()) {
                cachedContract = tracked.details
                cachedContractRevision = rev
            } else if (rev != cachedContractRevision) {
                cachedContract = null
                cachedContractRevision = rev
            }
        } else {
            cachedContract = null
            cachedContractRevision = -1
        }

        val seatDetail = resolveSeatDetail(frame)
        if (frame.hasEvents() && frame.events.eventsCount > 0) {
            synchronized(eventLog) {
                for (ev in frame.events.eventsList) {
                    if (eventLog.size >= 12) eventLog.removeFirst()
                    val detail = if (ev.type == sc.game.telemetry.v1.Types.GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_ENTER_SEAT) {
                        seatDetail
                    } else {
                        ""
                    }
                    eventLog.addLast(EventLogEntry(now, ev.type, detail))
                }
                cachedEventsList = eventLog.toList()
            }
        } else if (seatDetail.isNotEmpty()) {
            // Backfill seat type if Star Citizen populated seatName/crewRole a frame after ENTER_SEAT fired
            synchronized(eventLog) {
                val last = eventLog.lastOrNull()
                if (last != null &&
                    last.type == sc.game.telemetry.v1.Types.GameEvent.GameEventType.GAME_EVENT_TYPE_ACTOR_ENTER_SEAT &&
                    last.detail.isEmpty() &&
                    (now - last.timestampMs) <= 2_000L
                ) {
                    eventLog.removeLast()
                    eventLog.addLast(last.copy(detail = seatDetail))
                    cachedEventsList = eventLog.toList()
                }
            }
        }

        latestSnapshotRef.set(
            TelemetrySnapshot(
                frame = frame,
                cachedContract = cachedContract,
                cachedContractRevision = cachedContractRevision,
                recentEvents = cachedEventsList,
                receivedFrameCount = frameCounter,
                lastFrameArrivalMs = now
            )
        )
    }

    private fun resolveSeatDetail(frame: TelemetryStreamResponse): String {
        val aState = if (frame.hasActor() && frame.actor.hasState()) frame.actor.state else null
        if (aState != null) {
            val cleanSeat = aState.seatName.trim()
            if (cleanSeat.isNotEmpty()) return cleanSeat.uppercase(java.util.Locale.US)
            val role = when (aState.crewRole) {
                sc.game.telemetry.v1.Types.ActorCrewRole.ACTOR_CREW_ROLE_PILOT -> "PILOT"
                sc.game.telemetry.v1.Types.ActorCrewRole.ACTOR_CREW_ROLE_GUNNER -> "GUNNER"
                sc.game.telemetry.v1.Types.ActorCrewRole.ACTOR_CREW_ROLE_CREW -> "CREW"
                else -> ""
            }
            if (role.isNotEmpty()) return role
        }
        if (frame.hasVehicle() && frame.vehicle.hasState()) {
            return when (frame.vehicle.state.type) {
                sc.game.telemetry.v1.Types.VehicleType.VEHICLE_TYPE_SPACESHIP -> "SHIP"
                sc.game.telemetry.v1.Types.VehicleType.VEHICLE_TYPE_GROUND -> "GROUND"
                sc.game.telemetry.v1.Types.VehicleType.VEHICLE_TYPE_GRAVLEV -> "GRAVLEV"
                sc.game.telemetry.v1.Types.VehicleType.VEHICLE_TYPE_BOAT -> "BOAT"
                else -> ""
            }
        }
        return ""
    }
}
