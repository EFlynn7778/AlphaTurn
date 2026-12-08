import { resolveProfile } from '../engine/camEngine';
import { ProfileVertex, SegmentMotionType, StockConfig } from '../types/cam';

interface RawDxfSegment {
  z1: number;
  r1: number;
  z2: number;
  r2: number;
  type: SegmentMotionType;
  arcR: number;
  layer: string;
}

export interface DxfChainResult {
  side: 'OD' | 'ID';
  layer: string;
  vertices: ProfileVertex[];
  entityCount: number;
}

const INSUNITS_TO_MM: Record<number, { scale: number; label: string }> = {
  0: { scale: 1, label: 'unitless (assumed mm)' },
  1: { scale: 25.4, label: 'inches (scaled ×25.4 to mm)' },
  2: { scale: 304.8, label: 'feet (scaled ×304.8 to mm)' },
  4: { scale: 1, label: 'millimeters' },
  5: { scale: 10, label: 'centimeters (scaled ×10 to mm)' },
  6: { scale: 1000, label: 'meters (scaled ×1000 to mm)' },
};

/**
 * Parses an ASCII AutoCAD .dxf file (supporting $INSUNITS scaling, LINE, ARC, CIRCLE,
 * LWPOLYLINE, and legacy R12 POLYLINE/VERTEX chains) into chained OD/ID lathe contours.
 *
 * Coordinate convention:
 * - DXF X coordinate -> Lathe Axial Z (mm)
 * - DXF Y coordinate -> Lathe Radial R (mm), converted to Diameter X = |R| * 2
 */
export function parseDxfToProfileVertices(dxfContent: string): {
  vertices: ProfileVertex[];
  odVertices?: ProfileVertex[];
  idVertices?: ProfileVertex[];
  chains: DxfChainResult[];
  entityCount: number;
  detectedUnits: string;
  message: string;
} {
  const rawLines = dxfContent.split(/\r?\n/);
  const pairs: Array<{ code: number; value: string }> = [];

  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = parseInt(rawLines[i].trim(), 10);
    const value = rawLines[i + 1].trim();
    if (!isNaN(code)) {
      pairs.push({ code, value });
    }
  }

  // 1. Parse HEADER section for $INSUNITS
  let unitScale = 1;
  let detectedUnits = 'millimeters';
  for (let idx = 0; idx < pairs.length - 1; idx++) {
    if (pairs[idx].code === 9 && pairs[idx].value.toUpperCase() === '$INSUNITS') {
      const next = pairs[idx + 1];
      if (next && next.code === 70) {
        const uCode = parseInt(next.value, 10);
        const info = INSUNITS_TO_MM[uCode];
        if (info) {
          unitScale = info.scale;
          detectedUnits = info.label;
        }
      }
      break;
    }
    if (pairs[idx].code === 2 && pairs[idx].value.toUpperCase() === 'ENTITIES') {
      break;
    }
  }

  const segments: RawDxfSegment[] = [];
  let startIdx = 0;
  for (let idx = 0; idx < pairs.length - 1; idx++) {
    if (pairs[idx].code === 2 && pairs[idx].value.toUpperCase() === 'ENTITIES') {
      startIdx = idx + 1;
      break;
    }
  }

  const pushPolyPts = (
    polyPts: Array<{ z: number; r: number; bulge: number }>,
    layer: string,
    closed: boolean
  ) => {
    if (layer.includes('STOCK') || layer.includes('CENTER') || polyPts.length < 2) return;
    const count = closed ? polyPts.length : polyPts.length - 1;
    for (let k = 0; k < count; k++) {
      const a = polyPts[k];
      const b = polyPts[(k + 1) % polyPts.length];
      if (a.r < -1e-2 && b.r < -1e-2) continue;
      const r1 = Math.max(0, a.r);
      const r2 = Math.max(0, b.r);
      const chord = Math.hypot(b.z - a.z, r2 - r1);
      if (chord < 1e-3) continue;
      if (Math.abs(a.bulge) > 1e-4) {
        const theta = 4 * Math.atan(Math.abs(a.bulge));
        const sinHalf = Math.sin(theta * 0.5);
        const arcR = sinHalf > 1e-4 ? chord / (2 * sinHalf) : chord;
        segments.push({
          z1: a.z,
          r1,
          z2: b.z,
          r2,
          type: a.bulge > 0 ? 'CCW' : 'CW',
          arcR,
          layer,
        });
      } else {
        segments.push({
          z1: a.z,
          r1,
          z2: b.z,
          r2,
          type: 'LINE',
          arcR: 0,
          layer,
        });
      }
    }
  };

  let i = startIdx;
  while (i < pairs.length) {
    const p = pairs[i];
    const entType = p.code === 0 ? p.value.toUpperCase() : '';
    if (entType === 'ENDSEC') break;

    if (entType === 'LINE') {
      let x1 = 0;
      let y1 = 0;
      let x2 = 0;
      let y2 = 0;
      let layer = '0';
      i++;
      while (i < pairs.length && pairs[i].code !== 0) {
        const c = pairs[i].code;
        const v = pairs[i].value;
        if (c === 8) layer = v.toUpperCase();
        else if (c === 10) x1 = (parseFloat(v) || 0) * unitScale;
        else if (c === 20) y1 = (parseFloat(v) || 0) * unitScale;
        else if (c === 11) x2 = (parseFloat(v) || 0) * unitScale;
        else if (c === 21) y2 = (parseFloat(v) || 0) * unitScale;
        i++;
      }
      if (layer.includes('STOCK') || layer.includes('CENTER')) continue;
      if (Math.abs(y1) < 1e-4 && Math.abs(y2) < 1e-4) continue;
      if (y1 < -1e-3 && y2 < -1e-3) continue;

      const r1 = Math.max(0, y1);
      const r2 = Math.max(0, y2);
      if (Math.hypot(x2 - x1, r2 - r1) > 1e-3) {
        segments.push({ z1: x1, r1, z2: x2, r2, type: 'LINE', arcR: 0, layer });
      }
      continue;
    }

    if (entType === 'ARC') {
      let cx = 0;
      let cy = 0;
      let r = 0;
      let startAngDeg = 0;
      let endAngDeg = 0;
      let layer = '0';
      i++;
      while (i < pairs.length && pairs[i].code !== 0) {
        const c = pairs[i].code;
        const v = pairs[i].value;
        if (c === 8) layer = v.toUpperCase();
        else if (c === 10) cx = (parseFloat(v) || 0) * unitScale;
        else if (c === 20) cy = (parseFloat(v) || 0) * unitScale;
        else if (c === 40) r = (parseFloat(v) || 0) * unitScale;
        else if (c === 50) startAngDeg = parseFloat(v) || 0;
        else if (c === 51) endAngDeg = parseFloat(v) || 0;
        i++;
      }
      if (layer.includes('STOCK') || layer.includes('CENTER') || r <= 1e-3) continue;

      const a1 = (startAngDeg * Math.PI) / 180;
      const a2 = (endAngDeg * Math.PI) / 180;
      const z1 = cx + r * Math.cos(a1);
      const r1 = cy + r * Math.sin(a1);
      const z2 = cx + r * Math.cos(a2);
      const r2 = cy + r * Math.sin(a2);
      if (r1 < -1e-2 && r2 < -1e-2) continue;

      // DXF ARC is defined CCW from startAng (50) to endAng (51)
      segments.push({
        z1,
        r1: Math.max(0, r1),
        z2,
        r2: Math.max(0, r2),
        type: 'CCW',
        arcR: r,
        layer,
      });
      continue;
    }

    if (entType === 'CIRCLE') {
      let cx = 0;
      let cy = 0;
      let r = 0;
      let layer = '0';
      i++;
      while (i < pairs.length && pairs[i].code !== 0) {
        const c = pairs[i].code;
        const v = pairs[i].value;
        if (c === 8) layer = v.toUpperCase();
        else if (c === 10) cx = (parseFloat(v) || 0) * unitScale;
        else if (c === 20) cy = (parseFloat(v) || 0) * unitScale;
        else if (c === 40) r = (parseFloat(v) || 0) * unitScale;
        i++;
      }
      if (layer.includes('STOCK') || layer.includes('CENTER') || r <= 1e-3) continue;
      // Convert upper half of a centerline/above-axis CIRCLE (e.g. ball groove / sphere) into CCW semi-circle arc
      if (cy + r > 1e-2) {
        segments.push({
          z1: cx + r,
          r1: Math.max(0, cy),
          z2: cx - r,
          r2: Math.max(0, cy),
          type: 'CCW',
          arcR: r,
          layer,
        });
      }
      continue;
    }

    if (entType === 'LWPOLYLINE') {
      const polyPts: Array<{ z: number; r: number; bulge: number }> = [];
      let curZ: number | null = null;
      let curR = 0;
      let curBulge = 0;
      let flags = 0;
      let layer = '0';
      i++;
      while (i < pairs.length && pairs[i].code !== 0) {
        const c = pairs[i].code;
        const v = pairs[i].value;
        if (c === 8) layer = v.toUpperCase();
        else if (c === 70) flags = parseInt(v, 10) || 0;
        else if (c === 10) {
          if (curZ !== null) {
            polyPts.push({ z: curZ, r: curR, bulge: curBulge });
          }
          curZ = (parseFloat(v) || 0) * unitScale;
          curBulge = 0;
        } else if (c === 20) {
          curR = (parseFloat(v) || 0) * unitScale;
        } else if (c === 42) {
          curBulge = parseFloat(v) || 0;
        }
        i++;
      }
      if (curZ !== null) {
        polyPts.push({ z: curZ, r: curR, bulge: curBulge });
      }
      pushPolyPts(polyPts, layer, (flags & 1) !== 0);
      continue;
    }

    // Legacy AutoCAD R12 POLYLINE + VERTEX + SEQEND
    if (entType === 'POLYLINE') {
      let layer = '0';
      let flags = 0;
      i++;
      while (i < pairs.length && pairs[i].code !== 0) {
        if (pairs[i].code === 8) layer = pairs[i].value.toUpperCase();
        else if (pairs[i].code === 70) flags = parseInt(pairs[i].value, 10) || 0;
        i++;
      }
      const polyPts: Array<{ z: number; r: number; bulge: number }> = [];
      while (i < pairs.length) {
        const subType = pairs[i].code === 0 ? pairs[i].value.toUpperCase() : '';
        if (subType === 'SEQEND' || subType === 'ENDSEC') {
          i++;
          break;
        }
        if (subType === 'VERTEX') {
          let vz = 0;
          let vr = 0;
          let bulge = 0;
          i++;
          while (i < pairs.length && pairs[i].code !== 0) {
            const c = pairs[i].code;
            const v = pairs[i].value;
            if (c === 10) vz = (parseFloat(v) || 0) * unitScale;
            else if (c === 20) vr = (parseFloat(v) || 0) * unitScale;
            else if (c === 42) bulge = parseFloat(v) || 0;
            i++;
          }
          polyPts.push({ z: vz, r: vr, bulge });
        } else {
          i++;
        }
      }
      pushPolyPts(polyPts, layer, (flags & 1) !== 0);
      continue;
    }

    i++;
  }

  if (segments.length === 0) {
    return {
      vertices: [],
      chains: [],
      entityCount: 0,
      detectedUnits,
      message: 'No valid LINE, ARC, CIRCLE, LWPOLYLINE, or POLYLINE entities found in DXF.',
    };
  }

  const flipSegment = (s: RawDxfSegment): RawDxfSegment => ({
    z1: s.z2,
    r1: s.r2,
    z2: s.z1,
    r2: s.r1,
    type: s.type === 'CW' ? 'CCW' : s.type === 'CCW' ? 'CW' : 'LINE',
    arcR: s.arcR,
    layer: s.layer,
  });

  // Extract all connected open/closed chains (so OD + ID contours in one DXF are both preserved!)
  const used = new Set<number>();
  const chains: DxfChainResult[] = [];
  const tol = 0.5;

  while (used.size < segments.length) {
    // Pick unused segment with the highest Z endpoint as chain start
    let bestStartSeg = -1;
    let bestStartFlip = false;
    let maxZFound = -Infinity;

    for (let idx = 0; idx < segments.length; idx++) {
      if (used.has(idx)) continue;
      const seg = segments[idx];
      if (seg.z1 > maxZFound) {
        maxZFound = seg.z1;
        bestStartSeg = idx;
        bestStartFlip = false;
      }
      if (seg.z2 > maxZFound) {
        maxZFound = seg.z2;
        bestStartSeg = idx;
        bestStartFlip = true;
      }
    }
    if (bestStartSeg === -1) break;

    used.add(bestStartSeg);
    const orderedSegs: RawDxfSegment[] = [
      bestStartFlip ? flipSegment(segments[bestStartSeg]) : segments[bestStartSeg],
    ];

    // Extend forward from tail
    while (used.size < segments.length) {
      const tail = orderedSegs[orderedSegs.length - 1];
      let bestIdx = -1;
      let bestFlip = false;
      let bestDist = tol;

      for (let idx = 0; idx < segments.length; idx++) {
        if (used.has(idx)) continue;
        const cand = segments[idx];
        const d1 = Math.hypot(cand.z1 - tail.z2, cand.r1 - tail.r2);
        const d2 = Math.hypot(cand.z2 - tail.z2, cand.r2 - tail.r2);
        if (d1 < bestDist) {
          bestDist = d1;
          bestIdx = idx;
          bestFlip = false;
        }
        if (d2 < bestDist) {
          bestDist = d2;
          bestIdx = idx;
          bestFlip = true;
        }
      }
      if (bestIdx === -1) break;
      used.add(bestIdx);
      orderedSegs.push(bestFlip ? flipSegment(segments[bestIdx]) : segments[bestIdx]);
    }

    // Extend backward from head if the initial endpoint wasn't an open end
    while (used.size < segments.length) {
      const head = orderedSegs[0];
      let bestIdx = -1;
      let bestFlip = false;
      let bestDist = tol;

      for (let idx = 0; idx < segments.length; idx++) {
        if (used.has(idx)) continue;
        const cand = segments[idx];
        const d1 = Math.hypot(cand.z2 - head.z1, cand.r2 - head.r1);
        const d2 = Math.hypot(cand.z1 - head.z1, cand.r1 - head.r1);
        if (d1 < bestDist) {
          bestDist = d1;
          bestIdx = idx;
          bestFlip = false;
        }
        if (d2 < bestDist) {
          bestDist = d2;
          bestIdx = idx;
          bestFlip = true;
        }
      }
      if (bestIdx === -1) break;
      used.add(bestIdx);
      orderedSegs.unshift(bestFlip ? flipSegment(segments[bestIdx]) : segments[bestIdx]);
    }

    // Ensure chain runs right-to-left (highest Z first)
    if (orderedSegs[orderedSegs.length - 1].z2 > orderedSegs[0].z1 + 1e-3) {
      orderedSegs.reverse();
      for (let k = 0; k < orderedSegs.length; k++) {
        orderedSegs[k] = flipSegment(orderedSegs[k]);
      }
    }

    const verts: ProfileVertex[] = [
      {
        type: 'LINE',
        x: Number((orderedSegs[0].r1 * 2).toFixed(3)),
        z: Number(orderedSegs[0].z1.toFixed(3)),
        arcR: 0,
        corner: 'NONE',
        cr: 0,
      },
    ];
    for (const seg of orderedSegs) {
      verts.push({
        type: seg.type,
        x: Number((seg.r2 * 2).toFixed(3)),
        z: Number(seg.z2.toFixed(3)),
        arcR: Number(seg.arcR.toFixed(3)),
        corner: 'NONE',
        cr: 0,
      });
    }

    const primaryLayer = orderedSegs[0].layer || '0';
    const isIdLayer =
      primaryLayer.includes('ID') ||
      primaryLayer.includes('BORE') ||
      primaryLayer.includes('INNER');
    chains.push({
      side: isIdLayer ? 'ID' : 'OD',
      layer: primaryLayer,
      vertices: verts,
      entityCount: orderedSegs.length,
    });
  }

  // Classify chains if layers weren't explicitly named ID/OD and there are >= 2 chains:
  // smaller average radius chain is ID, larger average radius chain is OD.
  if (chains.length >= 2 && chains.every((c) => c.side === 'OD')) {
    const withAvg = chains.map((c) => ({
      c,
      avgR: c.vertices.reduce((s, v) => s + v.x * 0.5, 0) / Math.max(1, c.vertices.length),
    }));
    withAvg.sort((a, b) => b.avgR - a.avgR);
    withAvg[0].c.side = 'OD';
    for (let k = 1; k < withAvg.length; k++) {
      withAvg[k].c.side = 'ID';
    }
  }

  const odChain = chains.find((c) => c.side === 'OD') || chains[0];
  const idChain = chains.find((c) => c.side === 'ID');
  const totalEntities = chains.reduce((s, c) => s + c.entityCount, 0);

  return {
    vertices: odChain ? odChain.vertices : [],
    odVertices: odChain?.vertices,
    idVertices: idChain?.vertices,
    chains,
    entityCount: totalEntities,
    detectedUnits,
    message: `Imported ${totalEntities} entities across ${chains.length} contour chain(s) [${detectedUnits}].`,
  };
}

/**
 * Exports the current OD and ID lathe profiles (plus stock envelope & spindle axis)
 * as a clean AutoCAD R12 ASCII .dxf string.
 */
export function exportProfilesToDxf(
  odProfile: ProfileVertex[],
  idProfile: ProfileVertex[],
  stock: StockConfig
): string {
  const odResolved = resolveProfile(odProfile);
  const idResolved = resolveProfile(idProfile);

  const lines: string[] = [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$INSUNITS',
    '70',
    '4', // Millimeters
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
  ];

  const pushLineEntity = (
    layer: string,
    color: number,
    z1: number,
    r1: number,
    z2: number,
    r2: number
  ) => {
    lines.push(
      '0',
      'LINE',
      '8',
      layer,
      '62',
      String(color),
      '10',
      z1.toFixed(4),
      '20',
      r1.toFixed(4),
      '30',
      '0.0',
      '11',
      z2.toFixed(4),
      '21',
      r2.toFixed(4),
      '31',
      '0.0'
    );
  };

  const pushArcEntity = (
    layer: string,
    color: number,
    cz: number,
    cr: number,
    r: number,
    startAngleRad: number,
    endAngleRad: number,
    ccw: boolean
  ) => {
    let degStart = ((ccw ? startAngleRad : endAngleRad) * 180) / Math.PI;
    let degEnd = ((ccw ? endAngleRad : startAngleRad) * 180) / Math.PI;
    degStart = ((degStart % 360) + 360) % 360;
    degEnd = ((degEnd % 360) + 360) % 360;

    lines.push(
      '0',
      'ARC',
      '8',
      layer,
      '62',
      String(color),
      '10',
      cz.toFixed(4),
      '20',
      cr.toFixed(4),
      '30',
      '0.0',
      '40',
      r.toFixed(4),
      '50',
      degStart.toFixed(4),
      '51',
      degEnd.toFixed(4)
    );
  };

  // 1. Spindle Centerline
  pushLineEntity('CENTERLINE', 3, -stock.stickout - 15, 0, stock.faceAllow + 10, 0);

  // 2. Raw Stock Envelope
  const sr = stock.od * 0.5;
  const ir = stock.id * 0.5;
  pushLineEntity('STOCK', 8, -stock.stickout, sr, stock.faceAllow, sr);
  pushLineEntity('STOCK', 8, stock.faceAllow, sr, stock.faceAllow, ir);
  pushLineEntity('STOCK', 8, -stock.stickout, ir, -stock.stickout, sr);

  // 3. OD Contour Segments
  for (const seg of odResolved.segments) {
    if ((seg.type === 'CW' || seg.type === 'CCW') && seg.arc) {
      pushArcEntity(
        'OD_CONTOUR',
        1,
        seg.arc.cz,
        seg.arc.cr,
        seg.arc.r,
        seg.arc.startA,
        seg.arc.endA,
        seg.arc.ccw
      );
    } else {
      pushLineEntity('OD_CONTOUR', 1, seg.z1, seg.r1, seg.z2, seg.r2);
    }
  }

  // 4. ID Contour Segments
  for (const seg of idResolved.segments) {
    if ((seg.type === 'CW' || seg.type === 'CCW') && seg.arc) {
      pushArcEntity(
        'ID_CONTOUR',
        6,
        seg.arc.cz,
        seg.arc.cr,
        seg.arc.r,
        seg.arc.startA,
        seg.arc.endA,
        seg.arc.ccw
      );
    } else {
      pushLineEntity('ID_CONTOUR', 6, seg.z1, seg.r1, seg.z2, seg.r2);
    }
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n');
}
