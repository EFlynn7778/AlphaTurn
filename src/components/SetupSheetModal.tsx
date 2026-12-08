import React, { useRef, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  CheckCircle2,
  Download,
  FileDown,
  FileSpreadsheet,
  Loader2,
  Printer,
  Table2,
  ShieldAlert,
  X,
} from 'lucide-react';
import { DEFAULT_WORKHOLDING_LIBRARY, getWorkMaterial, BLOCK_COLORS } from '../data/latheData';
import { describeRearTurretToolSetup, resolveRequiredSpindleDir } from '../data/presets';
import { resolveProfile } from '../engine/camEngine';
import {
  CamOperation,
  CamWarning,
  IsoTool,
  PostConfig,
  ProfileVertex,
  StockConfig,
  ToolpathSegment,
} from '../types/cam';
import { resolveOpToolStation } from '../utils/toolStation';
import {
  cssUnitLabel,
  feedUnitLabel,
  formatDisplayLen,
  lenUnitLabel,
  toDisplayCss,
  toDisplayFeed,
} from '../utils/units';
import { useTheme } from '../context/ThemeContext';

interface SetupSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  partName: string;
  stock: StockConfig;
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  tools: IsoTool[];
  operations: CamOperation[];
  segments: ToolpathSegment[];
  warnings: CamWarning[];
  postConfig: PostConfig;
  totalDurationSec: number;
  timeCalibrationFactor?: number;
}

export const SetupSheetModal: React.FC<SetupSheetModalProps> = ({
  isOpen,
  onClose,
  partName,
  stock,
  odProfile,
  idProfile,
  tools,
  operations,
  segments,
  warnings,
  postConfig,
  totalDurationSec,
  timeCalibrationFactor = 1,
}) => {
  const { isLight } = useTheme();
  const diagramSvgRef = useRef<SVGSVGElement | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  if (!isOpen) return null;

  const units = postConfig.units || 'MM';
  const turretArch = postConfig.turret || 'REAR';
  const turretLabel =
    turretArch === 'REAR'
      ? 'Slant-Bed Rear Turret (+X)'
      : 'Conventional Front Turret (-X)';
  const uLen = lenUnitLabel(units);
  const uFeed = feedUnitLabel(units);
  const uCss = cssUnitLabel(units);
  const calibrationLabel =
    timeCalibrationFactor === 1 ? '' : ` (calibrated ${timeCalibrationFactor.toFixed(3)}x)`;
  const ldRatio = stock.stickout / Math.max(1, stock.od);
  const tailstockLabel = stock.useTailstock
    ? `Live Center Engaged (L:D = ${ldRatio.toFixed(1)}:1)`
    : `Unsupported (L:D = ${ldRatio.toFixed(1)}:1)`;

  const material = getWorkMaterial(stock.materialId);
  const chuck =
    DEFAULT_WORKHOLDING_LIBRARY.find((c) => c.id === stock.chuckId) ||
    DEFAULT_WORKHOLDING_LIBRARY[0];
  const resolvedOd = resolveProfile(odProfile).poly;
  const resolvedId = resolveProfile(idProfile).poly;

  const enabledOps = operations.filter((op) => op.enabled);

  // Build unique active turret station slots from enabled operations (honoring per-op manual station/offset)
  const slotMap = new Map<
    string,
    { tool: IsoTool; station: number; offset: number; tNum: string; offNum: string; tCode: string }
  >();
  enabledOps.forEach((op) => {
    if (op.type === 'MACHINE_FN') return;
    const tool = tools.find((t) => t.id === op.toolId);
    if (!tool) return;
    const st = resolveOpToolStation(op, tool, postConfig.tDigits);
    const key = `${tool.id}::${st.station}::${st.offset}`;
    if (!slotMap.has(key)) {
      slotMap.set(key, {
        tool,
        station: st.station,
        offset: st.offset,
        tNum: st.tNum,
        offNum: st.offNum,
        tCode: st.tCode,
      });
    }
  });
  const usedStationSlots = Array.from(slotMap.values()).sort(
    (a, b) => a.station - b.station || a.offset - b.offset
  );

  // Compute per-operation time metrics
  const opMetrics = enabledOps.map((op, idx) => {
    const opSegs = segments.filter((s) => s.opId === op.id);
    const timeSec = opSegs.reduce((acc, s) => acc + s.duration, 0) * timeCalibrationFactor;
    const tool = tools.find((t) => t.id === op.toolId);
    const resolvedStation = resolveOpToolStation(op, tool, postConfig.tDigits);
    const isCss =
      op.spindleMode !== 'RPM' &&
      op.type !== 'OD_THREAD' &&
      op.type !== 'ID_THREAD' &&
      op.type !== 'DRILL' &&
      op.type !== 'CENTER_DRILL' &&
      op.type !== 'TAP';
    const effSpindleDir =
      op.spindleDir && op.spindleDir !== 'AUTO'
        ? op.spindleDir
        : tool
        ? resolveRequiredSpindleDir(tool, turretArch)
        : 'CW';
    const mCode = effSpindleDir === 'CCW' ? 'M04' : 'M03';
    return {
      op,
      swatch: BLOCK_COLORS[idx % BLOCK_COLORS.length],
      tool,
      tCode: op.type === 'MACHINE_FN' ? '—' : resolvedStation.tCode,
      isCss,
      mCode,
      timeSec,
      moveCount: opSegs.length,
    };
  });

  // 2D Setup Diagram coordinate helper
  const svgW = 680;
  const svgH = 210;
  const minZ = -stock.stickout - 32;
  const maxZ = stock.faceAllow + (stock.useTailstock ? 44 : 18);
  const maxR = stock.od * 0.5 + 24;
  const scaleZ = (svgW - 80) / Math.max(40, maxZ - minZ);
  const scaleR = (svgH * 0.45) / Math.max(20, maxR);
  const sScale = Math.min(scaleZ, scaleR);
  const origX = 44 + (-minZ) * sScale;
  const origY = svgH * 0.56;

  const toSvg = (z: number, r: number) => ({
    x: origX + z * sScale,
    y: origY - r * sScale,
  });

  const escapeHtml = (s: string) =>
    s.replace(/[&<>"']/g, (c) =>
      c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'
    );
  const partInfoFields: Array<[string, string]> = [
    ['Part No.', stock.partNumber?.trim() ?? ''],
    ['Rev', stock.revision?.trim() ?? ''],
    ['Programmer', stock.programmer?.trim() ?? ''],
  ].filter(([, v]) => v) as Array<[string, string]>;
  const fileStem = partName.toLowerCase().replace(/[^a-z0-9-_]+/g, '_') || 'lathe';

  const buildTravelerHtml = () => {
    const dateStr = new Date().toISOString().slice(0, 10);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>CNC Lathe Setup Sheet - ${partName}</title>
<style>
  body { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; margin: 24px; color: #18181b; background: #ffffff; }
  h1 { font-size: 18px; margin: 0 0 4px 0; text-transform: uppercase; }
  h2 { font-size: 13px; margin: 18px 0 6px 0; text-transform: uppercase; border-bottom: 2px solid #27272a; padding-bottom: 3px; }
  .meta { font-size: 12px; color: #52525b; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 12px; }
  th, td { border: 1px solid #d4d4d8; padding: 6px 8px; text-align: left; }
  th { background: #f4f4f5; font-weight: 700; }
  .ok { color: #065f46; background: #ecfdf5; border: 1px solid #10b981; padding: 8px 10px; font-weight: bold; }
  .warn { color: #991b1b; background: #fef2f2; border: 1px solid #ef4444; padding: 8px 10px; font-weight: bold; }
  @page { size: auto; margin: 12mm; }
  @media print { body { margin: 0; } h2 { break-after: avoid; } tr { break-inside: avoid; } }
</style>
</head>
<body>
  <h1>AlphaTurn — CNC Lathe Setup & Shop Traveler</h1>
  <div class="meta">
    <strong>Program / Part:</strong> ${partName} (${postConfig.progNum}) &nbsp;|&nbsp;
    ${partInfoFields.map(([k, v]) => `<strong>${k}:</strong> ${escapeHtml(v)} &nbsp;|&nbsp;`).join('\n    ')}
    <strong>Date:</strong> ${dateStr} &nbsp;|&nbsp;
    <strong>Machine:</strong> ${turretLabel} &nbsp;|&nbsp;
    <strong>Controller:</strong> ${postConfig.dialect} [${units}] (${postConfig.useCanned ? 'Canned cycles when eligible' : 'Expanded G01/G02'}) &nbsp;|&nbsp;
    <strong>Est. Cycle Time${calibrationLabel}:</strong> ${totalDurationSec.toFixed(1)} s
  </div>

  <h2>1. Raw Stock & Workholding Setup</h2>
  <table>
    <tr>
      <th>Workpiece Material</th>
      <td>${material.name} [ISO ${material.isoGroup}]</td>
      <th>Chuck / Workholding</th>
      <td>${chuck.name} (${stock.jawAnchor}) · <strong>Tailstock:</strong> ${tailstockLabel}</td>
    </tr>
    <tr>
      <th>Bar Diameter (OD / ID)</th>
      <td>Ø${formatDisplayLen(stock.od, units)} ${uLen} / Ø${formatDisplayLen(stock.id, units)} ${uLen}</td>
      <th>Stickout from Chuck Jaws</th>
      <td>${formatDisplayLen(stock.stickout, units)} ${uLen} (Jaw Front at Z-${formatDisplayLen(stock.stickout, units)} ${uLen})</td>
    </tr>
    <tr>
      <th>Finished Part Length</th>
      <td>${formatDisplayLen(stock.length, units)} ${uLen}</td>
      <th>Front Face Allowance</th>
      <td>+${formatDisplayLen(stock.faceAllow, units)} ${uLen} (${stock.workOffset} Z0 at Finished Front Face)</td>
    </tr>
  </table>

  <h2>2. Turret Tooling Schedule (${usedStationSlots.length} Active Stations · ${turretLabel})</h2>
  <table>
    <thead>
      <tr>
        <th>Station</th>
        <th>ISO Designation & Name</th>
        <th>Holder / Insert</th>
        <th>Hand / Mounting</th>
        <th>Nose R (${uLen})</th>
        <th>Kr (°)</th>
        <th>Shank / Capacity</th>
      </tr>
    </thead>
    <tbody>
      ${usedStationSlots
        .map(({ tool: t, tCode }) => {
          const setup = describeRearTurretToolSetup(t, turretArch);
          const handStr = t.category === 'DRILL' ? 'Axial' : t.hand || 'R';
          return `<tr>
        <td><strong>${tCode}</strong></td>
        <td>${t.name}</td>
        <td>${t.holder} / ${t.insert} (${t.grade})</td>
        <td><strong>${handStr}</strong> · ${setup.shortBadge} (T${t.tip})</td>
        <td>R${formatDisplayLen(t.nr, units)}</td>
        <td>${t.kr}°</td>
        <td>${formatDisplayLen(t.shank, units)} ${uLen}${
            t.category === 'ID_BORE'
              ? ` (Min Bore Ø${formatDisplayLen(Math.round(t.shank * 1.25), units)} ${uLen}${t.shape === 'G' ? ` · W${formatDisplayLen(t.ic, units)} ${uLen}` : ''})`
              : t.category === 'DRILL'
              ? ` (Ø${formatDisplayLen(t.ic, units)} × L${formatDisplayLen(t.drillLength ?? Math.round(Math.max(58, t.ic * 4.2)), units)} ${uLen})`
              : t.category === 'GROOVE' || t.category === 'FACE_GROOVE'
              ? ` (Blade W${formatDisplayLen(t.ic, units)} ${uLen})`
              : ''
          }</td>
      </tr>`;
        })
        .join('')}
    </tbody>
  </table>

  <h2>3. Machining Operations & Cycle Time Schedule</h2>
  <table>
    <thead>
      <tr>
        <th>Seq</th>
        <th>Operation Name</th>
        <th>Cycle Type</th>
        <th>Tool</th>
        <th>Speed / RPM</th>
        <th>Feed</th>
        <th>DOC / Peck</th>
        <th>Cycle Time</th>
      </tr>
    </thead>
    <tbody>
      ${opMetrics
        .map(
          (m, idx) => `<tr>
        <td>OP${(idx + 1) * 10}</td>
        <td><strong>${m.op.name}</strong></td>
        <td>${m.op.type}${m.op.gougeProtect ? ' [Gouge-Protected]' : ''}</td>
        <td>${m.tCode}</td>
        <td>${m.mCode} · ${m.isCss ? `${toDisplayCss(m.op.css ?? 200, units)} ${uCss} (Max ${m.op.maxRpm ?? 2800} RPM)` : `${m.op.rpm ?? 1000} RPM (G97)`}</td>
        <td>${m.op.type === 'OD_THREAD' || m.op.type === 'ID_THREAD' ? `Pitch ${formatDisplayLen(m.op.pitch ?? 2.0, units)} ${uLen}` : `${toDisplayFeed(m.op.feed ?? 0.2, units)} ${uFeed}`}</td>
        <td>${formatDisplayLen(m.op.doc ?? m.op.docZ ?? m.op.peck ?? 1.5, units)} ${uLen}</td>
        <td>${m.timeSec.toFixed(1)} s</td>
      </tr>`
        )
        .join('')}
    </tbody>
  </table>

  <h2>4. Verification & Collision Audit</h2>
  <p class="${warnings.length === 0 ? 'ok' : 'warn'}">
    ${
      warnings.length === 0
        ? 'PASS — Zero tool holder, chuck jaw, or stock shoulder collisions detected.'
        : warnings.map((w) => `[${w.level.toUpperCase()}] ${w.msg}`).join('<br/>')
    }
  </p>
</body>
</html>`;
  };

  const downloadBlob = (content: string, type: string, filename: string) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadHtmlTraveler = () => {
    downloadBlob(buildTravelerHtml(), 'text/html', `${fileStem}_setup_sheet.html`);
  };

  // Prints the light, paper-friendly traveler through a hidden frame so the dark UI never hits the printer.
  const handlePrint = () => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(frame);
    const cleanup = () => setTimeout(() => frame.remove(), 1000);
    frame.onload = () => {
      const win = frame.contentWindow;
      if (!win) return cleanup();
      win.addEventListener('afterprint', cleanup, { once: true });
      win.focus();
      win.print();
      // Some print paths never fire afterprint; make sure the frame does not linger.
      setTimeout(cleanup, 60000);
    };
    frame.srcdoc = buildTravelerHtml();
  };

  const handleExportToolListCsv = () => {
    const cell = (v: string | number) => {
      const s = String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = [
      'Station',
      'T Code',
      'Tool',
      'Category',
      'Holder',
      'Insert',
      'Grade',
      `Nose R (${uLen})`,
      `Size (${uLen})`,
      'Operations',
      'Cut Time (s)',
    ];
    const rows = usedStationSlots.map(({ tool: t, station, offset, tCode }) => {
      const usedBy = opMetrics.filter((m) => {
        const op = m.op;
        if (op.toolId !== t.id) return false;
        const st = resolveOpToolStation(op, t, postConfig.tDigits);
        return st.station === station && st.offset === offset;
      });
      return [
        station,
        tCode,
        t.name,
        t.category,
        t.holder,
        t.insert,
        t.grade,
        formatDisplayLen(t.nr, units),
        formatDisplayLen(t.ic, units),
        usedBy.map((m) => `OP${(opMetrics.indexOf(m) + 1) * 10} ${m.op.name}`).join('; '),
        usedBy.reduce((acc, m) => acc + m.timeSec, 0).toFixed(1),
      ];
    });
    const csv = [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
    downloadBlob(csv, 'text/csv', `${fileStem}_tool_list.csv`);
  };

  const rasterizeDiagramSvg = async (): Promise<string | null> => {
    const svgEl = diagramSvgRef.current;
    if (!svgEl) return null;
    try {
      const clone = svgEl.cloneNode(true) as SVGSVGElement;
      const scale = 2.5;
      const pxW = Math.round(svgW * scale);
      const pxH = Math.round(svgH * scale);
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', String(pxW));
      clone.setAttribute('height', String(pxH));
      clone.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);

      const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style');
      styleEl.textContent =
        'text { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 9px; }';
      clone.insertBefore(styleEl, clone.firstChild);

      const svgBgHex = isLight ? '#d8dde5' : '#16171a';
      const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      bgRect.setAttribute('x', '0');
      bgRect.setAttribute('y', '0');
      bgRect.setAttribute('width', String(svgW));
      bgRect.setAttribute('height', String(svgH));
      bgRect.setAttribute('fill', svgBgHex);
      clone.insertBefore(bgRect, styleEl.nextSibling);

      const serialized = new XMLSerializer().serializeToString(clone);
      const svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
      const svgUrl = URL.createObjectURL(svgBlob);

      const dataUrl = await new Promise<string | null>((resolve) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = pxW;
          canvas.height = pxH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(svgUrl);
            resolve(null);
            return;
          }
          ctx.fillStyle = svgBgHex;
          ctx.fillRect(0, 0, pxW, pxH);
          ctx.drawImage(img, 0, 0, pxW, pxH);
          URL.revokeObjectURL(svgUrl);
          resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = () => {
          URL.revokeObjectURL(svgUrl);
          resolve(null);
        };
        img.src = svgUrl;
      });
      return dataUrl;
    } catch {
      return null;
    }
  };

  const handleSavePdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageW = doc.internal.pageSize.getWidth();
      const pageH = doc.internal.pageSize.getHeight();
      const margin = 12;
      const contentW = pageW - margin * 2;
      let y = margin;

      const dateStr = new Date().toISOString().slice(0, 10);

      const drawPageFooter = (pageNum: number) => {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(113, 113, 122);
        doc.text(
          `AlphaTurn Setup Sheet — ${partName} (${postConfig.progNum}) · Generated ${dateStr}`,
          margin,
          pageH - 7
        );
        doc.text(`Page ${pageNum}`, pageW - margin, pageH - 7, { align: 'right' });
      };

      const ensureSpace = (neededMm: number) => {
        if (y + neededMm > pageH - 14) {
          drawPageFooter(doc.getNumberOfPages());
          doc.addPage();
          y = margin;
        }
      };

      const drawSectionTitle = (title: string) => {
        ensureSpace(12);
        doc.setFillColor(24, 24, 27);
        doc.rect(margin, y, contentW, 6.5, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(245, 158, 11);
        doc.text(title.toUpperCase(), margin + 2.5, y + 4.4);
        y += 8.5;
      };

      // Document Title Banner
      doc.setFillColor(20, 21, 23);
      doc.rect(margin, y, contentW, 18, 'F');
      doc.setDrawColor(245, 158, 11);
      doc.setLineWidth(0.5);
      doc.line(margin, y + 18, margin + contentW, y + 18);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(244, 244, 245);
      doc.text(`CNC LATHE SETUP & SHOP TRAVELER`, margin + 3.5, y + 6.8);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(212, 212, 216);
      doc.text(
        `Part: ${partName}  |  Prog: ${postConfig.progNum}${partInfoFields
          .map(([k, v]) => `  |  ${k}: ${v}`)
          .join('')}  |  Date: ${dateStr}  |  Offset: ${stock.workOffset}`,
        margin + 3.5,
        y + 11.6
      );
      doc.setTextColor(161, 161, 170);
      doc.text(
        `Controller: ${postConfig.dialect} [${units}] (${
          postConfig.useCanned ? 'Canned cycles when eligible' : 'Expanded G01/G02'
        })  |  Est. Cycle Time${calibrationLabel}: ${totalDurationSec.toFixed(1)} s (${(totalDurationSec / 60).toFixed(2)} min)`,
        margin + 3.5,
        y + 15.8
      );
      y += 22;

      // Section 1: Setup Diagram
      drawSectionTitle(`1. Workholding & ${stock.workOffset} Z0 Datum Setup Diagram`);
      const diagramPng = await rasterizeDiagramSvg();
      if (diagramPng) {
        const imgH = (svgH / svgW) * contentW;
        ensureSpace(imgH + 6);
        doc.addImage(diagramPng, 'PNG', margin, y, contentW, imgH);
        doc.setDrawColor(63, 63, 70);
        doc.setLineWidth(0.25);
        doc.rect(margin, y, contentW, imgH);
        y += imgH + 2;
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(82, 82, 91);
      doc.text(
        `Z0 = Finished Front Face  ·  Jaw Front = Z-${formatDisplayLen(stock.stickout, units)} ${uLen}  ·  Raw Bar: OD Ø${formatDisplayLen(stock.od, units)} ${uLen} × ID Ø${formatDisplayLen(stock.id, units)} ${uLen}`,
        margin,
        y + 3
      );
      y += 7;

      // Section 2: Stock, Material & Workholding Summary
      drawSectionTitle('2. Stock, Material & Workholding Setup');
      const infoRows: Array<[string, string, string, string]> = [
        [
          'Material',
          `${material.name} [ISO ${material.isoGroup}]`,
          'Chuck / Workholding',
          `${chuck.name} (${stock.jawAnchor})`,
        ],
        [
          'Bar OD / ID',
          `Ø${formatDisplayLen(stock.od, units)} / Ø${formatDisplayLen(stock.id, units)} ${uLen}`,
          'Stickout',
          `${formatDisplayLen(stock.stickout, units)} ${uLen}`,
        ],
        [
          'Part Length',
          `${formatDisplayLen(stock.length, units)} ${uLen} (+${formatDisplayLen(stock.faceAllow, units)} face)`,
          'Tailstock Support',
          tailstockLabel,
        ],
      ];
      const infoCols = [26, 67, 32, contentW - 125];
      infoRows.forEach((row) => {
        ensureSpace(7.5);
        let x = margin;
        row.forEach((cell, cIdx) => {
          const w = infoCols[cIdx];
          const isLabel = cIdx === 0 || cIdx === 2;
          doc.setFillColor(isLabel ? 244 : 255, isLabel ? 244 : 255, isLabel ? 245 : 255);
          doc.rect(x, y, w, 6.8, 'FD');
          doc.setFont('helvetica', isLabel ? 'bold' : 'normal');
          doc.setFontSize(7.8);
          doc.setTextColor(24, 24, 27);
          const clipped = doc.splitTextToSize(cell, w - 2.5)[0] || '';
          doc.text(clipped, x + 1.5, y + 4.5);
          x += w;
        });
        y += 6.8;
      });
      y += 5;

      // Generic Table Renderer with Automatic Page Break
      const drawTable = (
        headers: string[],
        widths: number[],
        rows: string[][],
        alignRightCols: number[] = []
      ) => {
        const renderHeader = () => {
          ensureSpace(8);
          let x = margin;
          doc.setDrawColor(212, 212, 216);
          doc.setLineWidth(0.2);
          headers.forEach((h, i) => {
            doc.setFillColor(244, 244, 245);
            doc.rect(x, y, widths[i], 6.8, 'FD');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(7.5);
            doc.setTextColor(39, 39, 42);
            if (alignRightCols.includes(i)) {
              doc.text(h, x + widths[i] - 1.5, y + 4.5, { align: 'right' });
            } else {
              doc.text(h, x + 1.5, y + 4.5);
            }
            x += widths[i];
          });
          y += 6.8;
        };

        renderHeader();

        rows.forEach((row, rIdx) => {
          const wrappedCells = row.map((cell, i) =>
            doc.splitTextToSize(cell || '', Math.max(8, widths[i] - 3))
          );
          const maxLines = Math.max(1, ...wrappedCells.map((l) => l.length));
          const rowH = Math.max(6.4, maxLines * 3.6 + 2.6);

          if (y + rowH > pageH - 14) {
            drawPageFooter(doc.getNumberOfPages());
            doc.addPage();
            y = margin;
            renderHeader();
          }

          let x = margin;
          doc.setDrawColor(212, 212, 216);
          doc.setLineWidth(0.2);
          row.forEach((_, i) => {
            doc.setFillColor(rIdx % 2 === 1 ? 250 : 255, rIdx % 2 === 1 ? 250 : 255, rIdx % 2 === 1 ? 250 : 255);
            doc.rect(x, y, widths[i], rowH, 'FD');
            doc.setFont('helvetica', i === 0 ? 'bold' : 'normal');
            doc.setFontSize(7.4);
            doc.setTextColor(24, 24, 27);
            const lines = wrappedCells[i];
            lines.forEach((line: string, lIdx: number) => {
              const ly = y + 4.2 + lIdx * 3.6;
              if (alignRightCols.includes(i)) {
                doc.text(line, x + widths[i] - 1.5, ly, { align: 'right' });
              } else {
                doc.text(line, x + 1.5, ly);
              }
            });
            x += widths[i];
          });
          y += rowH;
        });
        y += 5;
      };

      // Section 3: Turret Tooling Schedule
      drawSectionTitle(`3. Turret Tooling & Insert Schedule (${usedStationSlots.length} Active Stations · ${turretLabel})`);
      const toolWidths = [15, 45, 29, 30, 16, 13, contentW - 148];
      const toolRows = usedStationSlots.map(({ tool: t, tCode }) => {
        const setup = describeRearTurretToolSetup(t, turretArch);
        const handStr = t.category === 'DRILL' ? 'Axial' : t.hand || 'R';
        const cap =
          `${formatDisplayLen(t.shank, units)} ${uLen}` +
          (t.category === 'ID_BORE'
            ? ` (Min Ø${formatDisplayLen(Math.round(t.shank * 1.25), units)}${
                t.shape === 'G' ? ` · W${formatDisplayLen(t.ic, units)}` : ''
              })`
            : t.category === 'DRILL'
            ? ` (Ø${formatDisplayLen(t.ic, units)}×L${formatDisplayLen(
                t.drillLength ?? Math.round(Math.max(58, t.ic * 4.2)),
                units
              )})`
            : t.category === 'GROOVE' || t.category === 'FACE_GROOVE'
            ? ` (W${formatDisplayLen(t.ic, units)})`
            : '');
        return [
          tCode,
          `${t.name} (${t.holder})`,
          `${t.insert} (${t.grade})`,
          `${handStr} · ${setup.shortBadge} (T${t.tip})`,
          `R${formatDisplayLen(t.nr, units)}`,
          `${t.kr}°`,
          cap,
        ];
      });
      drawTable(
        ['Station', 'Tool & Holder', 'Insert', 'Hand / Mount', 'Nose R', 'Kr', 'Shank / Cap.'],
        toolWidths,
        toolRows
      );

      // Section 4: Machining Operations Schedule
      drawSectionTitle(
        `4. Operation Routing & Cycle Time Schedule (Total ${totalDurationSec.toFixed(1)} s)`
      );
      const opWidths = [14, 36, 28, 15, 35, 24, 15, contentW - 167];
      const opRows = opMetrics.map(({ op, tCode, isCss, mCode, timeSec }, i) => {
        return [
          `OP${(i + 1) * 10}`,
          op.name,
          `${op.type}${op.gougeProtect ? ' [Safe]' : ''}`,
          tCode,
          isCss
            ? `${mCode} G96 ${toDisplayCss(op.css ?? 200, units)} ${uCss} (S${op.maxRpm ?? 2800})`
            : `${mCode} G97 S${op.rpm ?? 1000}`,
          op.type === 'OD_THREAD' || op.type === 'ID_THREAD'
            ? `P${formatDisplayLen(op.pitch ?? 2.0, units)} ${uLen}`
            : `F${toDisplayFeed(op.feed ?? 0.2, units)} ${uFeed}`,
          `${formatDisplayLen(op.doc ?? op.docZ ?? op.peck ?? 1.5, units)}`,
          `${timeSec.toFixed(1)}s`,
        ];
      });
      drawTable(
        ['Seq', 'Operation', 'Cycle', 'Tool', 'Speed', 'Feed/Pitch', 'DOC', 'Time'],
        opWidths,
        opRows,
        [7]
      );

      // Section 5: Safety & Collision Verification
      drawSectionTitle('5. Safety & Collision Verification Audit');
      if (warnings.length === 0) {
        ensureSpace(12);
        doc.setFillColor(236, 253, 245);
        doc.setDrawColor(16, 185, 129);
        doc.rect(margin, y, contentW, 10, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.2);
        doc.setTextColor(6, 95, 70);
        doc.text(
          'PASS — Zero tool holder, chuck jaw, or stock shoulder collisions detected.',
          margin + 3,
          y + 6.2
        );
        y += 12;
      } else {
        const warnLines = warnings.flatMap((w) =>
          doc.splitTextToSize(`[${w.level.toUpperCase()}] ${w.msg}`, contentW - 6)
        );
        const boxH = Math.max(10, warnLines.length * 4 + 5);
        ensureSpace(boxH + 2);
        doc.setFillColor(254, 242, 242);
        doc.setDrawColor(239, 68, 68);
        doc.rect(margin, y, contentW, boxH, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.8);
        doc.setTextColor(153, 27, 27);
        warnLines.forEach((line, idx) => {
          doc.text(line, margin + 3, y + 4.8 + idx * 4);
        });
        y += boxH + 2;
      }

      drawPageFooter(doc.getNumberOfPages());

      const pdfBlob = doc.output('blob');
      const pdfUrl = URL.createObjectURL(pdfBlob);
      const a = document.createElement('a');
      a.href = pdfUrl;
      a.download = `${partName.toLowerCase().replace(/[^a-z0-9-_]+/g, '_') || 'lathe'}_setup_sheet.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(pdfUrl), 1500);
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 dark:bg-black/75 flex items-center justify-center p-4 select-none">
      <div className="bg-tc-s4 border border-tc-b2 rounded-md w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Top Modal Header */}
        <div className="h-12 px-4 bg-tc-s1 border-b border-tc-b2 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-4 h-4 text-tc-amber" />
            <span className="text-xs font-semibold uppercase tracking-wider text-tc-fg1">
              CNC Lathe Setup Sheet & Shop Traveler — {partName}
            </span>
              <span className="px-2 py-0.5 bg-tc-s5 border border-tc-b3 rounded text-[10px] font-mono text-tc-amber">
                {postConfig.dialect} · {turretArch === 'REAR' ? 'Rear Turret (+X)' : 'Front Turret (-X)'} · {units} ·{' '}
                {postConfig.useCanned ? 'Canned when eligible' : 'Expanded (G01)'}
              </span>
              {partInfoFields.length > 0 && (
                <span className="px-2 py-0.5 bg-tc-s5 border border-tc-b3 rounded text-[10px] font-mono text-tc-fg3">
                  {partInfoFields.map(([k, v]) => `${k} ${v}`).join(' · ')}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrint}
                className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg2 flex items-center gap-1.5 cursor-pointer"
                title="Print the setup sheet (opens the system print dialog)"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print</span>
              </button>
              <button
                type="button"
                onClick={handleExportToolListCsv}
                disabled={usedStationSlots.length === 0}
                className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 disabled:opacity-50 border border-tc-b3 rounded-sm text-xs text-tc-fg2 flex items-center gap-1.5 cursor-pointer"
                title="Download the turret tool list (stations, tools, operations, cut time) as CSV"
              >
                <Table2 className="w-3.5 h-3.5" />
                <span>Tool List CSV</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadHtmlTraveler}
                className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-sky flex items-center gap-1.5 cursor-pointer"
                title="Download standalone printable HTML Shop Traveler"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download HTML Traveler</span>
              </button>
              <button
                type="button"
                onClick={handleSavePdf}
                disabled={isExportingPdf}
                className="px-3 py-1 bg-[#f59e0b] hover:bg-[#fbbf24] disabled:opacity-60 text-[#141517] font-semibold rounded-sm text-xs flex items-center gap-1.5 cursor-pointer"
                title="Generate and Download Setup Sheet PDF"
              >
                {isExportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileDown className="w-3.5 h-3.5" />
                )}
                <span>{isExportingPdf ? 'Generating PDF...' : 'Save PDF'}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1 text-tc-fg4 hover:text-tc-fg1 rounded-sm cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Sheet Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs text-tc-fg2">
            {/* Section 1: 2D Dimensioned Setup Drawing & Workpiece Origin */}
            <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase tracking-wider text-tc-amber font-semibold">
                  1. Workholding & {stock.workOffset} Z0 Datum Setup Diagram
                </span>
                <span className="text-[11px] font-mono text-tc-fg4">
                  Z0 = Finished Front Face · Jaw Front = Z-{formatDisplayLen(stock.stickout, units)} {uLen} · Raw Bar Ø{formatDisplayLen(stock.od, units)} × {formatDisplayLen(stock.stickout + stock.faceAllow, units)} {uLen}
                </span>
              </div>

            <svg
              ref={diagramSvgRef}
              viewBox={`0 0 ${svgW} ${svgH}`}
              className="w-full h-48 bg-tc-s2 border border-tc-b1 rounded-xs"
            >
              {/* Spindle Centerline */}
              <line
                x1={20}
                y1={origY}
                x2={svgW - 20}
                y2={origY}
                stroke={isLight ? '#d97706' : '#f59e0b'}
                strokeWidth="1.2"
                strokeDasharray="8 4 2 4"
              />
              <text x={svgW - 115} y={origY + 13} fill={isLight ? '#b45309' : '#f59e0b'} className="text-[9px] font-mono">
                SPINDLE CL (X=0)
              </text>

              {/* Chuck Jaws at Z = -stock.stickout */}
              {(() => {
                const jFront = toSvg(-stock.stickout, stock.od * 0.5 + 18);
                const jBack = toSvg(-stock.stickout - 26, stock.od * 0.5);
                return (
                  <g>
                    <polygon
                      points={`${jBack.x},${jBack.y} ${jFront.x},${jBack.y} ${jFront.x},${
                        jFront.y + 8 * sScale
                      } ${jFront.x - 8 * sScale},${jFront.y + 8 * sScale} ${
                        jFront.x - 8 * sScale
                      },${jFront.y} ${jBack.x},${jFront.y}`}
                      fill={isLight ? '#8f99ab' : '#383a40'}
                      stroke={isLight ? '#495160' : '#a1a1aa'}
                      strokeWidth="1.2"
                    />
                    <text
                      x={jBack.x}
                      y={jFront.y - 5}
                      fill={isLight ? '#1e2430' : '#d4d4d8'}
                      className="text-[9px] font-mono"
                    >
                      CHUCK JAWS (Z-{formatDisplayLen(stock.stickout, units)}{uLen})
                    </text>
                  </g>
                );
              })()}

              {/* Raw Stock Envelope */}
              {(() => {
                const tl = toSvg(-stock.stickout, stock.od * 0.5);
                const br = toSvg(stock.faceAllow, stock.id * 0.5);
                return (
                  <rect
                    x={tl.x}
                    y={tl.y}
                    width={Math.max(2, br.x - tl.x)}
                    height={Math.max(2, br.y - tl.y)}
                    fill={material.capColorHex}
                    fillOpacity="0.22"
                    stroke={isLight ? '#5e6777' : '#71717a'}
                    strokeWidth="1"
                    strokeDasharray="4 3"
                  />
                );
              })()}

              {/* Finished Part Cross-Section Polygon */}
              {resolvedOd.length >= 2 && (() => {
                const firstOd = resolvedOd[0];
                const lastOd = resolvedOd[resolvedOd.length - 1];
                const pts: Array<{ z: number; r: number }> = [];
                if (resolvedId.length >= 2) {
                  for (let i = resolvedId.length - 1; i >= 0; i--) {
                    pts.push(resolvedId[i]);
                  }
                  resolvedOd.forEach((p) => pts.push(p));
                } else {
                  pts.push({ z: firstOd.z, r: 0 });
                  resolvedOd.forEach((p) => pts.push(p));
                  pts.push({ z: lastOd.z, r: 0 });
                }
                const dStr =
                  pts
                    .map((p, idx) => {
                      const s = toSvg(p.z, p.r);
                      return `${idx === 0 ? 'M' : 'L'} ${s.x.toFixed(1)} ${s.y.toFixed(1)}`;
                    })
                    .join(' ') + ' Z';
                return (
                  <path
                    d={dStr}
                    fill={material.capColorHex}
                    fillOpacity="0.65"
                    stroke={isLight ? '#0284c7' : '#38bdf8'}
                    strokeWidth="1.8"
                  />
                );
              })()}

              {/* Z0 Workpiece Datum Symbol */}
              {(() => {
                const z0 = toSvg(0, 0);
                const topZ0 = toSvg(0, stock.od * 0.5 + 14);
                const z0Col = isLight ? '#1e2430' : '#f8fafc';
                return (
                  <g>
                    <line
                      x1={z0.x}
                      y1={topZ0.y}
                      x2={z0.x}
                      y2={z0.y + 18}
                      stroke="#ef4444"
                      strokeWidth="1.1"
                      strokeDasharray="3 2"
                    />
                    <g transform={`translate(${z0.x}, ${z0.y})`}>
                      <circle r="5" fill="none" stroke={z0Col} strokeWidth="1.2" />
                      <path d="M 0 0 L 5 0 A 5 5 0 0 0 0 -5 Z" fill={z0Col} />
                      <path d="M 0 0 L -5 0 A 5 5 0 0 0 0 5 Z" fill={z0Col} />
                    </g>
                    <text
                      x={z0.x + 5}
                      y={topZ0.y + 8}
                      fill={isLight ? '#b91c1c' : '#f87171'}
                      className="text-[9.5px] font-mono font-semibold"
                    >
                      {stock.workOffset} Z0.000
                    </text>
                  </g>
                );
              })()}
              {/* Tailstock 60° Live Center Cone when enabled */}
              {stock.useTailstock && (() => {
                const tip = toSvg(0, 0);
                const back = toSvg(16, 11);
                const backBot = toSvg(16, -11);
                const quillEnd = toSvg(34, 11);
                const quillBot = toSvg(34, -11);
                return (
                  <g>
                    <polygon
                      points={`${tip.x},${tip.y} ${back.x},${back.y} ${backBot.x},${backBot.y}`}
                      fill="#94a3b8"
                      stroke={isLight ? '#475569' : '#cbd5e1'}
                      strokeWidth="1.2"
                    />
                    <rect
                      x={back.x}
                      y={back.y}
                      width={Math.max(4, quillEnd.x - back.x)}
                      height={Math.max(4, quillBot.y - back.y)}
                      fill="#475569"
                      stroke={isLight ? '#334155' : '#94a3b8'}
                      strokeWidth="1"
                    />
                    <text x={back.x + 2} y={back.y - 4} fill={isLight ? '#0369a1' : '#38bdf8'} className="text-[9px] font-mono">
                      LIVE CENTER
                    </text>
                  </g>
                );
              })()}
            </svg>
          </div>

          {/* Section 2: Stock, Material & Workholding Grid */}
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-tc-fg4">
                Workpiece Material
              </div>
              <div className="flex items-center gap-2">
                <span
                  className="w-3.5 h-3.5 rounded-xs border border-white/25 shrink-0"
                  style={{ backgroundColor: material.colorHex }}
                />
                <span className="font-semibold text-tc-fg1">{material.name}</span>
              </div>
              <div className="text-[11px] font-mono text-tc-fg4">
                ISO Group [{material.isoGroup}]
              </div>
            </div>

            <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-tc-fg4">
                Billet & Bar Dimensions
              </div>
              <div className="font-mono font-semibold text-tc-sky">
                Ø{formatDisplayLen(stock.od, units)} {uLen} OD × Ø{formatDisplayLen(stock.id, units)} {uLen} ID
              </div>
              <div className="text-[11px] font-mono text-tc-fg4">
                Part Length: {formatDisplayLen(stock.length, units)} {uLen} · Face Allow: +{formatDisplayLen(stock.faceAllow, units)} {uLen}
              </div>
            </div>

            <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-tc-fg4">
                Chuck, Jaws & Tailstock
              </div>
              <div className="font-semibold text-tc-amber">
                {chuck.name} ({stock.jawAnchor})
              </div>
              <div className="text-[11px] font-mono text-tc-fg4">
                Stickout: {formatDisplayLen(stock.stickout, units)} {uLen}
              </div>
              <div className={`text-[11px] font-mono ${stock.useTailstock ? 'text-tc-sky' : ldRatio > 3.5 ? 'text-tc-amber' : 'text-tc-fg4'}`}>
                Tailstock: {tailstockLabel}
              </div>
            </div>
          </div>

          {/* Section 3: Turret Tooling Schedule */}
          <div className="bg-tc-s1 border border-tc-b2 rounded-sm overflow-hidden">
            <div className="px-3.5 py-2 bg-tc-s5 border-b border-tc-b2 flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-wider text-tc-amber font-semibold">
                2. Turret Tooling & Insert Schedule ({usedStationSlots.length} Active Stations · {turretLabel})
              </span>
              <span className="text-[11px] font-mono text-tc-fg4">
                Touch off all tools to {stock.workOffset} Z0 finished front face & ØX centerline
              </span>
            </div>
            <table className="w-full text-left border-collapse font-mono text-[11px]">
              <thead>
                <tr className="border-b border-tc-b2 text-tc-fg4 bg-tc-s3">
                  <th className="py-2 px-3">Station</th>
                  <th className="py-2 px-3">ISO Designation & Holder</th>
                  <th className="py-2 px-3">Insert / Grade</th>
                  <th className="py-2 px-3">Hand / Mounting</th>
                  <th className="py-2 px-3">Nose R</th>
                  <th className="py-2 px-3">Lead Kr</th>
                  <th className="py-2 px-3">Shank / Min Bore</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-tc-b1">
                {usedStationSlots.map(({ tool: t, station, offset, tCode }) => {
                  const setup = describeRearTurretToolSetup(t, turretArch);
                  const handStr = t.category === 'DRILL' ? 'Axial' : t.hand || 'R';
                  return (
                    <tr key={`${t.id}_${station}_${offset}`} className="hover:bg-tc-s4h">
                      <td className="py-2 px-3 font-bold text-tc-amber">
                        {tCode}
                      </td>
                      <td className="py-2 px-3 text-tc-fg1 font-sans font-medium">
                        {t.name}{' '}
                        <span className="font-mono text-[10px] text-tc-fg4">
                          ({t.holder})
                        </span>
                      </td>
                      <td className="py-2 px-3 text-tc-amber">
                        {t.insert} <span className="text-tc-fg4">({t.grade})</span>
                      </td>
                      <td className="py-2 px-3">
                        <span className="text-tc-sky">{handStr}</span> ·{' '}
                        <span className={setup.mCode === 'M04' ? 'text-amber-800 dark:text-amber-300 font-semibold' : 'text-emerald-800 dark:text-emerald-300'}>
                          {setup.shortBadge}
                        </span>{' '}
                        <span className="text-tc-fg5">(T{t.tip})</span>
                      </td>
                      <td className="py-2 px-3">R{formatDisplayLen(t.nr, units)} {uLen}</td>
                      <td className="py-2 px-3">{t.kr}°</td>
                      <td className="py-2 px-3 text-tc-fg4">
                        {formatDisplayLen(t.shank, units)} {uLen}
                        {t.category === 'ID_BORE'
                          ? ` (Min Ø${formatDisplayLen(Math.round(t.shank * 1.25), units)}${uLen}${t.shape === 'G' ? ` · W${formatDisplayLen(t.ic, units)}${uLen}` : ''})`
                          : t.category === 'DRILL'
                          ? ` (Ø${formatDisplayLen(t.ic, units)} × L${formatDisplayLen(t.drillLength ?? Math.round(Math.max(58, t.ic * 4.2)), units)}${uLen})`
                          : t.category === 'GROOVE' || t.category === 'FACE_GROOVE'
                          ? ` (W${formatDisplayLen(t.ic, units)}${uLen})`
                          : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Section 4: Machining Operations & Cycle Time Table */}
          <div className="bg-tc-s1 border border-tc-b2 rounded-sm overflow-hidden">
            <div className="px-3.5 py-2 bg-tc-s5 border-b border-tc-b2 flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-wider text-tc-amber font-semibold">
                3. Operation Routing & Cycle Time Schedule
              </span>
              <span className="text-[11px] font-mono text-tc-emerald font-semibold">
                Est. Cycle Time{calibrationLabel}: {totalDurationSec.toFixed(1)} s (
                {(totalDurationSec / 60).toFixed(2)} min)
              </span>
            </div>
            <table className="w-full text-left border-collapse font-mono text-[11px]">
              <thead>
                <tr className="border-b border-tc-b2 text-tc-fg4 bg-tc-s3">
                  <th className="py-2 px-3">Seq</th>
                  <th className="py-2 px-3">Operation Block</th>
                  <th className="py-2 px-3">Cycle Type</th>
                  <th className="py-2 px-3">Tool</th>
                  <th className="py-2 px-3">Spindle Speed</th>
                  <th className="py-2 px-3">Feed / Pitch</th>
                  <th className="py-2 px-3">DOC (ap)</th>
                  <th className="py-2 px-3 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-tc-b1">
                {opMetrics.map(({ op, swatch, tCode, isCss, mCode, timeSec }, i) => {
                  return (
                    <tr key={op.id} className="hover:bg-tc-s4h">
                      <td className="py-2 px-3 text-tc-fg4">OP{(i + 1) * 10}</td>
                      <td className="py-2 px-3 font-sans font-medium text-tc-fg1">
                        <span
                          className="inline-block w-2 h-2 rounded-full mr-2"
                          style={{ backgroundColor: swatch }}
                        />
                        {op.name}
                      </td>
                      <td className="py-2 px-3 text-tc-fg3">
                        {op.type}
                        {op.gougeProtect && (
                          <span className="ml-1.5 px-1.5 py-0.5 bg-emerald-500/15 border border-emerald-500/40 rounded text-[9px] text-emerald-800 dark:text-emerald-300">
                            Gouge-Safe
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-tc-amber">
                        {tCode}
                      </td>
                      <td className="py-2 px-3">
                        <span className={mCode === 'M04' ? 'text-amber-800 dark:text-amber-300 font-semibold' : 'text-emerald-800 dark:text-emerald-300'}>
                          {mCode}
                        </span>{' '}
                        {isCss
                          ? `G96 ${toDisplayCss(op.css ?? 200, units)} ${uCss} (G50 S${op.maxRpm ?? 2800})`
                          : `G97 S${op.rpm ?? 1000}`}
                      </td>
                      <td className="py-2 px-3">
                        {op.type === 'OD_THREAD' || op.type === 'ID_THREAD'
                          ? `P${formatDisplayLen(op.pitch ?? 2.0, units)} ${uLen}`
                          : `F${toDisplayFeed(op.feed ?? 0.2, units)} ${uFeed}`}
                      </td>
                      <td className="py-2 px-3">
                        {formatDisplayLen(op.doc ?? op.docZ ?? op.peck ?? 1.5, units)} {uLen}
                      </td>
                      <td className="py-2 px-3 text-right text-tc-emerald font-semibold">
                        {timeSec.toFixed(1)} s
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Section 5: Safety & Collision Verification Status */}
          <div
            className={`p-3.5 rounded-sm border flex items-start gap-3 ${
              warnings.length === 0
                ? 'tc-status-success'
                : 'tc-status-danger'
            }`}
          >
            {warnings.length === 0 ? (
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              <div className="font-semibold text-xs uppercase tracking-wider">
                {warnings.length === 0
                  ? 'Safety & Envelope Verification Passed — Ready for Shop Floor'
                  : `Safety & Interference Alerts (${warnings.length})`}
              </div>
              {warnings.length === 0 ? (
                <div className="text-[11px] text-emerald-800/90 dark:text-emerald-300/90">
                  All active tool holders, carbide inserts, boring bar shanks, and rapid traverses clear the spinning chuck jaws (Z-{formatDisplayLen(stock.stickout, units)} {uLen}) and unmachined stock shoulders.
                </div>
              ) : (
                <ul className="list-disc list-inside text-[11px] space-y-0.5">
                  {warnings.map((w, idx) => (
                    <li key={idx}>{w.msg}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
