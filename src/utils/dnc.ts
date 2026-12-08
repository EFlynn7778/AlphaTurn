import type { DncMachineProfile } from '../types/cam';

const isOneOf = <T extends string | number>(value: unknown, values: readonly T[]): value is T =>
  values.includes(value as T);

function isDncMachineProfile(value: unknown): value is DncMachineProfile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === 'string' &&
    item.id.length > 0 &&
    typeof item.name === 'string' &&
    item.name.length <= 80 &&
    typeof item.portPath === 'string' &&
    item.portPath.length <= 255 &&
    typeof item.baudRate === 'number' &&
    Number.isInteger(item.baudRate) &&
    item.baudRate >= 50 &&
    item.baudRate <= 4000000 &&
    isOneOf(item.dataBits, [5, 6, 7, 8]) &&
    isOneOf(item.parity, ['none', 'even', 'odd', 'mark', 'space']) &&
    isOneOf(item.stopBits, [1, 1.5, 2]) &&
    isOneOf(item.flowControl, ['NONE', 'XON_XOFF', 'RTS_CTS']) &&
    typeof item.xany === 'boolean' &&
    typeof item.dtr === 'boolean' &&
    typeof item.rts === 'boolean' &&
    isOneOf(item.lineEnding, ['CRLF', 'LF', 'CR']) &&
    isOneOf(item.transferMode, ['STREAM', 'LINE_BY_LINE']) &&
    typeof item.characterDelayMs === 'number' &&
    Number.isInteger(item.characterDelayMs) &&
    item.characterDelayMs >= 0 &&
    item.characterDelayMs <= 10000 &&
    typeof item.lineDelayMs === 'number' &&
    Number.isInteger(item.lineDelayMs) &&
    item.lineDelayMs >= 0 &&
    item.lineDelayMs <= 10000
  );
}

export function parseDncMachineProfiles(value: unknown): DncMachineProfile[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('DNC machine profiles must be an array.');

  const ids = new Set<string>();
  return value.map((profile, index) => {
    if (!isDncMachineProfile(profile) || ids.has(profile.id)) {
      throw new Error(`DNC machine profile ${index + 1} contains invalid settings.`);
    }
    ids.add(profile.id);
    return { ...profile };
  });
}
