package com.sctelemetry.mfd.ui

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import com.sctelemetry.mfd.R
import sc.game.telemetry.v1.Api.TelemetryStreamResponse

/**
 * Dynamically builds the Pinned Quick-Action bar and categorized
 * 8-column landscape touch action grids for Controls mode.
 */
object DeckBuilder {

    private const val COLUMNS = 8
    private val COLOR_ON_TEXT = Color.parseColor("#C8FFE4")
    private val COLOR_IMPORTANT_TEXT = Color.parseColor("#FFE4B3")

    private data class ButtonTag(
        val spec: ControlButtonSpec,
        var lastIsOn: Boolean
    )

    private fun applyButtonAppearance(
        context: Context,
        btn: TextView,
        spec: ControlButtonSpec,
        isOn: Boolean
    ) {
        val bgRes = when {
            spec.important && isOn -> R.drawable.bg_action_btn_important_on
            isOn -> R.drawable.bg_action_btn_on
            spec.important -> R.drawable.bg_action_btn_important
            else -> R.drawable.bg_action_btn
        }
        val textColor = when {
            isOn -> COLOR_ON_TEXT
            spec.important -> COLOR_IMPORTANT_TEXT
            spec.holdable -> ContextCompat.getColor(context, R.color.mfd_amber)
            else -> ContextCompat.getColor(context, R.color.mfd_text_primary)
        }
        btn.background = ContextCompat.getDrawable(context, bgRes)
        btn.setTextColor(textColor)
    }

    fun updateButtonStates(
        context: Context,
        container: ViewGroup,
        frame: TelemetryStreamResponse?
    ) {
        for (i in 0 until container.childCount) {
            val child = container.getChildAt(i)
            val tag = child.tag as? ButtonTag
            if (child is TextView && tag != null) {
                val isOn = ControlsCatalog.resolveActionToggleState(tag.spec.actionName, frame) == true
                if (isOn != tag.lastIsOn) {
                    tag.lastIsOn = isOn
                    applyButtonAppearance(context, child, tag.spec, isOn)
                }
            } else if (child is ViewGroup) {
                updateButtonStates(context, child, frame)
            }
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())

    private fun bindTouchTrigger(
        btn: TextView,
        spec: ControlButtonSpec,
        onTrigger: (actionName: String, holdMs: Int?) -> Unit,
        onHoldHint: ((message: String) -> Unit)?
    ) {
        if (spec.requireHoldMs > 0) {
            var fired = false
            var active = false
            val fireRunnable = Runnable {
                if (!active) return@Runnable
                fired = true
                active = false
                btn.isPressed = false
                btn.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                onTrigger(spec.actionName, null)
            }
            btn.setOnTouchListener { v, event ->
                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        active = true
                        fired = false
                        v.isPressed = true
                        mainHandler.removeCallbacks(fireRunnable)
                        mainHandler.postDelayed(fireRunnable, spec.requireHoldMs.toLong())
                        true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        if (active && (event.x < 0f || event.x > v.width || event.y < 0f || event.y > v.height)) {
                            active = false
                            v.isPressed = false
                            mainHandler.removeCallbacks(fireRunnable)
                        }
                        true
                    }
                    MotionEvent.ACTION_UP -> {
                        val wasActive = active
                        active = false
                        v.isPressed = false
                        mainHandler.removeCallbacks(fireRunnable)
                        if (wasActive && !fired) {
                            val secs = if (spec.requireHoldMs % 1000 == 0) {
                                "${spec.requireHoldMs / 1000}"
                            } else {
                                String.format(java.util.Locale.US, "%.1f", spec.requireHoldMs / 1000f)
                            }
                            onHoldHint?.invoke("${spec.label}: HOLD ${secs}s TO TRIGGER")
                        }
                        true
                    }
                    MotionEvent.ACTION_CANCEL -> {
                        active = false
                        v.isPressed = false
                        mainHandler.removeCallbacks(fireRunnable)
                        true
                    }
                    else -> false
                }
            }
            return
        }

        btn.setOnClickListener { onTrigger(spec.actionName, null) }
        if (spec.holdable) {
            btn.setOnLongClickListener {
                onTrigger(spec.actionName, 1500)
                true
            }
        }
    }

    fun populatePinnedBar(
        context: Context,
        container: LinearLayout,
        pinned: List<ControlButtonSpec>,
        frame: TelemetryStreamResponse? = null,
        onHoldHint: ((message: String) -> Unit)? = null,
        onTrigger: (actionName: String, holdMs: Int?) -> Unit
    ) {
        container.removeAllViews()
        val density = context.resources.displayMetrics.density

        var idx = 0
        while (idx < pinned.size) {
            val row = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                )
            }

            for (col in 0 until COLUMNS) {
                if (idx < pinned.size) {
                    val spec = pinned[idx++]
                    val isOn = ControlsCatalog.resolveActionToggleState(spec.actionName, frame) == true
                    val btn = TextView(context).apply {
                        text = when {
                            spec.requireHoldMs > 0 -> "${spec.label} [HOLD]"
                            spec.holdable -> "${spec.label} [H]"
                            else -> spec.label
                        }
                        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 9.5f)
                        gravity = Gravity.CENTER
                        maxLines = 3
                        minHeight = (42 * density).toInt()
                        setPadding((3 * density).toInt(), (4 * density).toInt(), (3 * density).toInt(), (4 * density).toInt())
                        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f).apply {
                            val m = (2 * density).toInt()
                            setMargins(m, m, m, m)
                        }
                        tag = ButtonTag(spec = spec, lastIsOn = isOn)
                        applyButtonAppearance(context, this, spec, isOn = isOn)
                        bindTouchTrigger(this, spec, onTrigger, onHoldHint)
                    }
                    row.addView(btn)
                } else {
                    val spacer = View(context).apply {
                        layoutParams = LinearLayout.LayoutParams(0, 1, 1f).apply {
                            val m = (2 * density).toInt()
                            setMargins(m, m, m, m)
                        }
                    }
                    row.addView(spacer)
                }
            }
            container.addView(row)
        }
    }

    fun populateCategorizedGrid(
        context: Context,
        container: LinearLayout,
        sections: List<ControlSection>,
        loading: Boolean,
        error: String?,
        emptyMessage: String,
        frame: TelemetryStreamResponse? = null,
        onHoldHint: ((message: String) -> Unit)? = null,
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

        val columns = COLUMNS // App is locked to landscape
        val cyan = ContextCompat.getColor(context, R.color.mfd_cyan)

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
                        val isOn = ControlsCatalog.resolveActionToggleState(spec.actionName, frame) == true
                        val displayText = if (spec.requireHoldMs > 0 || spec.holdable) "${spec.label}\n[HOLD]" else spec.label

                        val btn = TextView(context).apply {
                            text = displayText
                            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                            setTextSize(TypedValue.COMPLEX_UNIT_SP, 9.5f)
                            gravity = Gravity.CENTER
                            maxLines = 3
                            minHeight = (48 * density).toInt()
                            setPadding(
                                (4 * density).toInt(),
                                (5 * density).toInt(),
                                (4 * density).toInt(),
                                (5 * density).toInt()
                            )
                            layoutParams = LinearLayout.LayoutParams(
                                0,
                                LinearLayout.LayoutParams.MATCH_PARENT,
                                1f
                            ).apply {
                                val m = (2 * density).toInt()
                                setMargins(m, m, m, m)
                            }
                            tag = ButtonTag(spec = spec, lastIsOn = isOn)
                            applyButtonAppearance(context, this, spec, isOn = isOn)
                            bindTouchTrigger(this, spec, onTrigger, onHoldHint)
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
