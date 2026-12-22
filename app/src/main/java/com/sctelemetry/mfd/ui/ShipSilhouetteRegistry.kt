package com.sctelemetry.mfd.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.util.LruCache
import org.json.JSONObject
import java.util.Locale

data class ShipIndexEntry(
    val name: String,
    val key: String,
    val normalized: String,
    val tokens: Set<String>
)

/**
 * Pure Kotlin ship-name & class_name matcher against the bundled sc-fleet-atlas index.
 * Kept Android-free so it can be thoroughly unit-tested on the JVM.
 */
object ShipSilhouetteMatcher {

    private val MANUFACTURER_PREFIXES = listOf(
        "musashi industrial & starflight concern",
        "roberts space industries",
        "consolidated outland",
        "crusader industries",
        "drake interplanetary",
        "kruger intergalactic",
        "tumbril land systems",
        "argo astronautics",
        "greycat industrial",
        "gatac manufacture",
        "origin jumpworks",
        "anvil aerospace",
        "aegis dynamics",
        "aegis", "anvil", "aopoa", "argo", "banu", "crusader", "drake",
        "esperia", "gatac", "greycat", "kruger", "mirai", "misc", "origin",
        "rsi", "tumbril", "vanduul", "xian", "xi'an",
        // Internal 3-4 letter class_name manufacturer codes
        "aegs", "anvl", "apoa", "cnou", "crus", "drak", "espr",
        "gama", "grin", "krig", "mrai", "orig", "tmbl", "vncl"
    )

    private val GENERIC_TOKENS = setOf(
        "mk", "i", "ii", "iii", "iv", "v",
        "ship", "rover", "bike", "tank", "vehicle", "craft",
        "edition", "best", "in", "show", "bis", "executive", "special",
        "standard", "base", "black", "white", "red", "blue", "green",
        "gold", "silver", "carbon", "pirate", "emerald", "heartseeker",
        "wildfire", "valiant", "renegade", "yellowjacket", "medivac",
        "super", "heavy", "light", "medium", "cargo", "dropship"
    )

    fun parseIndexJson(jsonText: String): List<ShipIndexEntry> {
        val entries = mutableListOf<ShipIndexEntry>()
        val nameRegex = Regex("\"name\"\\s*:\\s*\"([^\"]+)\"\\s*,\\s*\"key\"\\s*:\\s*\"([0-9a-fA-F]+)\"")
        for (match in nameRegex.findAll(jsonText)) {
            val name = match.groupValues[1]
            val key = match.groupValues[2]
            val norm = normalize(name)
            entries.add(
                ShipIndexEntry(
                    name = name,
                    key = key,
                    normalized = norm,
                    tokens = tokenize(norm)
                )
            )
        }
        return entries
    }

    fun normalize(raw: String): String {
        var s = raw.trim().lowercase(Locale.US)
        if (s.isEmpty()) return ""
        s = s.replace('_', ' ')
            .replace('-', ' ')
            .replace('/', ' ')
            .replace('\'', ' ')
            .replace(Regex("\\bmk\\s*2\\b"), "mk ii")
            .replace(Regex("\\bmkii\\b"), "mk ii")
            .replace(Regex("\\bmk\\s*1\\b"), "mk i")
            .replace(Regex("\\bmki\\b"), "mk i")
            .replace(Regex("[^a-z0-9\\s]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()

        // Strip leading manufacturer name or 4-letter class_name code
        for (prefix in MANUFACTURER_PREFIXES) {
            val p = prefix.replace('\'', ' ').replace(Regex("[^a-z0-9\\s]"), " ").replace(Regex("\\s+"), " ").trim()
            if (s == p) break
            if (s.startsWith("$p ")) {
                s = s.removePrefix("$p ").trim()
                break
            }
        }
        return s
    }

    private fun tokenize(normalized: String): Set<String> =
        normalized.split(' ').filter { it.isNotEmpty() }.toSet()

    fun findBestKey(
        entries: List<ShipIndexEntry>,
        vehicleName: String,
        vehicleClassName: String
    ): String? {
        if (entries.isEmpty()) return null

        val normName = normalize(vehicleName)
        val normClass = normalize(vehicleClassName)
        val queries = listOf(normName, normClass).filter { it.isNotEmpty() }
        if (queries.isEmpty()) return null

        // 1. Exact normalized match
        for (q in queries) {
            entries.firstOrNull { it.normalized == q }?.let { return it.key }
        }

        // 2. Exact compact alphanumeric match (handles "f7cm" vs "f7c m", "c1" vs "c 1")
        for (q in queries) {
            val compactQ = q.replace(" ", "")
            entries.firstOrNull { it.normalized.replace(" ", "") == compactQ }?.let { return it.key }
        }

        // 3. Best token-overlap match requiring at least one specific chassis token
        val combinedTokens = mutableSetOf<String>()
        for (q in queries) {
            combinedTokens.addAll(tokenize(q))
        }
        val querySpecific = combinedTokens.filterNot { it in GENERIC_TOKENS }.toSet()
        if (querySpecific.isEmpty()) return null

        var bestKey: String? = null
        var bestScore = 0.0

        for (entry in entries) {
            val entrySpecific = entry.tokens.filterNot { it in GENERIC_TOKENS }.toSet()
            if (entrySpecific.isEmpty()) continue

            val sharedSpecific = querySpecific.intersect(entrySpecific)
            if (sharedSpecific.isEmpty()) continue

            // Reject accidental matches on single-character tokens alone
            if (sharedSpecific.none { it.length >= 2 }) continue

            val sharedAll = combinedTokens.intersect(entry.tokens)
            val specificCoverage = sharedSpecific.size.toDouble() / entrySpecific.size.toDouble()
            val queryCoverage = sharedSpecific.size.toDouble() / querySpecific.size.toDouble()
            val allBonus = sharedAll.size * 0.15

            // Prefer matching Mk I vs Mk II accurately when specified
            val mkPenalty = when {
                ("ii" in combinedTokens && "i" in entry.tokens && "ii" !in entry.tokens) ||
                    ("i" in combinedTokens && "ii" !in combinedTokens && "ii" in entry.tokens) -> -0.35
                else -> 0.0
            }

            // Slight preference for shorter base chassis names when everything else ties
            val score = (specificCoverage * 2.0) + (queryCoverage * 1.5) + allBonus + mkPenalty - (entry.tokens.size * 0.02)
            if (score > bestScore && score >= 1.2) {
                bestScore = score
                bestKey = entry.key
            }
        }

        return bestKey
    }
}

/**
 * Lazy Android asset registry for offline Star Citizen top-down ship silhouettes.
 * Decodes only the currently boarded ship's 192x192 PNG on demand and keeps a tiny LRU cache.
 */
object ShipSilhouetteRegistry {
    private const val INDEX_ASSET = "ship_silhouette_index.json"
    private const val IMAGES_ASSET = "ship_silhouettes.json"

    @Volatile private var entries: List<ShipIndexEntry>? = null
    @Volatile private var imagesObj: JSONObject? = null
    private val bitmapCache = LruCache<String, Bitmap>(4)

    fun resolveKey(context: Context, vehicleName: String, vehicleClassName: String): String? {
        val list = ensureIndexLoaded(context)
        return ShipSilhouetteMatcher.findBestKey(list, vehicleName, vehicleClassName)
    }

    fun getBitmapForKey(context: Context, key: String): Bitmap? {
        bitmapCache.get(key)?.let { return it }
        val images = ensureImagesLoaded(context) ?: return null
        val b64 = images.optString(key, "")
        if (b64.isEmpty()) return null
        return runCatching {
            val bytes = Base64.decode(b64, Base64.DEFAULT)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.also { bmp ->
                bitmapCache.put(key, bmp)
            }
        }.getOrNull()
    }

    @Synchronized
    private fun ensureIndexLoaded(context: Context): List<ShipIndexEntry> {
        entries?.let { return it }
        val loaded = runCatching {
            context.applicationContext.assets.open(INDEX_ASSET).bufferedReader().use { it.readText() }
        }.map { ShipSilhouetteMatcher.parseIndexJson(it) }.getOrDefault(emptyList())
        entries = loaded
        return loaded
    }

    @Synchronized
    private fun ensureImagesLoaded(context: Context): JSONObject? {
        imagesObj?.let { return it }
        val loaded = runCatching {
            val raw = context.applicationContext.assets.open(IMAGES_ASSET).bufferedReader().use { it.readText() }
            JSONObject(raw).optJSONObject("images")
        }.getOrNull()
        imagesObj = loaded
        return loaded
    }
}
