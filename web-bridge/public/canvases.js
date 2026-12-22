(function (global) {
  'use strict';

  function fitCanvasToDisplaySize(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return { dpr, w: rect.width, h: rect.height };
  }

  /**
   * Horizontal compass heading tape matching Android CompassHeadingView:
   * Top digital heading + vertical center pointer line above numbers (no obscuring block).
   */
  class CompassHeadingCanvas {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.headingDeg = 0;
      this.hasValue = false;
    }

    setHeading(deg, present) {
      const norm = (((Number(deg) || 0) % 360) + 360) % 360;
      this.hasValue = Boolean(present);
      this.headingDeg = norm;
      this.draw();
    }

    draw() {
      const { dpr, w, h } = fitCanvasToDisplaySize(this.canvas);
      if (w <= 2 || h <= 2) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.scale(dpr, dpr);

      ctx.fillStyle = '#0A141D';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#1C3548';
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

      const cx = w * 0.5;
      const pxPerDeg = w / 120;
      const startDeg = Math.floor((this.headingDeg - 65) / 5) * 5;
      const endDeg = startDeg + 135;

      // Top digital readout + vertical center pointer above compass numbers
      const readout = this.hasValue
        ? `${String(Math.round(this.headingDeg) % 360).padStart(3, '0')}°`
        : '---°';
      ctx.fillStyle = '#38E0FF';
      ctx.font = '700 12px ui-monospace, "SF Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(readout, cx, 12.5);

      const pointerTop = 14.5;
      const pointerBottom = 19.5;
      ctx.strokeStyle = '#38E0FF';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx, pointerTop);
      ctx.lineTo(cx, pointerBottom);
      ctx.moveTo(cx - 3, pointerBottom - 2.5);
      ctx.lineTo(cx, pointerBottom);
      ctx.lineTo(cx + 3, pointerBottom - 2.5);
      ctx.stroke();

      const tickBottom = h - 2.5;
      const minorTop = h - 7;
      const majorTop = h - 10.5;
      const textY = majorTop - 2.5;

      ctx.font = '700 10.5px ui-monospace, "SF Mono", Consolas, monospace';
      for (let d = startDeg; d <= endDeg; d += 5) {
        const x = cx + (d - this.headingDeg) * pxPerDeg;
        if (x < 6 || x > w - 6) continue;
        const wrapped = ((d % 360) + 360) % 360;
        const isMajor = wrapped % 15 === 0;
        ctx.strokeStyle = isMajor ? '#38E0FF' : '#3A6A85';
        ctx.lineWidth = isMajor ? 1.6 : 1.2;
        ctx.beginPath();
        ctx.moveTo(x, isMajor ? majorTop : minorTop);
        ctx.lineTo(x, tickBottom);
        ctx.stroke();

        if (wrapped % 30 === 0) {
          let label;
          if (wrapped === 0) label = 'N';
          else if (wrapped === 90) label = 'E';
          else if (wrapped === 180) label = 'S';
          else if (wrapped === 270) label = 'W';
          else label = String(Math.floor(wrapped / 10)).padStart(2, '0');
          ctx.fillStyle = '#9AC7DC';
          ctx.fillText(label, x, textY);
        }
      }

      ctx.restore();
    }
  }

  function ratioToShieldColor(ratio) {
    if (ratio <= 0.25) return '#FF3B3B';
    if (ratio <= 0.55) return '#FF9E2C';
    return '#38E0FF';
  }

  function ratioToHullColor(ratio) {
    if (ratio <= 0.35) return '#FF3B3B';
    if (ratio <= 0.70) return '#FF9E2C';
    return '#2CE68B';
  }

  function hexWithAlpha(hex, alpha) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  /**
   * Top-down Ship Silhouette + 1/2/4-face Shield ring Canvas matching Android ShieldHullView:
   * - Full 360° seamless bubble shield for 1-face ships
   * - Blank center while vehicleName & vehicleClassName are both empty (during seat-entry animation)
   * - Dynamic hull-health tinting on offline 243-model sc-fleet-atlas silhouettes + VehicleType vector fallbacks
   */
  class ShieldHullCanvas {
    constructor(canvas, silhouetteRegistry, options = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.registry = silhouetteRegistry;
      this.showFaceLabels = options.showFaceLabels !== false;
      this.tintCanvas = document.createElement('canvas');
      this.tintCanvas.width = 192;
      this.tintCanvas.height = 192;
      this.tintCtx = this.tintCanvas.getContext('2d');

      this.state = {
        shieldsPresent: false,
        overallLevel: 0,
        faces: [],
        hullPresent: false,
        hullRatio: 1,
        vehicleName: '',
        vehicleClassName: '',
        vehicleType: 'VEHICLE_TYPE_UNSPECIFIED'
      };
      this.silhouetteKey = null;
    }

    updateState(next) {
      const identityChanged =
        this.state.vehicleName !== (next.vehicleName || '') ||
        this.state.vehicleClassName !== (next.vehicleClassName || '') ||
        this.state.vehicleType !== (next.vehicleType || 'VEHICLE_TYPE_UNSPECIFIED');

      this.state = {
        shieldsPresent: Boolean(next.shieldsPresent),
        overallLevel: Math.min(1, Math.max(0, Number(next.overallLevel) || 0)),
        faces: Array.isArray(next.faceValues)
          ? next.faceValues.slice(0, 4).map((v) => Math.min(1, Math.max(0, Number(v) || 0)))
          : [],
        hullPresent: Boolean(next.hullPresent),
        hullRatio: Math.min(1, Math.max(0, Number(next.hullRatio) || 0)),
        vehicleName: next.vehicleName || '',
        vehicleClassName: next.vehicleClassName || '',
        vehicleType: next.vehicleType || 'VEHICLE_TYPE_UNSPECIFIED'
      };

      if (identityChanged || !this.silhouetteKey) {
        this.silhouetteKey = this.registry.resolveKey(this.state.vehicleName, this.state.vehicleClassName);
      }
      this.draw();
    }

    refreshIdentity() {
      this.silhouetteKey = this.registry.resolveKey(this.state.vehicleName, this.state.vehicleClassName);
      this.draw();
    }

    draw() {
      const { dpr, w, h } = fitCanvasToDisplaySize(this.canvas);
      if (w <= 4 || h <= 4) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const cx = w * 0.5;
      const cy = h * 0.5;
      const s = this.state;
      const faceCount = s.faces.length;

      const horizMargin = !this.showFaceLabels ? 8 : (s.shieldsPresent && faceCount >= 3 ? 40 : 14);
      const vertMargin = this.showFaceLabels ? 22 : 8;
      const radius = Math.max(16, Math.min(cx - horizMargin, cy - vertMargin));
      const strokeW = this.showFaceLabels ? Math.max(7, Math.min(11, radius * 0.13)) : Math.max(6, radius * 0.16);

      const degToRad = (deg) => (deg * Math.PI) / 180;

      const drawShieldArc = (startDeg, sweepDeg, ratio) => {
        ctx.lineCap = 'butt';
        ctx.lineWidth = strokeW;

        // Track
        ctx.strokeStyle = '#142836';
        ctx.beginPath();
        if (sweepDeg >= 360) {
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        } else {
          ctx.arc(cx, cy, radius, degToRad(startDeg), degToRad(startDeg + sweepDeg));
        }
        ctx.stroke();

        // Active fill
        if (ratio > 0.005) {
          ctx.strokeStyle = ratioToShieldColor(ratio);
          ctx.beginPath();
          if (sweepDeg >= 360 && ratio >= 0.995) {
            ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          } else {
            const fillSweep = sweepDeg * ratio;
            const offset = (sweepDeg - fillSweep) * 0.5;
            ctx.arc(cx, cy, radius, degToRad(startDeg + offset), degToRad(startDeg + offset + fillSweep));
          }
          ctx.stroke();
        }
      };

      const drawFaceText = (x, y, ratio, align) => {
        ctx.font = '700 11.5px ui-monospace, "SF Mono", Consolas, monospace';
        ctx.textAlign = align;
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = ratioToShieldColor(ratio);
        ctx.fillText(`${Math.round(ratio * 100)}%`, x, y);
      };

      if (!s.shieldsPresent || faceCount === 0) {
        ctx.strokeStyle = '#142836';
        ctx.lineWidth = strokeW;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.stroke();
      } else if (faceCount === 1) {
        drawShieldArc(-90, 360, s.faces[0]);
        if (this.showFaceLabels) {
          drawFaceText(cx, cy - radius - 9, s.faces[0], 'center');
        }
      } else if (faceCount === 2) {
        drawShieldArc(-172, 164, s.faces[0]);
        drawShieldArc(8, 164, s.faces[1]);
        if (this.showFaceLabels) {
          drawFaceText(cx, cy - radius - 9, s.faces[0], 'center');
          drawFaceText(cx, cy + radius + 16, s.faces[1], 'center');
        }
      } else {
        // 4 quadrants: 0=Front (top), 1=Back (bottom), 2=Left, 3=Right
        drawShieldArc(-130, 80, s.faces[0]);
        drawShieldArc(50, 80, s.faces[1]);
        drawShieldArc(140, 80, s.faces[2]);
        drawShieldArc(-40, 80, s.faces[3]);
        if (this.showFaceLabels) {
          drawFaceText(cx, cy - radius - 9, s.faces[0], 'center');
          drawFaceText(cx, cy + radius + 16, s.faces[1], 'center');
          drawFaceText(cx - radius - 9, cy + 4, s.faces[2], 'right');
          drawFaceText(cx + radius + 9, cy + 4, s.faces[3], 'left');
        }
      }

      const hullColor = s.hullPresent ? ratioToHullColor(s.hullRatio) : '#4A6577';
      const hasVehicleIdentity = Boolean(s.vehicleName.trim() || s.vehicleClassName.trim());
      const img = this.silhouetteKey
        ? this.registry.getImageForKey(this.silhouetteKey, () => this.draw())
        : null;

      if (img) {
        const tCtx = this.tintCtx;
        tCtx.clearRect(0, 0, 192, 192);
        tCtx.globalCompositeOperation = 'source-over';
        tCtx.drawImage(img, 0, 0, 192, 192);
        tCtx.globalCompositeOperation = 'source-in';
        tCtx.fillStyle = hullColor;
        tCtx.fillRect(0, 0, 192, 192);
        tCtx.globalCompositeOperation = 'source-over';

        const halfSpan = radius * 0.72;
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.drawImage(this.tintCanvas, cx - halfSpan, cy - halfSpan, halfSpan * 2, halfSpan * 2);
        ctx.restore();
      } else if (hasVehicleIdentity) {
        this._drawFallbackSilhouette(ctx, cx, cy, radius * 0.58, hullColor, s.vehicleType);
      }

      // Hull percentage pill
      const hullLabel = s.hullPresent ? `${Math.round(s.hullRatio * 100)}%` : '---';
      ctx.font = '700 13px ui-monospace, "SF Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const textW = ctx.measureText(hullLabel).width;
      const badgeW = textW + 10;
      const badgeH = 18;
      ctx.fillStyle = 'rgba(6, 11, 16, 0.78)';
      this._roundRect(ctx, cx - badgeW * 0.5, cy - badgeH * 0.5, badgeW, badgeH, 3);
      ctx.fill();
      ctx.fillStyle = hullColor;
      ctx.fillText(hullLabel, cx, cy + 0.5);

      ctx.restore();
    }

    _roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }

    _drawFallbackSilhouette(ctx, cx, cy, size, hullColor, vehicleType) {
      ctx.fillStyle = hexWithAlpha(hullColor, 0.22);
      ctx.strokeStyle = hullColor;
      ctx.lineWidth = 1.8;

      if (vehicleType === 'VEHICLE_TYPE_GROUND') {
        const bw = size * 0.48;
        const bh = size * 0.86;
        this._roundRect(ctx, cx - bw, cy - bh, bw * 2, bh * 2, size * 0.16);
        ctx.fill();
        ctx.stroke();
        const ww = size * 0.16;
        const wh = size * 0.22;
        for (const wy of [-0.56, 0, 0.56]) {
          const y = cy + size * wy;
          ctx.fillRect(cx - bw - ww, y - wh, ww, wh * 2);
          ctx.strokeRect(cx - bw - ww, y - wh, ww, wh * 2);
          ctx.fillRect(cx + bw, y - wh, ww, wh * 2);
          ctx.strokeRect(cx + bw, y - wh, ww, wh * 2);
        }
        return;
      }

      ctx.beginPath();
      if (vehicleType === 'VEHICLE_TYPE_GRAVLEV') {
        ctx.moveTo(cx - size * 0.34, cy - size * 0.95);
        ctx.lineTo(cx - size * 0.12, cy - size * 0.95);
        ctx.lineTo(cx - size * 0.10, cy - size * 0.35);
        ctx.lineTo(cx + size * 0.10, cy - size * 0.35);
        ctx.lineTo(cx + size * 0.12, cy - size * 0.95);
        ctx.lineTo(cx + size * 0.34, cy - size * 0.95);
        ctx.lineTo(cx + size * 0.42, cy + size * 0.20);
        ctx.lineTo(cx + size * 0.24, cy + size * 0.90);
        ctx.lineTo(cx - size * 0.24, cy + size * 0.90);
        ctx.lineTo(cx - size * 0.42, cy + size * 0.20);
      } else if (vehicleType === 'VEHICLE_TYPE_BOAT') {
        ctx.moveTo(cx, cy - size * 0.95);
        ctx.lineTo(cx + size * 0.42, cy - size * 0.15);
        ctx.lineTo(cx + size * 0.36, cy + size * 0.85);
        ctx.lineTo(cx - size * 0.36, cy + size * 0.85);
        ctx.lineTo(cx - size * 0.42, cy - size * 0.15);
      } else {
        ctx.moveTo(cx, cy - size);
        ctx.lineTo(cx + size * 0.22, cy - size * 0.25);
        ctx.lineTo(cx + size * 0.85, cy + size * 0.35);
        ctx.lineTo(cx + size * 0.65, cy + size * 0.58);
        ctx.lineTo(cx + size * 0.24, cy + size * 0.45);
        ctx.lineTo(cx + size * 0.16, cy + size * 0.82);
        ctx.lineTo(cx - size * 0.16, cy + size * 0.82);
        ctx.lineTo(cx - size * 0.24, cy + size * 0.45);
        ctx.lineTo(cx - size * 0.65, cy + size * 0.58);
        ctx.lineTo(cx - size * 0.85, cy + size * 0.35);
        ctx.lineTo(cx - size * 0.22, cy - size * 0.25);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  global.MfdCanvases = {
    CompassHeadingCanvas,
    ShieldHullCanvas
  };
})(window);
