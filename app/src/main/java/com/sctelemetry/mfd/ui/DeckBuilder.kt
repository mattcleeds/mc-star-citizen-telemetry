package com.sctelemetry.mfd.ui

import android.content.Context
import android.graphics.Typeface
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import com.sctelemetry.mfd.R

/**
 * Dynamically builds the Pinned Quick-Action bar, Demo Scenario switcher,
 * and categorized 4-column landscape touch action grids for Controls mode.
 */
object DeckBuilder {

    private val DEMO_SCENARIOS = listOf(
        "SCM" to "demo_mode_scm",
        "NAV" to "demo_mode_nav",
        "MISL" to "demo_mode_missile",
        "SCAN" to "demo_mode_scan",
        "MINE" to "demo_mode_mining",
        "SALV" to "demo_mode_salvage",
        "COPLT" to "demo_mode_copilot",
        "GUNNR" to "demo_mode_gunner",
        "ROVER" to "demo_mode_ground",
        "GRAV" to "demo_mode_gravlev",
        "FOOT" to "demo_mode_on_foot",
        "EVA" to "demo_mode_eva",
        "FIRE!" to "demo_gunfire_pulse"
    )

    fun populatePinnedBar(
        context: Context,
        container: LinearLayout,
        pinned: List<ControlButtonSpec>,
        onTrigger: (actionName: String, holdMs: Int?) -> Unit
    ) {
        container.removeAllViews()
        val density = context.resources.displayMetrics.density
        val cyan = ContextCompat.getColor(context, R.color.mfd_cyan)
        val amber = ContextCompat.getColor(context, R.color.mfd_amber)
        val textPrimary = ContextCompat.getColor(context, R.color.mfd_text_primary)

        for (spec in pinned) {
            val btn = TextView(context).apply {
                text = if (spec.holdable) "${spec.label} [H]" else spec.label
                typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                setTextColor(
                    when {
                        spec.highlighted -> cyan
                        spec.holdable -> amber
                        else -> textPrimary
                    }
                )
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
                gravity = Gravity.CENTER
                maxLines = 2
                background = ContextCompat.getDrawable(
                    context,
                    if (spec.highlighted) R.drawable.bg_pill_on else R.drawable.bg_action_btn
                )
                minHeight = (42 * density).toInt()
                setPadding((4 * density).toInt(), (5 * density).toInt(), (4 * density).toInt(), (5 * density).toInt())
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    val m = (2 * density).toInt()
                    setMargins(m, 0, m, 0)
                }
                setOnClickListener { onTrigger(spec.actionName, null) }
                if (spec.holdable) {
                    setOnLongClickListener {
                        onTrigger(spec.actionName, 1500)
                        true
                    }
                }
            }
            container.addView(btn)
        }
    }

    fun populateDemoScenarioBar(
        context: Context,
        container: LinearLayout,
        onTrigger: (actionName: String, holdMs: Int?) -> Unit
    ) {
        container.removeAllViews()
        val density = context.resources.displayMetrics.density
        val amber = ContextCompat.getColor(context, R.color.mfd_amber)
        val red = ContextCompat.getColor(context, R.color.mfd_red)

        val label = TextView(context).apply {
            text = "DEMO:"
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(amber)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
            setPadding((4 * density).toInt(), 0, (6 * density).toInt(), 0)
        }
        container.addView(label)

        for ((title, actionName) in DEMO_SCENARIOS) {
            val isFire = actionName == "demo_gunfire_pulse"
            val btn = TextView(context).apply {
                text = title
                typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                setTextColor(if (isFire) red else amber)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
                gravity = Gravity.CENTER
                background = ContextCompat.getDrawable(
                    context,
                    if (isFire) R.drawable.bg_pill_alert else R.drawable.bg_pill_warn
                )
                setPadding((6 * density).toInt(), (4 * density).toInt(), (6 * density).toInt(), (4 * density).toInt())
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    val m = (2 * density).toInt()
                    setMargins(m, 0, m, 0)
                }
                setOnClickListener { onTrigger(actionName, null) }
            }
            container.addView(btn)
        }
    }

    fun populateCategorizedGrid(
        context: Context,
        container: LinearLayout,
        sections: List<ControlSection>,
        loading: Boolean,
        error: String?,
        emptyMessage: String,
        onTrigger: (actionName: String, holdMs: Int?) -> Unit
    ) {
        container.removeAllViews()
        val density = context.resources.displayMetrics.density

        if (loading) {
            container.addView(statusMessage(context, "Loading triggerable actions from Star Citizen..."))
            return
        }
        if (error != null) {
            container.addView(
                statusMessage(
                    context,
                    "Actions unavailable: $error\n\nEnable 'Game Telemetry Actions' in Star Citizen Options."
                )
            )
            return
        }
        if (sections.isEmpty()) {
            container.addView(statusMessage(context, emptyMessage))
            return
        }

        val columns = 4 // App is locked to landscape
        val cyan = ContextCompat.getColor(context, R.color.mfd_cyan)
        val textPrimary = ContextCompat.getColor(context, R.color.mfd_text_primary)
        val amber = ContextCompat.getColor(context, R.color.mfd_amber)

        for (section in sections) {
            val header = TextView(context).apply {
                text = section.title
                typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                setTextColor(cyan)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
                letterSpacing = 0.12f
                setPadding(4, (8 * density).toInt(), 4, (3 * density).toInt())
            }
            container.addView(header)

            val buttons = section.buttons
            var idx = 0
            while (idx < buttons.size) {
                val row = LinearLayout(context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    )
                }

                for (col in 0 until columns) {
                    if (idx < buttons.size) {
                        val spec = buttons[idx++]
                        val displayText = if (spec.holdable) "${spec.label}\n[HOLD]" else spec.label

                        val btn = TextView(context).apply {
                            text = displayText
                            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                            setTextColor(if (spec.holdable) amber else textPrimary)
                            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                            gravity = Gravity.CENTER
                            background = ContextCompat.getDrawable(context, R.drawable.bg_action_btn)
                            minHeight = (50 * density).toInt()
                            setPadding(
                                (6 * density).toInt(),
                                (7 * density).toInt(),
                                (6 * density).toInt(),
                                (7 * density).toInt()
                            )
                            layoutParams = LinearLayout.LayoutParams(
                                0,
                                LinearLayout.LayoutParams.WRAP_CONTENT,
                                1f
                            ).apply {
                                val m = (3 * density).toInt()
                                setMargins(m, m, m, m)
                            }
                            setOnClickListener {
                                onTrigger(spec.actionName, null)
                            }
                            if (spec.holdable) {
                                setOnLongClickListener {
                                    onTrigger(spec.actionName, 1500)
                                    true
                                }
                            }
                        }
                        row.addView(btn)
                    } else {
                        val spacer = View(context).apply {
                            layoutParams = LinearLayout.LayoutParams(0, 1, 1f)
                        }
                        row.addView(spacer)
                    }
                }
                container.addView(row)
            }
        }
    }

    private fun statusMessage(context: Context, msg: String): TextView {
        val density = context.resources.displayMetrics.density
        return TextView(context).apply {
            text = msg
            typeface = Typeface.MONOSPACE
            setTextColor(ContextCompat.getColor(context, R.color.mfd_text_secondary))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding((10 * density).toInt(), (16 * density).toInt(), (10 * density).toInt(), (16 * density).toInt())
        }
    }
}
