package com.sctelemetry.mfd

import com.sctelemetry.mfd.data.ConnectionConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ConnectionConfigTest {

    @Test
    fun passphraseValidationAcceptsTrimmedPrintableAscii() {
        val result = ConnectionConfig.validatePassphrase("  pilot-vanguard-42 \n")
        assertTrue(result.isSuccess)
        assertEquals("pilot-vanguard-42", result.getOrNull())
    }

    @Test
    fun passphraseValidationAcceptsEmpty() {
        val result = ConnectionConfig.validatePassphrase("   ")
        assertTrue(result.isSuccess)
        assertEquals("", result.getOrNull())
    }

    @Test
    fun passphraseValidationRejectsTooLong() {
        val tooLong = "a".repeat(ConnectionConfig.MAX_PASSPHRASE_LENGTH + 1)
        assertTrue(ConnectionConfig.validatePassphrase(tooLong).isFailure)
    }

    @Test
    fun passphraseValidationRejectsNonAscii() {
        assertTrue(ConnectionConfig.validatePassphrase("pilot-vänguard").isFailure)
    }

    @Test
    fun toStringNeverLeaksPassphrase() {
        val cfg = ConnectionConfig(host = "192.168.1.50", port = 2942, passphrase = "super-secret-token")
        assertTrue(!cfg.toString().contains("super-secret-token"))
        assertEquals(ConnectionConfig.DEFAULT_DEMO_CYCLE_SECONDS, cfg.demoCycleSeconds)
    }

    @Test
    fun canAutoConnectRequiresSavedConnectionAndValidEndpoint() {
        assertTrue(!ConnectionConfig().canAutoConnect())
        assertTrue(ConnectionConfig(host = "192.168.1.50", port = 2942, hasSavedConnection = true).canAutoConnect())
        assertTrue(!ConnectionConfig(host = "   ", port = 2942, hasSavedConnection = true).canAutoConnect())
    }

    @Test
    fun generatedBuildVersionFollowsSemverAndDisplayFormat() {
        assertTrue(BuildConfig.VERSION_CODE >= 1)
        assertTrue(Regex("^\\d+\\.\\d+\\.\\d+$").matches(BuildConfig.VERSION_NAME))
        assertEquals("v${BuildConfig.VERSION_NAME}", BuildConfig.APP_VERSION_DISPLAY)
    }
}
