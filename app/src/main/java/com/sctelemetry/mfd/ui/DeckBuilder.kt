package com.sctelemetry.mfd.ui

import android.content.Context
import android.content.res.Configuration
import android.graphics.Typeface
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import com.sctelemetry.mfd.R
import sc.game.telemetry.v1.Api.TriggerableAction

/**
 * Dynamically builds a responsive grid of touch action buttons from ListTriggerableActions.
 */
object DeckBuilder {

    fun populateDeck(
        context: Context,
        container: LinearLayout,
        actions: List<TriggerableAction>,
        loading: Boolean,
        error: String?,
        onTrigger: (actionName: String, holdMs: Int?) -> Unit
    ) {
        container.removeAllViews()
        val density = context.resources.displayMetrics.density

        if (loading) {
            container.addView(statusMessage(context, "Loading triggerable actions from Star Citizen..."))
            return
        }
        if (error != null) {
            container.addView(statusMessage(context, "Actions unavailable: $error\n\nEnable 'Game Telemetry Actions' in Star Citizen Options."))
            return
        }
        if (actions.isEmpty()) {
            container.addView(
                statusMessage(
                    context,
                    "No actions loaded yet.\n\nTap DEMO to try interactive ship controls, or CONNECT to Star Citizen with 'Game Telemetry Actions' enabled."
                )
            )
            return
        }

        val isLandscape = context.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
        val columns = if (isLandscape) 4 else 2

        val grouped = actions.groupBy { it.category.ifBlank { "GENERAL" } }
        val cyan = ContextCompat.getColor(context, R.color.mfd_cyan)
        val textPrimary = ContextCompat.getColor(context, R.color.mfd_text_primary)
        val amber = ContextCompat.getColor(context, R.color.mfd_amber)

        for ((category, categoryActions) in grouped) {
            val header = TextView(context).apply {
                text = category.uppercase()
                typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                setTextColor(cyan)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                letterSpacing = 0.12f
                setPadding(4, (10 * density).toInt(), 4, (4 * density).toInt())
            }
            container.addView(header)

            var idx = 0
            while (idx < categoryActions.size) {
                val row = LinearLayout(context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    )
                }

                for (col in 0 until columns) {
                    if (idx < categoryActions.size) {
                        val action = categoryActions[idx++]
                        val label = TelemetryFormatters.formatActionLabel(action.actionName)
                        val displayText = if (action.holdable) "$label\n[HOLD]" else label

                        val btn = TextView(context).apply {
                            text = displayText
                            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                            setTextColor(if (action.holdable) amber else textPrimary)
                            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                            gravity = Gravity.CENTER
                            background = ContextCompat.getDrawable(context, R.drawable.bg_action_btn)
                            minHeight = (54 * density).toInt()
                            setPadding(
                                (6 * density).toInt(),
                                (8 * density).toInt(),
                                (6 * density).toInt(),
                                (8 * density).toInt()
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
                                onTrigger(action.actionName, null)
                            }
                            if (action.holdable) {
                                setOnLongClickListener {
                                    onTrigger(action.actionName, 1500)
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
