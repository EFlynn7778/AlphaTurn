import React, { useId } from 'react';
import {
  computeToolBackClearance,
  describeRearTurretToolSetup,
  doesExternalToolMirrorZ,
  doesIdToolBackBore,
  INSERT_POINT_ANGLES,
} from '../data/presets';
import { IsoTool } from '../types/cam';
import { computeTool2DGeometry, Vec2D } from '../utils/toolGeometry';
import { formatDisplayLen, lenUnitLabel, toDisplayLen } from '../utils/units';
import { useTheme } from '../context/ThemeContext';

interface ToolIsoDiagramProps {
  tool: IsoTool;
  units?: 'MM' | 'INCH';
  turret?: 'REAR' | 'FRONT';
  large?: boolean;
}

export const ToolIsoDiagram: React.FC<ToolIsoDiagramProps> = ({
  tool,
  units = 'MM',
  turret = 'REAR',
  large = false,
}) => {
  const { isLight } = useTheme();
  const clipId = useId();
  const isInternal = tool.category === 'ID_BORE';
  const isFaceGroove = tool.category === 'FACE_GROOVE';
  const isDrill = tool.category === 'DRILL' || tool.shape === 'DR';
  const hand = tool.hand || (isDrill ? 'N' : 'R');
  const isLeftHand = hand === 'L' && !isFaceGroove;
  const isNeutral = hand === 'N';

  const extMirrorsZ = doesExternalToolMirrorZ(tool, turret);
  const idBackBore = doesIdToolBackBore(tool, turret);
  const setupInfo = describeRearTurretToolSetup(tool, turret);
  const isPocketHiddenFromOperator = !isDrill && setupInfo.mounting === 'INVERTED';

  const drillLengthMm = tool.drillLength ?? Math.max(58, (tool.ic || 14) * 4.2);
  const effShankMm = tool.holderGeometry?.shankSizeMm ?? tool.shank;
  // ID boring bars ALWAYS clamp in +Z into the rear turret; external tools mirror Z per SO(3)
  const tx = isDrill
    ? 36
    : isFaceGroove
    ? 88
    : isInternal
    ? idBackBore
      ? 68
      : 54
    : extMirrorsZ
    ? 152
    : isNeutral
    ? 104
    : 82;
  const ty = isDrill ? 68 : isInternal ? 38 : isFaceGroove && isLeftHand ? 76 : 104;
  const scale = isDrill
    ? Math.min(1.35, 152 / (drillLengthMm + 48))
    : isInternal
    ? 1.25
    : 1.3;

  const geom = computeTool2DGeometry(tool, scale, turret);
  const psi = computeToolBackClearance(tool);
  const handLabel = isDrill
    ? 'AXIAL'
    : hand === 'L'
    ? 'LH'
    : hand === 'N'
    ? 'Neutral'
    : 'RH';

  const toSvgPoints = (pts: Vec2D[]) =>
    pts.map((pt) => `${(tx + pt.z).toFixed(1)},${(ty - pt.r).toFixed(1)}`).join(' ');

  const insertFill =
    tool.grade === 'H13A' ? '#d4d4d8' : tool.grade === 'CBN7015' ? '#38bdf8' : '#eab308';

  const holderModeNote =
    tool.holderGeometry?.mode === 'CUSTOM_POLYGON'
      ? ' · Custom'
      : tool.holderGeometry
      ? ' · Param'
      : '';

  return (
    <div className="bg-tc-s1 border border-tc-b2 rounded-md p-2.5">
      <svg
        width="100%"
        height={large ? undefined : 136}
        viewBox="0 0 360 136"
        className={`block select-none ${large ? 'h-auto' : ''}`}
        aria-label={`ISO Tool Geometry Diagram for ${tool.holder}`}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x="8" y="4" width="184" height="128" rx="2" />
          </clipPath>
        </defs>

        <g clipPath={`url(#${clipId})`}>
          {/* Reference Workpiece Surface & Z/X Datum Lines */}
          <line
            x1="12"
            y1={ty}
            x2="192"
            y2={ty}
            stroke={isLight ? '#7a8496' : '#3f424a'}
            strokeWidth="1"
            strokeDasharray="4 3"
          />
          <line
            x1={tx}
            y1="10"
            x2={tx}
            y2="126"
            stroke={isLight ? '#a0aab8' : '#2a2c32'}
            strokeWidth="1"
            strokeDasharray="2 2"
          />

          {/* Workpiece Cut Envelope Shading */}
          {isInternal ? (
            <rect
              x="14"
              y="10"
              width="176"
              height={Math.max(4, ty - 10)}
              fill={isLight ? '#b8c0ce' : '#272930'}
              fillOpacity={isLight ? '0.42' : '0.45'}
            />
          ) : (
            <rect
              x="14"
              y={ty}
              width="176"
              height={Math.max(4, 126 - ty)}
              fill={isLight ? '#b8c0ce' : '#272930'}
              fillOpacity={isLight ? '0.42' : '0.45'}
            />
          )}

          {/* Turret & Mounting Badge inside SVG */}
          <rect
            x="14"
            y={isInternal ? 111 : 9}
            width="108"
            height="14"
            rx="2"
            fill={isLight ? '#eaedf2' : '#18191c'}
            fillOpacity="0.92"
            stroke={setupInfo.mCode === 'M04' ? (isLight ? '#d97706' : '#f59e0b') : isLight ? '#aeb6c4' : '#2e3036'}
            strokeWidth="0.9"
          />
          <text
            x="18"
            y={isInternal ? 120.5 : 18.5}
            fill={setupInfo.mCode === 'M04' ? (isLight ? '#b45309' : '#fbbf24') : isLight ? '#0369a1' : '#38bdf8'}
            fontSize="7.8"
            fontFamily="JetBrains Mono, monospace"
            fontWeight="600"
          >
            {turret === 'REAR' ? 'REAR' : 'FRONT'} · {setupInfo.shortBadge}
          </text>

          <text
            x="16"
            y={isInternal ? 22 : 123}
            fill={isLight ? '#555e70' : '#71717a'}
            fontSize="8.5"
            fontFamily="JetBrains Mono, monospace"
          >
            {isInternal
              ? 'UPPER ID BORE WALL (-Z ← → +Z)'
              : isDrill
              ? 'AXIAL CENTERLINE (-Z ← → +Z)'
              : isFaceGroove
              ? 'FACE GROOVE (+Z ← → -Z)'
              : 'WORKPIECE OD SURFACE (-Z ← → +Z)'}
          </text>

          {/* 1. Steel Tool Holder Shank & Sculpted Pocket */}
          <polygon
            points={toSvgPoints(geom.holderPolygon)}
            fill="#2b2d33"
            stroke={tool.holderGeometry ? '#38bdf8' : '#686b73'}
            strokeWidth="1.4"
            strokeLinejoin="round"
          />

          {/* 2. Carbide Under-Shim */}
          {geom.shimPolygon && (
            <polygon
              points={toSvgPoints(geom.shimPolygon)}
              fill="#18191c"
              stroke="#52555e"
              strokeWidth="1"
              strokeDasharray={isPocketHiddenFromOperator ? '2.5 1.5' : undefined}
            />
          )}

          {/* 3. Indexable Carbide Insert(s) */}
          <polygon
            points={toSvgPoints(geom.insertPolygon)}
            fill={insertFill}
            fillOpacity={isPocketHiddenFromOperator ? 0.88 : 1}
            stroke="#fef08a"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          {geom.extraInsertPolygons?.map((poly, idx) => (
            <polygon
              key={idx}
              points={toSvgPoints(poly)}
              fill={insertFill}
              stroke="#fef08a"
              strokeWidth="1.25"
              strokeLinejoin="round"
            />
          ))}

          {/* 4. Center Torx / Locking Screw(s) (dashed hidden-line when mounted inverted face-down) */}
          {geom.screwCenter && geom.screwRadius && (
            <g opacity={isPocketHiddenFromOperator ? 0.72 : 1}>
              <circle
                cx={tx + geom.screwCenter.z}
                cy={ty - geom.screwCenter.r}
                r={geom.screwRadius}
                fill="#18191c"
                stroke="#a1a1aa"
                strokeWidth="1"
                strokeDasharray={isPocketHiddenFromOperator ? '2 1.5' : undefined}
              />
              <circle
                cx={tx + geom.screwCenter.z}
                cy={ty - geom.screwCenter.r}
                r={geom.screwRadius * 0.42}
                fill="#52555e"
              />
            </g>
          )}
          {geom.screwRadius &&
            geom.extraScrewCenters?.map((sc, idx) => (
              <g key={`es_${idx}`}>
                <circle
                  cx={tx + sc.z}
                  cy={ty - sc.r}
                  r={geom.screwRadius}
                  fill="#18191c"
                  stroke="#a1a1aa"
                  strokeWidth="1"
                />
                <circle
                  cx={tx + sc.z}
                  cy={ty - sc.r}
                  r={geom.screwRadius! * 0.42}
                  fill="#52555e"
                />
              </g>
            ))}

          {/* 6. Imaginary Tool Nose Point (Fanuc T1..T9) */}
          <circle cx={tx} cy={ty} r="3.2" fill="#22c55e" stroke="#ffffff" strokeWidth="1" />
        </g>

        {/* Technical Readout Panel on Right */}
        <rect
          x="196"
          y="10"
          width="154"
          height="116"
          rx="3"
          fill={isLight ? '#d8dde5' : '#18191c'}
          stroke={isLight ? '#b8c0ce' : '#26282e'}
        />
        <text
          x="204"
          y="25"
          fill={isLight ? '#b45309' : '#f59e0b'}
          fontSize="10.2"
          fontFamily="JetBrains Mono, monospace"
          fontWeight="700"
        >
          {tool.holder}
        </text>
        <text
          x="204"
          y="39"
          fill={isLight ? '#171a20' : '#e4e4e7'}
          fontSize="9.6"
          fontFamily="JetBrains Mono, monospace"
        >
          {tool.insert}
        </text>
        <text
          x="204"
          y="53"
          fill={isLight ? '#495160' : '#a1a1aa'}
          fontSize="9"
          fontFamily="JetBrains Mono, monospace"
        >
          Nose: T{tool.tip} · R{toDisplayLen(tool.nr, units).toFixed(units === 'INCH' ? 4 : 2)}
          {lenUnitLabel(units)}
        </text>
        <text
          x="204"
          y="67"
          fill={isLight ? '#495160' : '#a1a1aa'}
          fontSize="9"
          fontFamily="JetBrains Mono, monospace"
        >
          {isDrill && (tool.drillType === 'U_DRILL' || tool.shape === 'W')
            ? `Point: ${tool.uDrillPointAngleDeg ?? 140}° · W-Trigon (2×)`
            : isDrill && tool.drillType === 'TAP'
            ? `Pitch: ${formatDisplayLen(tool.tapPitchMm ?? 1.5, units)}${lenUnitLabel(units)} · Pilot Ø${formatDisplayLen(Math.max(1, tool.ic - (tool.tapPitchMm ?? 1.5)), units)}${lenUnitLabel(units)}`
            : `κr: ${tool.kr}° · εr: ${INSERT_POINT_ANGLES[tool.shape] || 60}° · ψ: ${psi.toFixed(0)}°`}
        </text>
        <text
          x="204"
          y="81"
          fill={isLight ? '#0369a1' : '#38bdf8'}
          fontSize="8.9"
          fontFamily="JetBrains Mono, monospace"
        >
          Hand: {handLabel} · {tool.grade}
        </text>
        <text
          x="204"
          y="95"
          fill={setupInfo.mCode === 'M04' ? (isLight ? '#b45309' : '#fbbf24') : isLight ? '#047857' : '#34d399'}
          fontSize="8.8"
          fontFamily="JetBrains Mono, monospace"
          fontWeight="600"
        >
          Mount: {setupInfo.shortBadge} ({setupInfo.mCode === 'M03' ? 'CW' : 'CCW'})
        </text>
        <text
          x="204"
          y="110"
          fill={isLight ? '#5e6777' : '#71717a'}
          fontSize="8.6"
          fontFamily="JetBrains Mono, monospace"
        >
          {isDrill
            ? `Ø${toDisplayLen(tool.ic, units).toFixed(units === 'INCH' ? 3 : 1)} × L${toDisplayLen(drillLengthMm, units).toFixed(units === 'INCH' ? 2 : 1)}${lenUnitLabel(units)}${holderModeNote}`
            : `Shank: ${toDisplayLen(effShankMm, units).toFixed(units === 'INCH' ? 3 : 0)} · IC: ${toDisplayLen(tool.ic, units).toFixed(units === 'INCH' ? 3 : 1)}${lenUnitLabel(units)}${holderModeNote}`}
        </text>
      </svg>
    </div>
  );
};
