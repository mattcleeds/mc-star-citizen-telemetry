package com.sctelemetry.mfd.data

import io.grpc.CallOptions
import io.grpc.Channel
import io.grpc.ClientCall
import io.grpc.ClientInterceptor
import io.grpc.ForwardingClientCall
import io.grpc.ManagedChannel
import io.grpc.Metadata
import io.grpc.MethodDescriptor
import io.grpc.Status
import io.grpc.StatusRuntimeException
import io.grpc.okhttp.OkHttpChannelBuilder
import sc.game.telemetry.v1.Api.ListTriggerableActionsRequest
import sc.game.telemetry.v1.Api.TelemetryStreamRequest
import sc.game.telemetry.v1.Api.TelemetryStreamResponse
import sc.game.telemetry.v1.Api.TriggerGameActionRequest
import sc.game.telemetry.v1.Api.TriggerGameActionResponse
import sc.game.telemetry.v1.Api.TriggerGameActionStatus
import sc.game.telemetry.v1.Api.TriggerableAction
import sc.game.telemetry.v1.GameTelemetryServiceGrpc
import java.util.concurrent.TimeUnit

/**
 * Lightweight direct gRPC client for Star Citizen's local GameTelemetryService (port 2942).
 *
 * Uses pure-Java grpc-okhttp + protobuf-javalite for minimal APK size and RAM usage
 * on Android 8.1.0 (API 27) devices such as the Samsung Galaxy Tab A 2016.
 */
class TelemetryGrpcClient(
    private val host: String,
    private val port: Int,
    private val passphrase: String
) {
    private val channel: ManagedChannel
    private val blockingStub: GameTelemetryServiceGrpc.GameTelemetryServiceBlockingStub

    init {
        val builder = OkHttpChannelBuilder
            .forAddress(host, port)
            .usePlaintext()
            .keepAliveTime(30, TimeUnit.SECONDS)
            .keepAliveTimeout(10, TimeUnit.SECONDS)
            .keepAliveWithoutCalls(false)

        if (passphrase.isNotEmpty()) {
            builder.intercept(BearerAuthInterceptor(passphrase))
        }

        channel = builder.build()
        blockingStub = GameTelemetryServiceGrpc.newBlockingStub(channel)
    }

    /**
     * Opens the server-streaming TelemetryStream RPC and invokes [onFrame] for each frame.
     * Blocks the calling IO thread until cancelled or the stream ends/errors.
     */
    fun streamFrames(
        isActive: () -> Boolean,
        onConnected: () -> Unit,
        onFrame: (TelemetryStreamResponse) -> Unit
    ) {
        val iterator = blockingStub.telemetryStream(TelemetryStreamRequest.getDefaultInstance())
        var signaledConnected = false
        while (isActive() && iterator.hasNext()) {
            val frame = iterator.next()
            if (!signaledConnected) {
                signaledConnected = true
                onConnected()
            }
            onFrame(frame)
        }
    }

    fun listTriggerableActions(): List<TriggerableAction> {
        val response = blockingStub
            .withDeadlineAfter(5, TimeUnit.SECONDS)
            .listTriggerableActions(ListTriggerableActionsRequest.getDefaultInstance())
        return response.actionsList
    }

    fun triggerGameAction(actionName: String, holdMs: Int? = null): ActionTriggerResult {
        val reqBuilder = TriggerGameActionRequest.newBuilder()
            .setActionName(actionName)
        if (holdMs != null && holdMs > 0) {
            reqBuilder.setHoldMs(holdMs.coerceAtMost(10_000))
        }
        return try {
            val response: TriggerGameActionResponse = blockingStub
                .withDeadlineAfter(5, TimeUnit.SECONDS)
                .triggerGameAction(reqBuilder.build())
            ActionTriggerResult(
                actionName = actionName,
                status = response.status,
                message = response.message
            )
        } catch (e: StatusRuntimeException) {
            ActionTriggerResult(
                actionName = actionName,
                status = TriggerGameActionStatus.TRIGGER_GAME_ACTION_STATUS_FAILED,
                message = describeGrpcError(e.status)
            )
        }
    }

    fun shutdown() {
        try {
            channel.shutdownNow()
            channel.awaitTermination(1, TimeUnit.SECONDS)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        }
    }

    private class BearerAuthInterceptor(private val passphrase: String) : ClientInterceptor {
        private val authHeaderValue = "Bearer $passphrase"

        override fun <ReqT, RespT> interceptCall(
            method: MethodDescriptor<ReqT, RespT>,
            callOptions: CallOptions,
            next: Channel
        ): ClientCall<ReqT, RespT> {
            return object : ForwardingClientCall.SimpleForwardingClientCall<ReqT, RespT>(
                next.newCall(method, callOptions)
            ) {
                override fun start(responseListener: Listener<RespT>, headers: Metadata) {
                    headers.put(AUTHORIZATION_KEY, authHeaderValue)
                    super.start(responseListener, headers)
                }
            }
        }
    }

    companion object {
        private val AUTHORIZATION_KEY: Metadata.Key<String> =
            Metadata.Key.of("authorization", Metadata.ASCII_STRING_MARSHALLER)

        fun describeGrpcError(status: Status): String = when (status.code) {
            Status.Code.UNAUTHENTICATED ->
                "Wrong or regenerated passphrase. Copy it from Options > Comms, FOIP, VR & Head Tracking."
            Status.Code.RESOURCE_EXHAUSTED ->
                "Rate limited after wrong passphrases. Wait a moment and retry."
            Status.Code.UNAVAILABLE ->
                status.description ?: "Cannot reach Star Citizen telemetry server."
            Status.Code.DEADLINE_EXCEEDED ->
                "Timed out waiting for Star Citizen telemetry service."
            else ->
                status.description ?: status.code.name
        }
    }
}
