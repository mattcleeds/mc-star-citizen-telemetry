package com.sctelemetry.mfd.data

import sc.game.telemetry.v1.Api.TelemetryStreamResponse
import sc.game.telemetry.v1.Api.TriggerGameActionStatus
import sc.game.telemetry.v1.Api.TriggerableAction
import sc.game.telemetry.v1.Types.ContractDetails
import sc.game.telemetry.v1.Types.GameEvent

sealed class ConnectionStatus {
    data object Disconnected : ConnectionStatus()
    data class Connecting(val endpoint: String) : ConnectionStatus()
    data class Connected(val endpoint: String) : ConnectionStatus()
    data object DemoMode : ConnectionStatus()
    data class AuthFailed(val message: String) : ConnectionStatus()
    data class Reconnecting(val endpoint: String, val reason: String, val retrySeconds: Int) : ConnectionStatus()
    data class Error(val message: String) : ConnectionStatus()
}

data class EventLogEntry(
    val timestampMs: Long,
    val type: GameEvent.GameEventType,
    val detail: String = ""
)

data class ActionTriggerResult(
    val actionName: String,
    val status: TriggerGameActionStatus,
    val message: String
)

data class TelemetrySnapshot(
    val frame: TelemetryStreamResponse?,
    val cachedContract: ContractDetails?,
    val cachedContractRevision: Int,
    val recentEvents: List<EventLogEntry>,
    val receivedFrameCount: Long,
    val lastFrameArrivalMs: Long
) {
    companion object {
        val EMPTY = TelemetrySnapshot(
            frame = null,
            cachedContract = null,
            cachedContractRevision = -1,
            recentEvents = emptyList(),
            receivedFrameCount = 0L,
            lastFrameArrivalMs = 0L
        )
    }
}

data class ActionsState(
    val actions: List<TriggerableAction> = emptyList(),
    val loading: Boolean = false,
    val error: String? = null
)
