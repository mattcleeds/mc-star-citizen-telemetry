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
    private var criticalFlash: Boolean = false
    private var blinkOn: Boolean = true
    private val density = resources.displayMetrics.density

    private val defaultLabelColor = 0xFF7FA8BD.toInt()
    private val defaultValueColor = 0xFFE6F6FF.toInt()
    private val criticalBrightRed = 0xFFFF3B3B.toInt()
    private val criticalDimRed = 0xFF6B2026.toInt()

    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.MONOSPACE
        textSize = 10.5f * density
        color = defaultLabelColor
    }

    private val valuePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        textAlign = Paint.Align.RIGHT
        textSize = 11f * density
        color = defaultValueColor
    }

    private val trackPaint = Paint().apply {
        color = 0xFF132533.toInt()
        style = Paint.Style.FILL
    }

    private val alertBgPaint = Paint().apply {
        color = 0x3DFF3B3B
        style = Paint.Style.FILL
    }

    private val alertBorderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = criticalBrightRed
        style = Paint.Style.STROKE
        strokeWidth = 1.5f * density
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
    private val alertRect = RectF()

    fun setGauge(
        label: String,
        valueText: String,
        ratio: Float,
        color: Int = 0xFF38E0FF.toInt(),
        criticalFlash: Boolean = false,
        blinkOn: Boolean = true
    ) {
        val clamped = ratio.coerceIn(0f, 1f)
        if (this.label == label &&
            this.valueText == valueText &&
            this.fillColor == color &&
            this.criticalFlash == criticalFlash &&
            this.blinkOn == blinkOn &&
            (this.ratio * 200f).roundToInt() == (clamped * 200f).roundToInt()
        ) {
            return
        }
        this.label = label
        this.valueText = valueText
        this.ratio = clamped
        this.fillColor = color
        this.criticalFlash = criticalFlash
        this.blinkOn = blinkOn
        barPaint.color = if (criticalFlash && !blinkOn) criticalDimRed else color
        labelPaint.color = when {
            criticalFlash && blinkOn -> criticalBrightRed
            criticalFlash -> criticalDimRed
            else -> defaultLabelColor
        }
        valuePaint.color = when {
            criticalFlash && blinkOn -> criticalBrightRed
            criticalFlash -> criticalDimRed
            else -> defaultValueColor
        }
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        if (criticalFlash && blinkOn) {
            val inset = alertBorderPaint.strokeWidth * 0.5f
            alertRect.set(inset, inset, w - inset, h - inset)
            canvas.drawRoundRect(alertRect, 4f * density, 4f * density, alertBgPaint)
            canvas.drawRoundRect(alertRect, 4f * density, 4f * density, alertBorderPaint)
        }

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

        val padX = if (criticalFlash) 3f * density else 0f
        val textY = (labelSp + 1.5f) * density
        canvas.drawText(label, padX, textY, labelPaint)
        canvas.drawText(valueText, w - padX, textY, valuePaint)

        val barTop = textY + 4.5f * density
        val barBottom = (h - 2f * density).coerceAtLeast(barTop + 6f * density)
        barRect.set(padX, barTop, w - padX, barBottom)
        canvas.drawRect(barRect, trackPaint)

        val barWidth = (w - 2f * padX).coerceAtLeast(0f)
        if (ratio > 0.002f) {
            barRect.set(padX, barTop, padX + barWidth * ratio, barBottom)
            canvas.drawRect(barRect, barPaint)
        }

        // Subtle 10% segment dividers for MFD look
        val segs = 10
        for (i in 1 until segs) {
            val sx = padX + barWidth * (i.toFloat() / segs)
            canvas.drawLine(sx, barTop, sx, barBottom, tickPaint)
        }
    }
}
