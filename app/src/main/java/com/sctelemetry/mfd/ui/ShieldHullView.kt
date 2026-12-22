package com.sctelemetry.mfd.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.RectF
import android.graphics.Typeface
import android.util.AttributeSet
import android.view.View
import sc.game.telemetry.v1.Types.VehicleType
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Zero-allocation custom Canvas view displaying a vehicle's top-down hull silhouette
 * (from offline sc-fleet-atlas silhouettes with VehicleType vector fallbacks) and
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

    private var vehicleName = ""
    private var vehicleClassName = ""
    private var vehicleType = VehicleType.VEHICLE_TYPE_UNSPECIFIED
    private var silhouetteBitmap: Bitmap? = null
    private var lastTintColor = 0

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

    private val silhouettePaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
        alpha = 215
    }

    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.MONOSPACE
        textAlign = Paint.Align.CENTER
        textSize = 11f * density
        color = 0xFF9AC7DC.toInt()
    }

    private val hullTextBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xC8060B10.toInt()
        style = Paint.Style.FILL
    }

    private val hullTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        textAlign = Paint.Align.CENTER
        textSize = 13f * density
    }

    private val arcBounds = RectF()
    private val bitmapDest = RectF()
    private val hullBadgeRect = RectF()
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
        hullRatio: Float,
        vehicleName: String = this.vehicleName,
        vehicleClassName: String = this.vehicleClassName,
        vehicleType: VehicleType = this.vehicleType
    ) {
        val newCount = min(faceValues.size, 4)
        val identityChanged = this.vehicleName != vehicleName ||
            this.vehicleClassName != vehicleClassName ||
            this.vehicleType != vehicleType

        var changed = identityChanged ||
            hasShields != shieldsPresent ||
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

        if (identityChanged) {
            this.vehicleName = vehicleName
            this.vehicleClassName = vehicleClassName
            this.vehicleType = vehicleType
            val key = ShipSilhouetteRegistry.resolveKey(context, vehicleName, vehicleClassName)
            silhouetteBitmap = if (key != null) {
                ShipSilhouetteRegistry.getBitmapForKey(context, key)
            } else {
                null
            }
        }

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
                    drawShieldArc(canvas, -90f, 360f, faces[0])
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

        val hullColor = if (hasHull) ratioToHullColor(hullHealth) else 0xFF4A6577.toInt()
        val hasVehicleIdentity = vehicleName.isNotBlank() || vehicleClassName.isNotBlank()
        val bmp = silhouetteBitmap
        if (bmp != null && !bmp.isRecycled) {
            if (lastTintColor != hullColor) {
                lastTintColor = hullColor
                silhouettePaint.colorFilter = PorterDuffColorFilter(hullColor, PorterDuff.Mode.SRC_IN)
            }
            val halfSpan = radius * 0.72f
            bitmapDest.set(cx - halfSpan, cy - halfSpan, cx + halfSpan, cy + halfSpan)
            canvas.drawBitmap(bmp, null, bitmapDest, silhouettePaint)
        } else if (hasVehicleIdentity) {
            // Only draw the VehicleType vector fallback when we know the ship's name/class and it isn't in the bundle
            drawFallbackSilhouette(canvas, cx, cy, radius * 0.58f, hullColor)
        }

        // Hull percentage readout with subtle dark pill backing for contrast over bright silhouettes
        val hullLabel = if (hasHull) "${(hullHealth * 100f).roundToInt()}%" else "---"
        val textHalfW = hullTextPaint.measureText(hullLabel) * 0.5f + 4f * density
        hullBadgeRect.set(
            cx - textHalfW,
            cy - 8.5f * density,
            cx + textHalfW,
            cy + 8.5f * density
        )
        canvas.drawRoundRect(hullBadgeRect, 3f * density, 3f * density, hullTextBgPaint)

        hullTextPaint.color = hullColor
        canvas.drawText(hullLabel, cx, cy + 4.5f * density, hullTextPaint)
    }

    private fun drawFallbackSilhouette(canvas: Canvas, cx: Float, cy: Float, size: Float, hullColor: Int) {
        shipFillPaint.color = (hullColor and 0x00FFFFFF) or 0x33000000
        shipStrokePaint.color = hullColor
        shipPath.reset()

        when (vehicleType) {
            VehicleType.VEHICLE_TYPE_GROUND -> {
                // Top-down armored rover body + 6 wheel pods
                val bw = size * 0.48f
                val bh = size * 0.86f
                shipPath.addRoundRect(cx - bw, cy - bh, cx + bw, cy + bh, size * 0.16f, size * 0.16f, Path.Direction.CW)
                val ww = size * 0.16f
                val wh = size * 0.22f
                val wyPositions = floatArrayOf(-0.56f, 0.0f, 0.56f)
                for (wy in wyPositions) {
                    val y = cy + size * wy
                    shipPath.addRect(cx - bw - ww, y - wh, cx - bw, y + wh, Path.Direction.CW)
                    shipPath.addRect(cx + bw, y - wh, cx + bw + ww, y + wh, Path.Direction.CW)
                }
            }
            VehicleType.VEHICLE_TYPE_GRAVLEV -> {
                // Sleek top-down twin-fork gravlev hoverbike
                shipPath.moveTo(cx - size * 0.34f, cy - size * 0.95f)
                shipPath.lineTo(cx - size * 0.12f, cy - size * 0.95f)
                shipPath.lineTo(cx - size * 0.10f, cy - size * 0.35f)
                shipPath.lineTo(cx + size * 0.10f, cy - size * 0.35f)
                shipPath.lineTo(cx + size * 0.12f, cy - size * 0.95f)
                shipPath.lineTo(cx + size * 0.34f, cy - size * 0.95f)
                shipPath.lineTo(cx + size * 0.42f, cy + size * 0.20f)
                shipPath.lineTo(cx + size * 0.24f, cy + size * 0.90f)
                shipPath.lineTo(cx - size * 0.24f, cy + size * 0.90f)
                shipPath.lineTo(cx - size * 0.42f, cy + size * 0.20f)
                shipPath.close()
            }
            VehicleType.VEHICLE_TYPE_BOAT -> {
                // Tapered top-down marine craft
                shipPath.moveTo(cx, cy - size * 0.95f)
                shipPath.lineTo(cx + size * 0.42f, cy - size * 0.15f)
                shipPath.lineTo(cx + size * 0.36f, cy + size * 0.85f)
                shipPath.lineTo(cx - size * 0.36f, cy + size * 0.85f)
                shipPath.lineTo(cx - size * 0.42f, cy - size * 0.15f)
                shipPath.close()
            }
            else -> {
                // Stylized swept-wing spacecraft fallback
                shipPath.moveTo(cx, cy - size)
                shipPath.lineTo(cx + size * 0.22f, cy - size * 0.25f)
                shipPath.lineTo(cx + size * 0.85f, cy + size * 0.35f)
                shipPath.lineTo(cx + size * 0.65f, cy + size * 0.58f)
                shipPath.lineTo(cx + size * 0.24f, cy + size * 0.45f)
                shipPath.lineTo(cx + size * 0.16f, cy + size * 0.82f)
                shipPath.lineTo(cx - size * 0.16f, cy + size * 0.82f)
                shipPath.lineTo(cx - size * 0.24f, cy + size * 0.45f)
                shipPath.lineTo(cx - size * 0.65f, cy + size * 0.58f)
                shipPath.lineTo(cx - size * 0.85f, cy + size * 0.35f)
                shipPath.lineTo(cx - size * 0.22f, cy - size * 0.25f)
                shipPath.close()
            }
        }

        canvas.drawPath(shipPath, shipFillPaint)
        canvas.drawPath(shipPath, shipStrokePaint)
    }

    private fun drawShieldArc(canvas: Canvas, startAngle: Float, sweepAngle: Float, ratio: Float) {
        if (sweepAngle >= 360f) {
            canvas.drawOval(arcBounds, trackPaint)
        } else {
            canvas.drawArc(arcBounds, startAngle, sweepAngle, false, trackPaint)
        }
        if (ratio > 0.005f) {
            arcPaint.color = ratioToShieldColor(ratio)
            if (sweepAngle >= 360f && ratio >= 0.995f) {
                canvas.drawOval(arcBounds, arcPaint)
            } else {
                val fillSweep = sweepAngle * ratio
                val offset = (sweepAngle - fillSweep) * 0.5f
                canvas.drawArc(arcBounds, startAngle + offset, fillSweep, false, arcPaint)
            }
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
