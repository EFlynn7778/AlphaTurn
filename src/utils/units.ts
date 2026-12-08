export type UnitSystem = 'MM' | 'INCH';

const MM_PER_INCH = 25.4;
const FT_PER_METER = 3.280839895;

export function toDisplayLen(mm: number, units: UnitSystem): number {
  if (!Number.isFinite(mm)) return 0;
  if (units === 'INCH') return Number((mm / MM_PER_INCH).toFixed(4));
  return Number(mm.toFixed(3));
}

export function fromDisplayLen(val: number, units: UnitSystem): number {
  if (!Number.isFinite(val)) return 0;
  if (units === 'INCH') return Number((val * MM_PER_INCH).toFixed(4));
  return val;
}

export function toDisplayFeed(mmPerRev: number, units: UnitSystem): number {
  if (!Number.isFinite(mmPerRev)) return 0;
  if (units === 'INCH') return Number((mmPerRev / MM_PER_INCH).toFixed(5));
  return Number(mmPerRev.toFixed(4));
}

export function fromDisplayFeed(val: number, units: UnitSystem): number {
  if (!Number.isFinite(val)) return 0;
  if (units === 'INCH') return Number((val * MM_PER_INCH).toFixed(5));
  return val;
}

export function toDisplayCss(mPerMin: number, units: UnitSystem): number {
  if (!Number.isFinite(mPerMin)) return 0;
  if (units === 'INCH') return Math.round(mPerMin * FT_PER_METER);
  return Math.round(mPerMin);
}

export function fromDisplayCss(val: number, units: UnitSystem): number {
  if (!Number.isFinite(val)) return 0;
  if (units === 'INCH') return Number((val / FT_PER_METER).toFixed(2));
  return val;
}

export function formatDisplayLen(mm: number, units: UnitSystem): string {
  return units === 'INCH'
    ? (mm / MM_PER_INCH).toFixed(4)
    : Number(mm.toFixed(2)).toString();
}

export function lenUnitLabel(units: UnitSystem): string {
  return units === 'INCH' ? 'in' : 'mm';
}

export function cssUnitLabel(units: UnitSystem): string {
  return units === 'INCH' ? 'SFM' : 'm/min';
}

export function feedUnitLabel(units: UnitSystem): string {
  return units === 'INCH' ? 'in/rev' : 'mm/rev';
}
