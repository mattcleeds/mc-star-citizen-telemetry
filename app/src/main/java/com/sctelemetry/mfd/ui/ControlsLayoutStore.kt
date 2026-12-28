package com.sctelemetry.mfd.ui

import android.content.Context
import org.json.JSONObject
import java.io.File

data class CustomControlSection(
    val title: String,
    val actions: List<String>
)

data class CustomSituationLayout(
    val enabled: Boolean,
    val pinned: List<String>,
    val sections: List<CustomControlSection>
)

data class CustomControlsLayout(
    val schemaVersion: Int = 1,
    val updatedAt: String = "",
    val labels: Map<String, String> = emptyMap(),
    val important: List<String>? = null,
    val situations: Map<String, CustomSituationLayout> = emptyMap()
) {
    companion object {
        val EMPTY = CustomControlsLayout()
    }
}

/**
 * Loads and hot-reloads custom controls layouts synced via USB (`adb push` into
 * `/sdcard/Android/data/com.sctelemetry.mfd/files/controls-layout.json`) or bundled in assets.
 */
object ControlsLayoutStore {

    const val LAYOUT_FILENAME = "controls-layout.json"
    const val DEFAULT_LAYOUT_ASSET = "default-controls-layout.json"

    fun parse(jsonText: String): CustomControlsLayout {
        val root = JSONObject(jsonText)
        val schemaVersion = root.optInt("schemaVersion", 1)
        val updatedAt = root.optString("updatedAt", "")

        val labels = mutableMapOf<String, String>()
        val labelsObj = root.optJSONObject("labels")
        if (labelsObj != null) {
            val keys = labelsObj.keys()
            while (keys.hasNext()) {
                val key = keys.next()
                val value = labelsObj.optString(key, "").trim()
                if (key.isNotBlank() && value.isNotEmpty()) {
                    labels[key] = value
                }
            }
        }

        val important: List<String>? = if (root.has("important") && !root.isNull("important")) {
            val impArr = root.optJSONArray("important")
            if (impArr != null) {
                val impList = mutableListOf<String>()
                for (i in 0 until impArr.length()) {
                    val name = impArr.optString(i, "").trim()
                    if (name.isNotEmpty()) impList.add(name)
                }
                impList.distinct()
            } else {
                null
            }
        } else {
            null
        }

        val situations = mutableMapOf<String, CustomSituationLayout>()
        val sitObj = root.optJSONObject("situations")
        if (sitObj != null) {
            val keys = sitObj.keys()
            while (keys.hasNext()) {
                val sitKey = keys.next()
                val entry = sitObj.optJSONObject(sitKey) ?: continue
                val enabled = entry.optBoolean("enabled", false)

                val pinned = mutableListOf<String>()
                val pinnedArr = entry.optJSONArray("pinned")
                if (pinnedArr != null) {
                    for (i in 0 until pinnedArr.length()) {
                        val name = pinnedArr.optString(i, "").trim()
                        if (name.isNotEmpty()) pinned.add(name)
                    }
                }

                val sections = mutableListOf<CustomControlSection>()
                val secArr = entry.optJSONArray("sections")
                if (secArr != null) {
                    for (i in 0 until secArr.length()) {
                        val secObj = secArr.optJSONObject(i) ?: continue
                        val title = secObj.optString("title", "CONTROLS").trim().ifEmpty { "CONTROLS" }
                        val actList = mutableListOf<String>()
                        val actArr = secObj.optJSONArray("actions")
                        if (actArr != null) {
                            for (j in 0 until actArr.length()) {
                                val actName = actArr.optString(j, "").trim()
                                if (actName.isNotEmpty()) actList.add(actName)
                            }
                        }
                        sections.add(CustomControlSection(title = title, actions = actList))
                    }
                }

                situations[sitKey] = CustomSituationLayout(
                    enabled = enabled,
                    pinned = pinned,
                    sections = sections
                )
            }
        }

        return CustomControlsLayout(
            schemaVersion = schemaVersion,
            updatedAt = updatedAt,
            labels = labels,
            important = important,
            situations = situations
        )
    }

    fun getExternalLayoutFile(context: Context): File? {
        val dir = context.getExternalFilesDir(null) ?: return null
        return File(dir, LAYOUT_FILENAME)
    }

    fun getCurrentStamp(context: Context): Long {
        val ext = getExternalLayoutFile(context)
        if (ext != null && ext.exists()) return ext.lastModified()
        val internal = File(context.filesDir, LAYOUT_FILENAME)
        if (internal.exists()) return internal.lastModified()
        return -1L
    }

    fun load(context: Context): CustomControlsLayout? {
        val candidates = listOfNotNull(
            getExternalLayoutFile(context),
            File(context.filesDir, LAYOUT_FILENAME)
        )
        for (file in candidates) {
            if (file.exists() && file.canRead()) {
                return runCatching { parse(file.readText(Charsets.UTF_8)) }.getOrNull()
            }
        }
        for (assetName in listOf(LAYOUT_FILENAME, DEFAULT_LAYOUT_ASSET)) {
            val loaded = runCatching {
                context.assets.open(assetName).bufferedReader(Charsets.UTF_8).use {
                    parse(it.readText().removePrefix("\uFEFF"))
                }
            }.getOrNull()
            if (loaded != null) return loaded
        }
        return null
    }
}
