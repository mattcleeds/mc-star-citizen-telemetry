package com.sctelemetry.mfd.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.util.AttributeSet
import android.view.View
import kotlin.math.floor
import kotlin.math.roundToInt

/**
 * Lightweight horizontal compass heading tape (0..360 deg) with cardinal labels.
 * Zero object allocations inside onDraw().
 */
class CompassHeadingView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private var headingDeg = 0f
    private var hasValue = false
    private val density = resources.displayMetrics.density

    private val bgPaint = Paint().apply {
        color = 0xFF0A141D.toInt()
        style = Paint.Style.FILL
    }

    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFF1C3548.toInt()
        style = Paint.Style.STROKE
        strokeWidth = 1f * density
    }

    private val tickPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFF3A6A85.toInt()
        strokeWidth = 1.2f * density
    }

    private val majorTickPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFF38E0FF.toInt()
        strokeWidth = 1.6f * density
    }

    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFF9AC7DC.toInt()
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        textAlign = Paint.Align.CENTER
        textSize = 10f * density
    }

    private val centerLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFF38E0FF.toInt()
        strokeWidth = 2f * density
        strokeCap = Paint.Cap.ROUND
    }

    private val boxTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFF38E0FF.toInt()
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        textAlign = Paint.Align.CENTER
        textSize = 11.5f * density
    }

    private val outerRect = RectF()

    fun setHeading(deg: Float, present: Boolean) {
        val norm = ((deg % 360f) + 360f) % 360f
        if (hasValue == present && (headingDeg * 2f).roundToInt() == (norm * 2f).roundToInt()) {
            return
        }
        hasValue = present
        headingDeg = norm
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        outerRect.set(0.5f, 0.5f, w - 0.5f, h - 0.5f)
        canvas.drawRect(outerRect, bgPaint)
        canvas.drawRect(outerRect, borderPaint)

        val cx = w * 0.5f
        val pxPerDeg = w / 120f // 120-degree field of view across the tape
        val startDeg = floor((headingDeg - 65f) / 5f).toInt() * 5
        val endDeg = startDeg + 135

        // Clean top digital readout + center lubber line above the compass numbers (no obscuring block)
        val readout = if (hasValue) "${headingDeg.roundToInt().toString().padStart(3, '0')}°" else "---°"
        canvas.drawText(readout, cx, 11.5f * density, boxTextPaint)

        val pointerTop = 13.5f * density
        val pointerBottom = 18.5f * density
        canvas.drawLine(cx, pointerTop, cx, pointerBottom, centerLinePaint)
        canvas.drawLine(cx - 3f * density, pointerBottom - 2.5f * density, cx, pointerBottom, centerLinePaint)
        canvas.drawLine(cx + 3f * density, pointerBottom - 2.5f * density, cx, pointerBottom, centerLinePaint)

        val tickBottom = h - 2.5f * density
        val minorTop = h - 7f * density
        val majorTop = h - 10.5f * density
        val textY = majorTop - 2.5f * density

        for (d in startDeg..endDeg step 5) {
            val x = cx + (d - headingDeg) * pxPerDeg
            if (x < 6f || x > w - 6f) continue
            val wrapped = ((d % 360) + 360) % 360
            val isMajor = wrapped % 15 == 0
            canvas.drawLine(x, if (isMajor) majorTop else minorTop, x, tickBottom, if (isMajor) majorTickPaint else tickPaint)
            if (wrapped % 30 == 0) {
                val label = when (wrapped) {
                    0 -> "N"
                    90 -> "E"
                    180 -> "S"
                    270 -> "W"
                    else -> (wrapped / 10).toString().padStart(2, '0')
                }
                canvas.drawText(label, x, textY, labelPaint)
            }
        }
    }
}
