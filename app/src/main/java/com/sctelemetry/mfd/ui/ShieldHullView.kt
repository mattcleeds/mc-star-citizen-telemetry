package com.sctelemetry.mfd.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.util.AttributeSet
import android.view.View
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Zero-allocation custom Canvas view displaying a ship's hull integrity and
 * 1-face (bubble), 2-face (front/back), or 4-face (front/back/left/right) shields.
 */
class ShieldHullView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private var hasShields = false
    private var overallShield = 0f
    private var faceCount = 0
    private val faces = FloatArray(4)
    private var hasHull = false
    private var hullHealth = 1f
    private var showFaceLabels = true

    private val density = resources.displayMetrics.density

    private val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 9f * density
        strokeCap = Paint.Cap.BUTT
        color = 0xFF142836.toInt()
    }

    private val arcPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 9f * density
        strokeCap = Paint.Cap.BUTT
    }

    private val shipFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }

    private val shipStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.8f * density
    }

    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.MONOSPACE
        textAlign = Paint.Align.CENTER
        textSize = 11f * density
        color = 0xFF9AC7DC.toInt()
    }

    private val hullTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        textAlign = Paint.Align.CENTER
        textSize = 13f * density
    }

    private val arcBounds = RectF()
    private val shipPath = Path()

    fun setShowFaceLabels(show: Boolean) {
        if (showFaceLabels == show) return
        showFaceLabels = show
        invalidate()
    }

    fun updateState(
        shieldsPresent: Boolean,
        overallLevel: Float,
        faceValues: List<Float>,
        hullPresent: Boolean,
        hullRatio: Float
    ) {
        val newCount = min(faceValues.size, 4)
        var changed = hasShields != shieldsPresent ||
            hasHull != hullPresent ||
            faceCount != newCount ||
            (overallShield * 100f).roundToInt() != (overallLevel * 100f).roundToInt() ||
            (hullHealth * 100f).roundToInt() != (hullRatio * 100f).roundToInt()

        if (!changed) {
            for (i in 0 until newCount) {
                if ((faces[i] * 100f).roundToInt() != (faceValues[i] * 100f).roundToInt()) {
                    changed = true
                    break
                }
            }
        }
        if (!changed) return

        hasShields = shieldsPresent
        overallShield = overallLevel.coerceIn(0f, 1f)
        faceCount = newCount
        for (i in 0 until newCount) {
            faces[i] = faceValues[i].coerceIn(0f, 1f)
        }
        hasHull = hullPresent
        hullHealth = hullRatio.coerceIn(0f, 1f)
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val cx = w * 0.5f
        val cy = h * 0.5f
        // Reserve clear margins when outer face percentages are shown; otherwise fill compact box tightly
        val horizMargin = when {
            !showFaceLabels -> 8f * density
            hasShields && faceCount >= 3 -> 38f * density
            else -> 12f * density
        }
        val vertMargin = if (showFaceLabels) 22f * density else 8f * density
        val radius = min(cx - horizMargin, cy - vertMargin).coerceAtLeast(16f * density)
        arcBounds.set(cx - radius, cy - radius, cx + radius, cy + radius)

        // Draw shield faces: Face order per proto is Front, Back, Left, Right
        if (!hasShields || faceCount == 0) {
            canvas.drawArc(arcBounds, 0f, 360f, false, trackPaint)
        } else {
            when (faceCount) {
                1 -> {
                    drawShieldArc(canvas, -90f, 354f, faces[0])
                    if (showFaceLabels) {
                        drawFaceText(canvas, cx, cy - radius - 9f * density, faces[0], Paint.Align.CENTER)
                    }
                }
                2 -> {
                    // Front (top half) and Back (bottom half)
                    drawShieldArc(canvas, -172f, 164f, faces[0])
                    drawShieldArc(canvas, 8f, 164f, faces[1])
                    if (showFaceLabels) {
                        drawFaceText(canvas, cx, cy - radius - 9f * density, faces[0], Paint.Align.CENTER)
                        drawFaceText(canvas, cx, cy + radius + 16f * density, faces[1], Paint.Align.CENTER)
                    }
                }
                else -> {
                    // 4 quadrants: 0=Front (top), 1=Back (bottom), 2=Left, 3=Right
                    drawShieldArc(canvas, -130f, 80f, faces[0])
                    drawShieldArc(canvas, 50f, 80f, faces[1])
                    drawShieldArc(canvas, 140f, 80f, faces[2])
                    drawShieldArc(canvas, -40f, 80f, faces[3])

                    if (showFaceLabels) {
                        drawFaceText(canvas, cx, cy - radius - 9f * density, faces[0], Paint.Align.CENTER)
                        drawFaceText(canvas, cx, cy + radius + 16f * density, faces[1], Paint.Align.CENTER)
                        drawFaceText(canvas, cx - radius - 8f * density, cy + 4f * density, faces[2], Paint.Align.RIGHT)
                        drawFaceText(canvas, cx + radius + 8f * density, cy + 4f * density, faces[3], Paint.Align.LEFT)
                    }
                }
            }
        }

        // Draw stylized spacecraft silhouette in center
        val shipSize = radius * 0.58f
        shipPath.reset()
        shipPath.moveTo(cx, cy - shipSize) // Nose
        shipPath.lineTo(cx + shipSize * 0.22f, cy - shipSize * 0.25f)
        shipPath.lineTo(cx + shipSize * 0.85f, cy + shipSize * 0.35f) // Right wing
        shipPath.lineTo(cx + shipSize * 0.65f, cy + shipSize * 0.58f)
        shipPath.lineTo(cx + shipSize * 0.24f, cy + shipSize * 0.45f)
        shipPath.lineTo(cx + shipSize * 0.16f, cy + shipSize * 0.82f) // Right thruster
        shipPath.lineTo(cx - shipSize * 0.16f, cy + shipSize * 0.82f) // Left thruster
        shipPath.lineTo(cx - shipSize * 0.24f, cy + shipSize * 0.45f)
        shipPath.lineTo(cx - shipSize * 0.65f, cy + shipSize * 0.58f)
        shipPath.lineTo(cx - shipSize * 0.85f, cy + shipSize * 0.35f) // Left wing
        shipPath.lineTo(cx - shipSize * 0.22f, cy - shipSize * 0.25f)
        shipPath.close()

        val hullColor = if (hasHull) ratioToHullColor(hullHealth) else 0xFF4A6577.toInt()
        shipFillPaint.color = (hullColor and 0x00FFFFFF) or 0x33000000
        shipStrokePaint.color = hullColor
        canvas.drawPath(shipPath, shipFillPaint)
        canvas.drawPath(shipPath, shipStrokePaint)

        // Hull percentage text below ship nose
        hullTextPaint.color = hullColor
        val hullLabel = if (hasHull) "${(hullHealth * 100f).roundToInt()}%" else "---"
        canvas.drawText(hullLabel, cx, cy + 5f * density, hullTextPaint)
    }

    private fun drawShieldArc(canvas: Canvas, startAngle: Float, sweepAngle: Float, ratio: Float) {
        canvas.drawArc(arcBounds, startAngle, sweepAngle, false, trackPaint)
        if (ratio > 0.005f) {
            arcPaint.color = ratioToShieldColor(ratio)
            val fillSweep = sweepAngle * ratio
            val offset = (sweepAngle - fillSweep) * 0.5f
            canvas.drawArc(arcBounds, startAngle + offset, fillSweep, false, arcPaint)
        }
    }

    private fun drawFaceText(canvas: Canvas, x: Float, y: Float, ratio: Float, align: Paint.Align) {
        labelPaint.textAlign = align
        labelPaint.color = ratioToShieldColor(ratio)
        canvas.drawText("${(ratio * 100f).roundToInt()}%", x, y, labelPaint)
    }

    private fun ratioToShieldColor(ratio: Float): Int = when {
        ratio <= 0.25f -> 0xFFFF3B3B.toInt()
        ratio <= 0.55f -> 0xFFFF9E2C.toInt()
        else -> 0xFF38E0FF.toInt()
    }

    private fun ratioToHullColor(ratio: Float): Int = when {
        ratio <= 0.35f -> 0xFFFF3B3B.toInt()
        ratio <= 0.70f -> 0xFFFF9E2C.toInt()
        else -> 0xFF2CE68B.toInt()
    }
}
