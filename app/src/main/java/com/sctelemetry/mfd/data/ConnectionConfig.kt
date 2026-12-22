package com.sctelemetry.mfd.data

import android.content.Context

enum class AppFunctionMode {
    MFD,
    CONTROLS
}

data class ConnectionConfig(
    val host: String = DEFAULT_HOST,
    val port: Int = DEFAULT_PORT,
    val passphrase: String = "",
    val uiFpsCap: Int = DEFAULT_UI_FPS,
    val functionMode: AppFunctionMode = AppFunctionMode.MFD,
    val demoCycleSeconds: Int = DEFAULT_DEMO_CYCLE_SECONDS,
    val hasSavedConnection: Boolean = false
) {
    fun canAutoConnect(): Boolean = hasSavedConnection && host.trim().isNotEmpty() && port in 1024..65535

    override fun toString(): String =
        "ConnectionConfig(host=$host, port=$port, passphrase=***, uiFpsCap=$uiFpsCap, functionMode=$functionMode, demoCycleSeconds=$demoCycleSeconds, hasSavedConnection=$hasSavedConnection)"

    companion object {
        const val DEFAULT_HOST = "127.0.0.1"
        const val DEFAULT_PORT = 2942
        const val DEFAULT_UI_FPS = 15
        const val DEFAULT_DEMO_CYCLE_SECONDS = 8
        const val MIN_DEMO_CYCLE_SECONDS = 2
        const val MAX_DEMO_CYCLE_SECONDS = 120
        const val MAX_PASSPHRASE_LENGTH = 128

        private const val PREFS_NAME = "sc_telemetry_mfd_prefs"
        private const val KEY_HOST = "host"
        private const val KEY_PORT = "port"
        private const val KEY_PASSPHRASE = "passphrase"
        private const val KEY_UI_FPS = "ui_fps_cap"
        private const val KEY_FUNCTION_MODE = "function_mode"
        private const val KEY_DEMO_CYCLE_SECONDS = "demo_cycle_seconds"
        private const val KEY_HAS_SAVED_CONNECTION = "has_saved_connection"

        fun validatePassphrase(raw: String): Result<String> {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) return Result.success("")
            if (trimmed.length > MAX_PASSPHRASE_LENGTH) {
                return Result.failure(
                    IllegalArgumentException("Passphrase must be at most $MAX_PASSPHRASE_LENGTH characters.")
                )
            }
            for (ch in trimmed) {
                if (ch.code !in 0x20..0x7E) {
                    return Result.failure(
                        IllegalArgumentException("Passphrase may only contain printable ASCII characters.")
                    )
                }
            }
            return Result.success(trimmed)
        }

        fun load(context: Context): ConnectionConfig {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val rawMode = prefs.getString(KEY_FUNCTION_MODE, AppFunctionMode.MFD.name)
            val mode = runCatching { AppFunctionMode.valueOf(rawMode ?: AppFunctionMode.MFD.name) }
                .getOrDefault(AppFunctionMode.MFD)
            val savedHost = prefs.getString(KEY_HOST, DEFAULT_HOST) ?: DEFAULT_HOST
            val savedPass = prefs.getString(KEY_PASSPHRASE, "") ?: ""
            val hasSaved = prefs.getBoolean(
                KEY_HAS_SAVED_CONNECTION,
                savedPass.isNotBlank() || savedHost != DEFAULT_HOST
            )
            return ConnectionConfig(
                host = savedHost,
                port = prefs.getInt(KEY_PORT, DEFAULT_PORT),
                passphrase = savedPass,
                uiFpsCap = prefs.getInt(KEY_UI_FPS, DEFAULT_UI_FPS),
                functionMode = mode,
                demoCycleSeconds = prefs.getInt(KEY_DEMO_CYCLE_SECONDS, DEFAULT_DEMO_CYCLE_SECONDS)
                    .coerceIn(MIN_DEMO_CYCLE_SECONDS, MAX_DEMO_CYCLE_SECONDS),
                hasSavedConnection = hasSaved
            )
        }

        fun save(context: Context, config: ConnectionConfig) {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit()
                .putString(KEY_HOST, config.host.trim())
                .putInt(KEY_PORT, config.port.coerceIn(1024, 65535))
                .putString(KEY_PASSPHRASE, config.passphrase.trim())
                .putInt(KEY_UI_FPS, config.uiFpsCap.coerceIn(5, 30))
                .putString(KEY_FUNCTION_MODE, config.functionMode.name)
                .putInt(
                    KEY_DEMO_CYCLE_SECONDS,
                    config.demoCycleSeconds.coerceIn(MIN_DEMO_CYCLE_SECONDS, MAX_DEMO_CYCLE_SECONDS)
                )
                .putBoolean(KEY_HAS_SAVED_CONNECTION, config.hasSavedConnection)
                .apply()
        }
    }
}
