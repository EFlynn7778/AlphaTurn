import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_TOOLS, PART_PRESETS } from '../data/presets';
import { SHIPPED_POSTS } from '../data/latheData';
import { compileCamProgram } from './camEngine';

/**
 * Golden-file tests: every built-in part preset is compiled through every shipped post and the
 * NC output is compared with src/engine/__snapshots__/<preset>.<post>.nc.
 *
 * After an intentional output change, regenerate with `npm run test:update-snapshots` and review
 * the diff of the .nc files like any other code change.
 */
const SNAPSHOT_DIR = path.join(import.meta.dirname, '__snapshots__');
const UPDATE = process.env.UPDATE_SNAPSHOTS === '1';

// The program information header carries a date; pin it so snapshots stay stable.
const FIXED_PROGRAM_INFO = { date: '2000-01-01', appVersion: '0.0.0-test' };

const safeName = (value: string) => value.replace(/[^a-zA-Z0-9_-]+/g, '_');

for (const [presetKey, preset] of Object.entries(PART_PRESETS)) {
  for (const [postKey, post] of Object.entries(SHIPPED_POSTS)) {
    test(`G-code snapshot: ${presetKey} → ${postKey}`, () => {
      const result = compileCamProgram(
        preset.stock,
        preset.odProfile,
        preset.idProfile,
        preset.ops,
        DEFAULT_TOOLS,
        post,
        { programInfo: FIXED_PROGRAM_INFO }
      );
      const nc = `${result.lines.map((line) => line.text).join('\n')}\n`;
      const file = path.join(SNAPSHOT_DIR, `${safeName(presetKey)}.${safeName(postKey)}.nc`);

      if (UPDATE || !existsSync(file)) {
        mkdirSync(SNAPSHOT_DIR, { recursive: true });
        writeFileSync(file, nc);
        return;
      }
      const expected = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
      assert.equal(
        nc,
        expected,
        `NC output changed for ${presetKey} / ${postKey}. If intentional, run npm run test:update-snapshots.`
      );
    });
  }
}

test('G-code output is deterministic across repeated compiles', () => {
  const [presetKey] = Object.keys(PART_PRESETS);
  const [postKey] = Object.keys(SHIPPED_POSTS);
  const preset = PART_PRESETS[presetKey];
  const compile = () =>
    compileCamProgram(
      preset.stock,
      preset.odProfile,
      preset.idProfile,
      preset.ops,
      DEFAULT_TOOLS,
      SHIPPED_POSTS[postKey],
      { programInfo: FIXED_PROGRAM_INFO }
    )
      .lines.map((line) => line.text)
      .join('\n');
  assert.equal(compile(), compile());
});
