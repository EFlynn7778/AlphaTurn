import React, { useEffect, useRef } from 'react';
import { computeWorkholdingGeometry } from '../data/latheData';
import { resolveProfile } from '../engine/camEngine';
import { ProfileVertex, StockConfig, ToolpathSegment } from '../types/cam';
import { useTheme } from '../context/ThemeContext';
import { toolpathMoveColor } from '../utils/toolpathColors';
import { formatDisplayLen, lenUnitLabel, type UnitSystem } from '../utils/units';

interface ProfileCanvas2DProps {
  stock: StockConfig;
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  segments?: ToolpathSegment[];
  showToolpaths?: boolean;
  units?: UnitSystem;
}

export const ProfileCanvas2D: React.FC<ProfileCanvas2DProps> = ({
  stock,
  odProfile,
  idProfile,
  segments = [],
  showToolpaths = true,
  units = 'MM',
}) => {
  const { isLight } = useTheme();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(300, rect.width || 380);
      const h = 216;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(dpr, dpr);

      ctx.fillStyle = isLight ? '#dfe3ea' : '#141517';
      ctx.fillRect(0, 0, w, h);

      const wh = computeWorkholdingGeometry(stock);
      const zMin = wh.chuckFaceZ - 4;
      const zMax = stock.faceAllow + 12;
      const rMax = Math.max(stock.od * 0.5 + 14, 24);
      const padL = 26;
      const padR = 16;
      const padT = 18;
      const padB = 22;
      const scaleZ = (w - padL - padR) / Math.max(20, zMax - zMin);
      const scaleR = (h - padT - padB) / Math.max(20, rMax * 2);
      const sc = Math.min(scaleZ, scaleR);

      const centerY = padT + (h - padT - padB) * 0.5;
      const toPx = (z: number, r: number): [number, number] => [
        padL + (z - zMin) * sc,
        centerY - r * sc,
      ];

      // Background Grid
      ctx.strokeStyle = isLight ? '#c8cfd9' : '#1f2127';
      ctx.lineWidth = 1;
      for (let z = Math.ceil(zMin / 10) * 10; z <= zMax; z += 10) {
        const [px] = toPx(z, 0);
        ctx.beginPath();
        ctx.moveTo(px, padT);
        ctx.lineTo(px, h - padB);
        ctx.stroke();
      }
      for (let r = 10; r <= rMax; r += 10) {
        const [, pyUp] = toPx(0, r);
        const [, pyDn] = toPx(0, -r);
        ctx.beginPath();
        ctx.moveTo(padL, pyUp);
        ctx.lineTo(w - padR, pyUp);
        ctx.moveTo(padL, pyDn);
        ctx.lineTo(w - padR, pyDn);
        ctx.stroke();
      }

      // Z0 Datum
      const [pz0] = toPx(0, 0);
      ctx.strokeStyle = isLight ? '#687285' : '#52555e';
      ctx.beginPath();
      ctx.moveTo(pz0, 8);
      ctx.lineTo(pz0, h - padB);
      ctx.stroke();

      // Symmetric Stock Envelope (upper and lower around centerline)
      const [sx1, syTop] = toPx(wh.barBackZ, stock.od * 0.5);
      const [sx2, syBot] = toPx(stock.faceAllow, -stock.od * 0.5);
      ctx.fillStyle = isLight ? 'rgba(73, 81, 96, 0.08)' : 'rgba(161, 161, 170, 0.06)';
      ctx.strokeStyle = isLight ? 'rgba(73, 81, 96, 0.42)' : 'rgba(161, 161, 170, 0.32)';
      ctx.setLineDash([4, 3]);
      ctx.fillRect(sx1, syTop, sx2 - sx1, syBot - syTop);
      ctx.strokeRect(sx1, syTop, sx2 - sx1, syBot - syTop);
      ctx.setLineDash([]);

      // Stepped / Soft-Bored Chuck Jaw Silhouettes (Upper + Mirrored Lower)
      if (wh.jawPolygon2D.length >= 3) {
        for (const sign of [1, -1]) {
          ctx.fillStyle = isLight
            ? sign === 1
              ? '#9ba4b5'
              : '#b0b8c7'
            : sign === 1
            ? '#383b44'
            : '#2e3139';
          ctx.strokeStyle = isLight ? '#555e70' : '#8b909a';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          wh.jawPolygon2D.forEach((pt, idx) => {
            const [jx, jy] = toPx(pt.z, pt.r * sign);
            if (idx === 0) ctx.moveTo(jx, jy);
            else ctx.lineTo(jx, jy);
          });
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }

        // Highlight active locating step shoulder on upper jaw
        const [shX, shY] = toPx(wh.shoulderZ, wh.gripR);
        const [, shBotY] = toPx(wh.shoulderZ, Math.max(0, wh.gripR - 6));
        const [landEndX] = toPx(wh.clampLandEndZ, wh.gripR);
        ctx.strokeStyle = isLight ? '#d97706' : '#f59e0b';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(shX, shBotY);
        ctx.lineTo(shX, shY);
        ctx.lineTo(landEndX, shY);
        ctx.stroke();
      }

      const od = resolveProfile(odProfile).poly;
      const id = resolveProfile(idProfile).poly;

      // Cross-Section Solid Fill & 45° ANSI Section Hatching
      if (od.length >= 2) {
        const lowerWall =
          id.length >= 2
            ? [...id].reverse()
            : [
                { z: od[od.length - 1].z, r: 0 },
                { z: od[0].z, r: 0 },
              ];

        for (const sign of [1, -1]) {
          const polyPts = [...od, ...lowerWall].map((p) => toPx(p.z, p.r * sign));
          ctx.save();
          ctx.beginPath();
          polyPts.forEach(([px, py], i) => {
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.closePath();
          ctx.fillStyle = isLight
            ? sign === 1
              ? 'rgba(3, 105, 161, 0.16)'
              : 'rgba(3, 105, 161, 0.10)'
            : sign === 1
            ? 'rgba(56, 189, 248, 0.14)'
            : 'rgba(56, 189, 248, 0.08)';
          ctx.fill();
          ctx.clip();

          ctx.strokeStyle = isLight
            ? sign === 1
              ? 'rgba(3, 105, 161, 0.30)'
              : 'rgba(3, 105, 161, 0.20)'
            : sign === 1
            ? 'rgba(56, 189, 248, 0.24)'
            : 'rgba(56, 189, 248, 0.16)';
          ctx.lineWidth = 1;
          for (let d = -h; d < w + h; d += 7) {
            ctx.beginPath();
            if (sign === 1) {
              ctx.moveTo(d, 0);
              ctx.lineTo(d - h, h);
            } else {
              ctx.moveTo(d, 0);
              ctx.lineTo(d + h, h);
            }
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      // Spindle Centerline (dash-dot)
      const [, py0] = toPx(0, 0);
      ctx.strokeStyle = isLight ? '#646e80' : '#525866';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([10, 4, 2, 4]);
      ctx.beginPath();
      ctx.moveTo(8, py0);
      ctx.lineTo(w - 8, py0);
      ctx.stroke();
      ctx.setLineDash([]);

      // Optional 2D Toolpath Preview (Upper turning side)
      if (showToolpaths && segments.length > 0) {
        ctx.lineWidth = 0.85;
        segments.forEach((seg) => {
          ctx.strokeStyle = toolpathMoveColor(seg.type, isLight);
          ctx.globalAlpha = seg.type === 'RAPID' ? 0.4 : 0.8;
          ctx.beginPath();
          const [x1, y1] = toPx(seg.from.z, seg.from.x * 0.5);
          const [x2, y2] = toPx(seg.to.z, seg.to.x * 0.5);
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        });
        ctx.globalAlpha = 1;
      }

      // OD Profile Curve (Upper programming + Mirrored Lower silhouette)
      if (od.length > 0) {
        ctx.strokeStyle = isLight ? 'rgba(29, 78, 216, 0.72)' : 'rgba(96, 165, 250, 0.68)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        od.forEach((p, i) => {
          const [px, py] = toPx(p.z, -p.r);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();

        ctx.strokeStyle = isLight ? '#15803d' : '#22c55e';
        ctx.lineWidth = 2;
        ctx.beginPath();
        od.forEach((p, i) => {
          const [px, py] = toPx(p.z, p.r);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();

        // Vertex Control Handles
        ctx.fillStyle = isLight ? '#d97706' : '#f59e0b';
        odProfile.forEach((v) => {
          const [px, py] = toPx(v.z, v.x * 0.5);
          ctx.beginPath();
          ctx.arc(px, py, 2.8, 0, Math.PI * 2);
          ctx.fill();
        });
      }

      // ID Profile Curve (Upper + Mirrored Lower)
      if (id.length > 0) {
        for (const sign of [-1, 1]) {
          ctx.strokeStyle = isLight
            ? sign === 1
              ? '#c2410c'
              : 'rgba(194, 65, 12, 0.62)'
            : sign === 1
            ? '#fb923c'
            : 'rgba(251, 146, 60, 0.58)';
          ctx.lineWidth = sign === 1 ? 2 : 1.4;
          ctx.beginPath();
          id.forEach((p, i) => {
            const [px, py] = toPx(p.z, p.r * sign);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.stroke();
        }

        ctx.fillStyle = isLight ? '#c2410c' : '#fb923c';
        idProfile.forEach((v) => {
          const [px, py] = toPx(v.z, v.x * 0.5);
          ctx.beginPath();
          ctx.arc(px, py, 2.3, 0, Math.PI * 2);
          ctx.fill();
        });
      }

      // Axis & Print Callouts
      ctx.fillStyle = isLight ? '#495160' : '#a1a1aa';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillText('Z0', pz0 - 6, h - 6);
      ctx.fillText('+Z', w - 22, py0 - 5);
      ctx.fillText(`CHUCK -${formatDisplayLen(stock.stickout, units)}`, sx1 + 2, h - 6);
      ctx.fillStyle = isLight ? '#0369a1' : '#38bdf8';
      ctx.fillText(`2D SECTION (Ø${formatDisplayLen(stock.od, units)}${lenUnitLabel(units)} Bar)`, 8, 12);
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [stock, odProfile, idProfile, segments, showToolpaths, isLight, units]);

  return (
    <div className="bg-tc-s1 border border-tc-b2 rounded-md overflow-hidden">
      <canvas ref={canvasRef} className="w-full h-[216px] block" />
    </div>
  );
};
