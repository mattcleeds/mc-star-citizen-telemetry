package com.sctelemetry.mfd.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.util.AttributeSet
import android.view.View
import kotlin.math.roundToInt

/**
 * Compact segmented tactical bar gauge (zero allocations in onDraw).
 */
class GaugeBarView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private var label: String = ""
    private var valueText: String = "---"
    private var ratio: Float = 0f
    private var fillColor: Int = 0xFF38E0FF.toInt()
    private val density = resources.displayMetrics.density

    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.MONOSPACE
        textSize = 10.5f * density
        color = 0xFF7FA8BD.toInt()
    }

    private val valuePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        textAlign = Paint.Align.RIGHT
        textSize = 11f * density
        color = 0xFFE6F6FF.toInt()
    }

    private val trackPaint = Paint().apply {
        color = 0xFF132533.toInt()
        style = Paint.Style.FILL
    }

    private val barPaint = Paint().apply {
        color = fillColor
        style = Paint.Style.FILL
    }

    private val tickPaint = Paint().apply {
        color = 0xFF060B10.toInt()
        strokeWidth = 1.5f * density
    }

    private val barRect = RectF()

    fun setGauge(label: String, valueText: String, ratio: Float, color: Int = 0xFF38E0FF.toInt()) {
        val clamped = ratio.coerceIn(0f, 1f)
        if (this.label == label &&
            this.valueText == valueText &&
            this.fillColor == color &&
            (this.ratio * 200f).roundToInt() == (clamped * 200f).roundToInt()
        ) {
            return
        }
        this.label = label
        this.valueText = valueText
        this.ratio = clamped
        this.fillColor = color
        barPaint.color = color
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        // Scale label/value typography cleanly when the gauge is given taller MFD height
        val hDp = h / density
        val labelSp = when {
            hDp >= 34f -> 13f
            hDp >= 29f -> 11.5f
            else -> 10.5f
        }
        val valueSp = labelSp + 0.5f
        labelPaint.textSize = labelSp * density
        valuePaint.textSize = valueSp * density

        val textY = (labelSp + 1.5f) * density
        canvas.drawText(label, 0f, textY, labelPaint)
        canvas.drawText(valueText, w, textY, valuePaint)

        val barTop = textY + 4.5f * density
        val barBottom = (h - 2f * density).coerceAtLeast(barTop + 6f * density)
        barRect.set(0f, barTop, w, barBottom)
        canvas.drawRect(barRect, trackPaint)

        if (ratio > 0.002f) {
            barRect.set(0f, barTop, w * ratio, barBottom)
            canvas.drawRect(barRect, barPaint)
        }

        // Subtle 10% segment dividers for MFD look
        val segs = 10
        for (i in 1 until segs) {
            val sx = w * (i.toFloat() / segs)
            canvas.drawLine(sx, barTop, sx, barBottom, tickPaint)
        }
    }
}
