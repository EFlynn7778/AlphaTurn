import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Download,
  FileCode2,
  FileUp,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
  RotateCcw,
  Sliders,
  Terminal,
  Trash2,
} from 'lucide-react';
import { CompiledLine, ControllerDialect, PostConfig } from '../types/cam';
import { POST_CONCEPTS, POST_TOKEN_GROUPS, SHIPPED_POSTS } from '../data/latheData';
import { NumericInput } from './NumericInput';
import { renderSyntaxHighlightedGcode } from './BottomGcodeDock';

export const DEFAULT_POST_CODES: Array<{ key: string; label: string; def: string }> = [
  { key: 'rapid', label: 'Rapid Motion', def: 'G00' },
  { key: 'feed', label: 'Linear Feed', def: 'G01' },
  { key: 'arc_cw', label: 'CW Arc', def: 'G02' },
  { key: 'arc_ccw', label: 'CCW Arc', def: 'G03' },
  { key: 'css', label: 'CSS Mode', def: 'G96' },
  { key: 'rpm', label: 'Fixed RPM', def: 'G97' },
  { key: 'spindle_cw', label: 'Spindle CW', def: 'M03' },
  { key: 'spindle_ccw', label: 'Spindle CCW', def: 'M04' },
  { key: 'spindle_stop', label: 'Spindle Stop', def: 'M05' },
  { key: 'coolant_flood', label: 'Flood Coolant', def: 'M08' },
  { key: 'coolant_mist', label: 'Mist Coolant', def: 'M07' },
  { key: 'coolant_off', label: 'Coolant Off', def: 'M09' },
  { key: 'comp_off', label: 'Nose Comp Off', def: 'G40' },
  { key: 'comp_left', label: 'Nose Comp Left', def: 'G41' },
  { key: 'comp_right', label: 'Nose Comp Right', def: 'G42' },
  { key: 'cycle_cancel', label: 'Cycle Cancel', def: 'G80' },
  { key: 'feed_per_rev', label: 'Feed Mode', def: 'G99' },
  { key: 'units_mm', label: 'Metric Units', def: 'G21' },
  { key: 'units_inch', label: 'Inch Units', def: 'G20' },
  { key: 'plane_zx', label: 'Lathe ZX Plane', def: 'G18' },
  { key: 'work_offset_1', label: 'Work Offset 1', def: 'G54' },
  { key: 'program_end', label: 'Program End', def: 'M30' },
];

const DIALECT_PRESET_MAP: Record<ControllerDialect, string> = {
  FANUC_0I: 'fanuc_0i',
  FANUC_0T: 'fanuc_0t',
  HAAS_NGC: 'haas_ngc',
  LINUXCNC: 'linuxcnc_lathe',
  EXPANDED: 'fanuc_0i',
  GENERIC_PLAIN: 'generic_plain',
};

function resolveDefaultCode(key: string, dialect: ControllerDialect, fallback: string): string {
  if (key === 'feed_per_rev') {
    if (dialect === 'LINUXCNC') return 'G95';
    if (dialect === 'GENERIC_PLAIN') return 'G94';
  }
  return fallback;
}

function buildDefaultConceptMap(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of POST_CONCEPTS) {
    out[c.name] = c.defaultTemplate;
  }
  return out;
}

function formatIniMultiline(key: string, val: string): string {
  if (!val.includes('\n')) return `${key} = ${val}`;
  const indented = val
    .split('\n')
    .map((l, idx) => (idx === 0 ? l : `    ${l}`))
    .join('\n');
  return `${key} = ${indented}`;
}

export function serializePostToIni(post: PostConfig): string {
  const defaultConcepts = buildDefaultConceptMap();
  const concepts = { ...defaultConcepts, ...(post.concepts || {}) };
  const lines: string[] = [
    '[post]',
    `id = ${post.id || 'custom_post'}`,
    `name = ${post.name || 'Custom Lathe Post'}`,
    `dialect = ${post.dialect || 'FANUC_0I'}`,
    `prog_num = ${post.progNum || 'O1001'}`,
    `units = ${post.units || 'MM'}`,
    `x_mode = ${post.xMode === 'RAD' ? 'radius' : 'diameter'}`,
    `turret = ${post.turret === 'FRONT' ? 'front' : 'rear'}`,
    `t_digits = ${String(post.tDigits) === '5' ? '5' : '4'}`,
    `extension = ${post.fileExtension || '.nc'}`,
    '',
    '[settings]',
    `n_step = ${post.nStep ?? 10}`,
    `arc_style = ${post.arcFmt || 'R'}`,
    `use_css = ${Boolean(post.useCss)}`,
    `use_coolant = ${Boolean(post.useCoolant)}`,
    `use_canned = ${Boolean(post.useCanned)}`,
    `fanuc_0t_g71_type_ii = ${post.fanuc0tG71Type2 === true}`,
    `modal_words = ${post.useModalWords !== false}`,
    `program_info_header = ${post.programInfoHeader !== false}`,
    '',
    '[templates]',
    formatIniMultiline('header', post.header || ''),
    formatIniMultiline('tool_change', post.toolChange || ''),
    formatIniMultiline('footer', post.footer || ''),
    '',
    '[codes]',
    ...DEFAULT_POST_CODES.map((c) => {
      const def = resolveDefaultCode(c.key, post.dialect, c.def);
      return `${c.key} = ${post.codes?.[c.key] ?? def}`;
    }),
    '',
    '[concepts]',
  ];

  for (const c of POST_CONCEPTS) {
    const val = concepts[c.name] ?? '';
    lines.push(formatIniMultiline(c.name, val));
  }

  lines.push('');
  lines.push('[script]');
  lines.push(formatIniMultiline('js_hook', post.script || ''));

  return lines.join('\n');
}

export function parsePostIniText(rawText: string, fallbackBase?: PostConfig): PostConfig {
  const base = fallbackBase || SHIPPED_POSTS.fanuc_0i;
  const trimmedAll = rawText.trim();

  // Support importing raw PostConfig JSON files seamlessly as well
  if (trimmedAll.startsWith('{')) {
    const parsedJson = JSON.parse(trimmedAll) as Partial<PostConfig>;
    return {
      ...base,
      ...parsedJson,
      fanuc0tG71Type2: parsedJson.fanuc0tG71Type2 === true,
      shipped: false,
      codes: { ...(base.codes || {}), ...(parsedJson.codes || {}) },
      concepts: { ...buildDefaultConceptMap(), ...(parsedJson.concepts || {}) },
    };
  }

  const sections: Record<string, Record<string, string>> = {};
  let currentSection = '';
  let lastKey = '';

  const rawLines = rawText.replace(/\r\n/g, '\n').split('\n');
  for (const rawLine of rawLines) {
    const secMatch = rawLine.match(/^\s*\[([a-zA-Z0-9_-]+)\]\s*$/);
    if (secMatch) {
      currentSection = secMatch[1].toLowerCase();
      if (!sections[currentSection]) sections[currentSection] = {};
      lastKey = '';
      continue;
    }
    if (!currentSection) continue;

    // Continuation line (indented by >= 2 spaces or tab) for multi-line templates/concepts/script
    if (lastKey && (/^( {2,}|\t)/.test(rawLine) || (rawLine.trim() === '' && currentSection === 'script'))) {
      const strippedIndent = rawLine.replace(/^( {4}| {2}|\t)/, '');
      sections[currentSection][lastKey] += `\n${strippedIndent}`;
      continue;
    }

    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (
      (trimmed.startsWith('#') || trimmed.startsWith(';')) &&
      currentSection !== 'templates' &&
      currentSection !== 'concepts' &&
      currentSection !== 'script'
    ) {
      continue;
    }

    const eqIdx = rawLine.indexOf('=');
    if (eqIdx > 0) {
      const key = rawLine.slice(0, eqIdx).trim();
      const val = rawLine.slice(eqIdx + 1).replace(/^\s?/, '');
      sections[currentSection][key] = val;
      lastKey = key;
    }
  }

  const pSec = sections.post || {};
  const sSec = sections.settings || {};
  const tSec = sections.templates || {};
  const cSec = sections.codes || {};
  const conSec = sections.concepts || {};
  const scrSec = sections.script || {};

  const validDialects: ControllerDialect[] = [
    'FANUC_0I',
    'FANUC_0T',
    'HAAS_NGC',
    'LINUXCNC',
    'EXPANDED',
    'GENERIC_PLAIN',
  ];
  const rawDialect = (pSec.dialect || '').trim().toUpperCase() as ControllerDialect;
  const dialect: ControllerDialect = validDialects.includes(rawDialect)
    ? rawDialect
    : base.dialect;

  const dialectRef = SHIPPED_POSTS[DIALECT_PRESET_MAP[dialect]] || base;
  const unitsUpper = (pSec.units || dialectRef.units || 'MM').trim().toUpperCase();
  const units: 'MM' | 'INCH' = unitsUpper === 'INCH' || unitsUpper === 'IN' ? 'INCH' : 'MM';

  const xRaw = (pSec.x_mode || '').trim().toLowerCase();
  const xMode: 'DIA' | 'RAD' =
    xRaw === 'radius' || xRaw === 'rad'
      ? 'RAD'
      : xRaw === 'diameter' || xRaw === 'dia'
      ? 'DIA'
      : dialectRef.xMode;

  const turRaw = (pSec.turret || '').trim().toLowerCase();
  const turret: 'REAR' | 'FRONT' =
    turRaw === 'front' ? 'FRONT' : turRaw === 'rear' ? 'REAR' : dialectRef.turret;

  const tDigits: '4' | '5' = String(pSec.t_digits).trim() === '5' ? '5' : '4';

  const arcRaw = (sSec.arc_style || '').trim().toUpperCase();
  const arcFmt: 'R' | 'IK' = arcRaw === 'IK' ? 'IK' : arcRaw === 'R' ? 'R' : dialectRef.arcFmt;

  const parseBool = (val: string | undefined, def: boolean): boolean => {
    if (val === undefined) return def;
    const v = val.trim().toLowerCase();
    if (v === 'true' || v === '1' || v === 'yes' || v === 'on') return true;
    if (v === 'false' || v === '0' || v === 'no' || v === 'off') return false;
    return def;
  };

  const nStepParsed = Number(sSec.n_step);
  const nStep = Number.isFinite(nStepParsed) && nStepParsed >= 0 ? Math.round(nStepParsed) : dialectRef.nStep;

  let ext = (pSec.extension || dialectRef.fileExtension || '.nc').trim();
  if (ext && !ext.startsWith('.')) ext = `.${ext}`;

  const mergedCodes: Record<string, string> = { ...(dialectRef.codes || {}) };
  for (const [k, v] of Object.entries(cSec)) {
    if (v.trim()) mergedCodes[k.trim()] = v.trim();
  }

  const mergedConcepts: Record<string, string> = {
    ...buildDefaultConceptMap(),
    ...(dialectRef.concepts || {}),
  };
  for (const [k, v] of Object.entries(conSec)) {
    mergedConcepts[k.trim()] = v;
  }

  return {
    id: (pSec.id || `imported_${Date.now().toString().slice(-4)}`).trim(),
    name: (pSec.name || 'Imported Post').trim(),
    shipped: false,
    fileExtension: ext || '.nc',
    dialect,
    progNum: (pSec.prog_num || dialectRef.progNum || 'O1001').trim(),
    units,
    xMode,
    turret,
    arcFmt,
    tDigits,
    nStep,
    useCss: parseBool(sSec.use_css, dialectRef.useCss),
    useCanned: parseBool(sSec.use_canned, dialectRef.useCanned),
    fanuc0tG71Type2: parseBool(sSec.fanuc_0t_g71_type_ii, false),
    useCoolant: parseBool(sSec.use_coolant, dialectRef.useCoolant),
    useModalWords: parseBool(sSec.modal_words, dialectRef.useModalWords !== false),
    programInfoHeader: parseBool(sSec.program_info_header, true),
    header: tSec.header !== undefined ? tSec.header : dialectRef.header,
    toolChange: tSec.tool_change !== undefined ? tSec.tool_change : dialectRef.toolChange,
    footer: tSec.footer !== undefined ? tSec.footer : dialectRef.footer,
    codes: mergedCodes,
    concepts: mergedConcepts,
    script: scrSec.js_hook !== undefined ? scrSec.js_hook : dialectRef.script,
  };
}

export function renderConceptPreview(template: string, vars: Record<string, string>): string {
  if (!template.trim()) return '(empty — no output emitted for this concept)';
  return template
    .split('\n')
    .map((line) => {
      const withOptionals = line.replace(/\[([^\]]+)\]/g, (_m, innerGroup: string) => {
        let missing = false;
        const expanded = innerGroup.replace(/<([^>]+)>/g, (_t, tokenKey: string) => {
          const val = vars[tokenKey.trim()];
          if (!val) {
            missing = true;
            return '';
          }
          return val;
        });
        return missing ? '' : expanded;
      });
      return withOptionals
        .replace(/<([^>]+)>/g, (_m, tokenKey: string) => {
          const val = vars[tokenKey.trim()];
          return val !== undefined ? val : `<${tokenKey}>`;
        })
        .replace(/\s+/g, ' ')
        .trim();
    })
    .filter(Boolean)
    .join('\n');
}

export interface PostEditorViewProps {
  postConfig: PostConfig;
  setPostConfig: (next: PostConfig) => void;
  defaultPostHook: string;
  userPosts?: Record<string, PostConfig>;
  setUserPosts?: React.Dispatch<React.SetStateAction<Record<string, PostConfig>>>;
  compiledLines?: CompiledLine[];
  hookError?: string | null;
  onDownloadNc?: () => void;
  initialSection?: string | null;
}

export const PostEditorView: React.FC<PostEditorViewProps> = ({
  postConfig,
  setPostConfig,
  defaultPostHook,
  userPosts = {},
  setUserPosts,
  compiledLines = [],
  hookError = null,
  onDownloadNc,
  initialSection = null,
}) => {
  const initialConceptMap = useMemo(() => buildDefaultConceptMap(), []);

  const [shippedOverrides, setShippedOverrides] = useState<Record<string, PostConfig>>(() => {
    const out: Record<string, PostConfig> = {};
    Object.entries(SHIPPED_POSTS).forEach(([id, p]) => {
      out[id] = {
        ...p,
        concepts: { ...initialConceptMap, ...(p.concepts || {}) },
      };
    });
    if (postConfig.id && SHIPPED_POSTS[postConfig.id]) {
      out[postConfig.id] = {
        ...postConfig,
        concepts: { ...initialConceptMap, ...(postConfig.concepts || {}) },
      };
    }
    return out;
  });

  const postsMap = useMemo<Record<string, PostConfig>>(() => {
    const merged: Record<string, PostConfig> = { ...shippedOverrides };
    Object.entries(userPosts).forEach(([id, p]) => {
      merged[id] = {
        ...p,
        id,
        shipped: false,
        concepts: { ...initialConceptMap, ...(p.concepts || {}) },
      };
    });
    if (postConfig.id && !merged[postConfig.id]) {
      merged[postConfig.id] = {
        ...postConfig,
        concepts: { ...initialConceptMap, ...(postConfig.concepts || {}) },
      };
    }
    return merged;
  }, [shippedOverrides, userPosts, postConfig, initialConceptMap]);

  const [selectedPostId, setSelectedPostId] = useState<string>(postConfig.id || 'fanuc_0i');
  const [selectedSection, setSelectedSection] = useState<string>(initialSection || '__settings__');
  const [showLiveNcPanel, setShowLiveNcPanel] = useState<boolean>(true);
  const [copiedIni, setCopiedIni] = useState<boolean>(false);
  const [copiedNc, setCopiedNc] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [confirmDeleteArmed, setConfirmDeleteArmed] = useState<boolean>(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const lastSyncedPostRef = useRef<PostConfig | null>(null);
  const [leftPaneWidth, setLeftPaneWidth] = useState<number>(310);
  const [rightPaneWidth, setRightPaneWidth] = useState<number>(400);
  const paneResizeRef = useRef<{
    side: 'LEFT' | 'RIGHT';
    startX: number;
    startWidth: number;
  } | null>(null);
  const [activePaneResize, setActivePaneResize] = useState<'LEFT' | 'RIGHT' | null>(null);

  const startPaneResize = (
    e: React.PointerEvent<HTMLDivElement>,
    side: 'LEFT' | 'RIGHT',
    startWidth: number
  ) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    paneResizeRef.current = { side, startX: e.clientX, startWidth };
    setActivePaneResize(side);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = paneResizeRef.current;
      if (!drag) return;
      if (drag.side === 'LEFT') {
        const next = Math.max(240, Math.min(480, Math.round(drag.startWidth + (e.clientX - drag.startX))));
        setLeftPaneWidth(next);
      } else {
        const next = Math.max(280, Math.min(620, Math.round(drag.startWidth + (drag.startX - e.clientX))));
        setRightPaneWidth(next);
      }
    };
    const onStop = () => {
      if (!paneResizeRef.current) return;
      paneResizeRef.current = null;
      setActivePaneResize(null);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onStop);
    window.addEventListener('pointercancel', onStop);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onStop);
      window.removeEventListener('pointercancel', onStop);
    };
  }, []);

  useEffect(() => {
    if (initialSection) {
      setSelectedSection(initialSection);
    }
  }, [initialSection]);

  useEffect(() => {
    if (lastSyncedPostRef.current === postConfig) return;
    lastSyncedPostRef.current = postConfig;
    const incomingId = postConfig.id || 'fanuc_0i';
    setSelectedPostId(incomingId);
    setConfirmDeleteArmed(false);
    if (SHIPPED_POSTS[incomingId]) {
      setShippedOverrides((prev) => ({
        ...prev,
        [incomingId]: {
          ...postConfig,
          id: incomingId,
          concepts: { ...initialConceptMap, ...(postConfig.concepts || {}) },
        },
      }));
    }
  }, [postConfig, initialConceptMap]);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setStatusMessage({ kind, text });
    setTimeout(() => {
      setStatusMessage((cur) => (cur?.text === text ? null : cur));
    }, 2800);
  };

  const activePost = postsMap[selectedPostId] || Object.values(postsMap)[0];
  const activeConceptMeta = POST_CONCEPTS.find((c) => c.name === selectedSection);
  const currentConcepts = activePost.concepts || initialConceptMap;

  const persistUpdatedPost = (targetId: string, updated: PostConfig) => {
    lastSyncedPostRef.current = updated;
    if (SHIPPED_POSTS[targetId] && updated.shipped !== false) {
      setShippedOverrides((prev) => ({ ...prev, [targetId]: updated }));
    } else if (setUserPosts) {
      setUserPosts((prev) => ({ ...prev, [targetId]: { ...updated, id: targetId, shipped: false } }));
    } else {
      setShippedOverrides((prev) => ({ ...prev, [targetId]: updated }));
    }
    setPostConfig(updated);
  };

  const updateActivePost = (updater: (prev: PostConfig) => PostConfig) => {
    const base = postsMap[selectedPostId] || activePost;
    const updated = updater(base);
    persistUpdatedPost(selectedPostId, updated);
  };

  const handleSaveAsCopy = () => {
    const copyId = `${selectedPostId.replace(/_copy_\d+$/, '')}_copy_${Date.now().toString().slice(-4)}`;
    const copyPost: PostConfig = {
      ...activePost,
      id: copyId,
      name: `${(activePost.name || 'Post').replace(/\s*\(Workshop Copy\)$/i, '')} (Workshop Copy)`,
      shipped: false,
      codes: { ...(activePost.codes || {}) },
      concepts: { ...currentConcepts },
    };
    if (setUserPosts) {
      setUserPosts((prev) => ({ ...prev, [copyId]: copyPost }));
    } else {
      setShippedOverrides((prev) => ({ ...prev, [copyId]: copyPost }));
    }
    lastSyncedPostRef.current = copyPost;
    setSelectedPostId(copyId);
    setConfirmDeleteArmed(false);
    setPostConfig(copyPost);
    showToast('ok', `Saved custom post "${copyPost.name}"`);
  };

  const handleResetFactoryPost = () => {
    const factory = SHIPPED_POSTS[selectedPostId];
    if (!factory) return;
    const restored: PostConfig = {
      ...factory,
      codes: { ...(factory.codes || {}) },
      concepts: { ...initialConceptMap, ...(factory.concepts || {}) },
    };
    setShippedOverrides((prev) => ({ ...prev, [selectedPostId]: restored }));
    lastSyncedPostRef.current = restored;
    setPostConfig(restored);
    showToast('ok', `Restored ${factory.name} factory settings`);
  };

  const handleDeleteUserPost = () => {
    if (activePost.shipped || SHIPPED_POSTS[selectedPostId]) return;
    const deletingName = activePost.name || selectedPostId;
    if (setUserPosts) {
      setUserPosts((prev) => {
        const next = { ...prev };
        delete next[selectedPostId];
        return next;
      });
    }
    const fallback = shippedOverrides.fanuc_0i || SHIPPED_POSTS.fanuc_0i;
    lastSyncedPostRef.current = fallback;
    setSelectedPostId('fanuc_0i');
    setConfirmDeleteArmed(false);
    setPostConfig(fallback);
    showToast('ok', `Deleted "${deletingName}"`);
  };

  const handleSyncTemplatesToDialect = () => {
    const refId = DIALECT_PRESET_MAP[activePost.dialect] || 'fanuc_0i';
    const refPost = SHIPPED_POSTS[refId] || SHIPPED_POSTS.fanuc_0i;
    updateActivePost((p) => ({
      ...p,
      header: refPost.header,
      toolChange: refPost.toolChange,
      footer: refPost.footer,
      fileExtension: refPost.fileExtension || p.fileExtension,
      codes: { ...(refPost.codes || {}) },
      concepts: { ...initialConceptMap, ...(refPost.concepts || {}) },
      script: refPost.script,
    }));
    showToast('ok', `Synced templates & codes to ${activePost.dialect}`);
  };

  const handleDownloadIni = () => {
    const content = serializePostToIni(activePost);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeSlug = (activePost.id || activePost.name || 'custom_post')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .toLowerCase();
    a.download = `${safeSlug}.post.ini`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('ok', `Downloaded ${safeSlug}.post.ini`);
  };

  const handleImportPostFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        if (typeof reader.result !== 'string') return;
        const parsed = parsePostIniText(reader.result, activePost);
        const baseSlug = file.name
          .replace(/\.(post\.ini|ini|json|txt)$/i, '')
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .toLowerCase();
        const uniqueId =
          !SHIPPED_POSTS[parsed.id || ''] && parsed.id && !postsMap[parsed.id]
            ? parsed.id
            : `${baseSlug || 'imported_post'}_${Date.now().toString().slice(-4)}`;
        const importedPost: PostConfig = {
          ...parsed,
          id: uniqueId,
          name: parsed.name || file.name.replace(/\.(post\.ini|ini|json|txt)$/i, ''),
          shipped: false,
        };
        if (setUserPosts) {
          setUserPosts((prev) => ({ ...prev, [uniqueId]: importedPost }));
        } else {
          setShippedOverrides((prev) => ({ ...prev, [uniqueId]: importedPost }));
        }
        lastSyncedPostRef.current = importedPost;
        setSelectedPostId(uniqueId);
        setConfirmDeleteArmed(false);
        setPostConfig(importedPost);
        showToast('ok', `Imported post "${importedPost.name}"`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast('err', `Import failed: ${msg}`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleInsertToken = (token: string) => {
    if (selectedSection === '__settings__' || selectedSection === '__js_hook__') return;
    const currentText = currentConcepts[selectedSection] || '';
    const el = textareaRef.current;
    if (el) {
      const start = el.selectionStart ?? currentText.length;
      const end = el.selectionEnd ?? currentText.length;
      const nextText = currentText.slice(0, start) + token + currentText.slice(end);
      updateActivePost((p) => ({
        ...p,
        concepts: { ...(p.concepts || initialConceptMap), [selectedSection]: nextText },
      }));
      setTimeout(() => {
        el.focus();
        el.setSelectionRange(start + token.length, start + token.length);
      }, 0);
    } else {
      updateActivePost((p) => ({
        ...p,
        concepts: { ...(p.concepts || initialConceptMap), [selectedSection]: currentText + token },
      }));
    }
  };

  // Build live token context so [codes] & [post] edits reflect immediately in Concept Sample 1 & Sample 2
  const liveSampleContext = useMemo<Record<string, string>>(() => {
    const codeVars: Record<string, string> = {};
    for (const c of DEFAULT_POST_CODES) {
      const def = resolveDefaultCode(c.key, activePost.dialect, c.def);
      codeVars[`code ${c.key}`] = activePost.codes?.[c.key] ?? def;
    }
    codeVars['code units_active'] =
      activePost.units === 'INCH' ? codeVars['code units_inch'] : codeVars['code units_mm'];
    const tSample = String(activePost.tDigits) === '5' ? 'T01001' : 'T0101';
    return {
      ...codeVars,
      'program number': activePost.progNum || 'O1001',
      'post name safe': (activePost.name || activePost.dialect || 'POST')
        .replace(/[()]/g, '')
        .toUpperCase(),
      units: activePost.units || 'MM',
      'tool code': tSample,
      'code tap_cycle':
        activePost.dialect === 'LINUXCNC'
          ? 'G33.1'
          : activePost.dialect === 'HAAS_NGC'
          ? 'G84'
          : 'G84',
    };
  }, [activePost]);

  const sample1Vars = useMemo(
    () => ({ ...(activeConceptMeta?.sampleVarsPresent || {}), ...liveSampleContext }),
    [activeConceptMeta, liveSampleContext]
  );
  const sample2Vars = useMemo(
    () => ({ ...(activeConceptMeta?.sampleVarsModal || {}), ...liveSampleContext }),
    [activeConceptMeta, liveSampleContext]
  );

  const isShippedPost = Boolean(SHIPPED_POSTS[selectedPostId]);

  return (
    <div className="flex-1 min-w-[1100px] flex overflow-hidden bg-tc-s1">
      <input
        ref={importFileInputRef}
        type="file"
        accept=".ini,.json,.txt"
        onChange={handleImportPostFile}
        className="hidden"
      />

      {/* Left Column: Post Selector, Import/Export & Concept List */}
      <div
        style={{ width: `${leftPaneWidth}px` }}
        className="shrink-0 bg-tc-s4 flex flex-col overflow-hidden"
      >
        <div className="p-3 border-b border-tc-b2 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-tc-fg3">Postprocessor Profile</span>
            <span className="text-[11px] font-mono text-tc-fg4 tabular-nums">
              {isShippedPost ? 'Shipped' : 'Custom'} · {activePost.dialect}
            </span>
          </div>

          <select
            aria-label="Active postprocessor profile"
            value={selectedPostId}
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedPostId(nextId);
              setConfirmDeleteArmed(false);
              if (postsMap[nextId]) {
                lastSyncedPostRef.current = postsMap[nextId];
                setPostConfig(postsMap[nextId]);
              }
            }}
            className="w-full bg-tc-s1 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1 focus:border-tc-amber focus:outline-none"
          >
            <optgroup label="Shipped Controller Posts">
              {Object.keys(SHIPPED_POSTS).map((id) => {
                const p = postsMap[id] || SHIPPED_POSTS[id];
                return (
                  <option key={id} value={id}>
                    {p.name || id} ({p.xMode === 'DIA' ? 'ØX' : 'RX'} · {p.units})
                  </option>
                );
              })}
            </optgroup>
            {Object.keys(postsMap).some((id) => !SHIPPED_POSTS[id]) && (
              <optgroup label="Custom Workshop Posts">
                {Object.entries(postsMap)
                  .filter(([id]) => !SHIPPED_POSTS[id])
                  .map(([id, p]) => (
                    <option key={id} value={id}>
                      {p.name || id} ({p.xMode === 'DIA' ? 'ØX' : 'RX'} · {p.units})
                    </option>
                  ))}
              </optgroup>
            )}
          </select>

          {/* Primary Post File Actions */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={handleSaveAsCopy}
              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Duplicate current postprocessor as an editable custom workshop post"
            >
              <Plus className="w-3.5 h-3.5 text-tc-amber" />
              Save as Copy
            </button>
            <button
              type="button"
              onClick={() => importFileInputRef.current?.click()}
              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg3 hover:text-tc-fg1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Import a .post.ini or .json postprocessor file"
            >
              <FileUp className="w-3.5 h-3.5 text-tc-sky" />
              Import .ini
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleDownloadIni}
              className="flex-1 flex items-center justify-center gap-1.5 px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[11px] font-mono text-tc-fg3 hover:text-tc-fg1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Download full .post.ini configuration file"
            >
              <Download className="w-3 h-3 text-tc-amber" />
              Download .ini
            </button>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(serializePostToIni(activePost));
                setCopiedIni(true);
                setTimeout(() => setCopiedIni(false), 1800);
              }}
              className="flex items-center justify-center gap-1 px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[11px] font-mono text-tc-fg4 hover:text-tc-fg1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Copy .post.ini text to clipboard"
            >
              {copiedIni ? (
                <Check className="w-3 h-3 text-tc-emerald" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              Copy
            </button>

            {isShippedPost ? (
              <button
                type="button"
                onClick={handleResetFactoryPost}
                className="flex items-center justify-center gap-1 px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[11px] font-mono text-tc-fg4 hover:text-tc-fg1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title="Reset shipped postprocessor back to factory defaults"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            ) : confirmDeleteArmed ? (
              <button
                type="button"
                onClick={handleDeleteUserPost}
                className="flex items-center justify-center gap-1 px-2 py-1 bg-red-500/15 dark:bg-red-950/70 hover:bg-red-500/25 dark:hover:bg-red-900/80 border border-red-500/60 rounded-sm text-[11px] font-mono text-red-800 dark:text-red-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title="Click again to permanently delete custom post"
              >
                <Trash2 className="w-3 h-3 text-red-600 dark:text-red-400" />
                Confirm
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteArmed(true)}
                className="flex items-center justify-center gap-1 px-2 py-1 bg-tc-s5 hover:bg-red-500/10 dark:bg-red-950/40 border border-tc-b3 hover:border-red-500/40 rounded-sm text-[11px] font-mono text-tc-fg4 hover:text-red-800 dark:hover:text-red-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title="Delete custom workshop post"
              >
                <Trash2 className="w-3 h-3" />
                Delete
              </button>
            )}
          </div>

          {statusMessage && (
            <div
              className={`px-2.5 py-1.5 rounded-sm border text-[11px] font-mono ${
                statusMessage.kind === 'err'
                  ? 'bg-red-500/10 dark:bg-red-950/40 border-red-500/40 text-red-800 dark:text-red-200'
                  : 'bg-tc-s1 border-tc-emerald/40 text-tc-emerald-hi'
              }`}
            >
              {statusMessage.text}
            </div>
          )}
        </div>

        <div className="px-3 py-2 border-b border-tc-b2 flex items-center justify-between text-[11px] font-medium text-tc-fg4">
          <span className="text-tc-amber">Configuration &amp; Concepts</span>
          <span className="font-mono text-[10px] text-tc-fg5 tabular-nums">
            {POST_CONCEPTS.length} concepts
          </span>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-tc-b1">
          <button
            type="button"
            onClick={() => setSelectedSection('__settings__')}
            className={`w-full text-left px-3 py-2.5 flex items-center justify-between transition-colors cursor-pointer ${
              selectedSection === '__settings__'
                ? 'bg-tc-s6 text-tc-amber'
                : 'text-tc-fg3 hover:bg-tc-s5'
            }`}
          >
            <span className="flex items-center gap-2 text-xs font-medium whitespace-nowrap">
              <Sliders className="w-3.5 h-3.5 text-tc-amber shrink-0" />
              Controller &amp; Codes
            </span>
            <span className="text-[10px] font-mono text-tc-fg5 tabular-nums">
              {activePost.xMode} · T{activePost.tDigits}
            </span>
          </button>

          {POST_CONCEPTS.map((c) => {
            const hasTemplate = Boolean((currentConcepts[c.name] || '').trim());
            const isSelected = selectedSection === c.name;
            return (
              <button
                key={c.name}
                type="button"
                onClick={() => setSelectedSection(c.name)}
                className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-tc-s6 text-tc-fg1'
                    : 'text-tc-fg4 hover:bg-tc-s5'
                }`}
              >
                <div className="min-w-0">
                  <div
                    className={`text-xs font-medium font-mono truncate ${
                      isSelected ? 'text-tc-amber' : 'text-tc-fg2'
                    }`}
                  >
                    {c.name}
                  </div>
                  <div className="text-[10px] text-tc-sky truncate">{c.description}</div>
                </div>
                <span
                  className={`text-[10px] font-mono shrink-0 ${
                    hasTemplate ? 'text-tc-emerald' : 'text-tc-fg5'
                  }`}
                >
                  {hasTemplate ? 'active' : 'default'}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setSelectedSection('__js_hook__')}
            className={`w-full text-left px-3 py-2.5 flex items-center justify-between transition-colors cursor-pointer ${
              selectedSection === '__js_hook__'
                ? 'bg-tc-s6 text-tc-sky'
                : 'text-tc-fg3 hover:bg-tc-s5'
            }`}
          >
            <span className="flex items-center gap-2 text-xs font-medium whitespace-nowrap">
              <FileCode2 className="w-3.5 h-3.5 text-tc-sky shrink-0" />
              JavaScript Post Hook
            </span>
            <span
              className={`text-[10px] font-mono ${
                hookError ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-tc-sky'
              }`}
            >
              {hookError ? 'error' : 'onBlock()'}
            </span>
          </button>
        </div>
      </div>

      {/* Left Pane Drag Resize Splitter */}
      <div
        onPointerDown={(e) => startPaneResize(e, 'LEFT', leftPaneWidth)}
        onDoubleClick={() => setLeftPaneWidth(310)}
        title="Drag to resize Postprocessor Concepts sidebar (double-click to reset)"
        className={`relative z-20 w-1 shrink-0 cursor-col-resize select-none transition-colors after:content-[''] after:absolute after:-inset-x-1.5 after:inset-y-0 ${
          activePaneResize === 'LEFT' ? 'bg-[#f59e0b]' : 'bg-tc-s7 hover:bg-[#f59e0b]'
        }`}
      />

      {/* Center Editor Pane */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Top Editor Context Bar */}
        <div className="h-10 px-4 border-b border-tc-b2 bg-tc-s4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0 text-xs text-tc-fg4">
            <span className="font-semibold text-tc-fg1 truncate">
              {activePost.name || selectedPostId}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-[11px] text-tc-fg5 truncate">
              {selectedSection === '__settings__'
                ? 'Controller Dialect & Modal Codes'
                : selectedSection === '__js_hook__'
                ? 'JavaScript Runtime Hook'
                : `Concept: ${selectedSection}`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowLiveNcPanel((v) => !v)}
            className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg3 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            title="Toggle live compiled G-code preview pane"
          >
            {showLiveNcPanel ? (
              <>
                <PanelRightClose className="w-3.5 h-3.5 text-tc-amber" />
                Hide Live NC
              </>
            ) : (
              <>
                <PanelRightOpen className="w-3.5 h-3.5 text-tc-amber" />
                Show Live NC ({compiledLines.length})
              </>
            )}
          </button>
        </div>

        {selectedSection === '__settings__' ? (
          <div className="flex-1 p-5 overflow-y-auto space-y-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-tc-fg1">
                  Controller Dialect &amp; Format Settings
                </h2>
                <p className="text-xs text-tc-amber mt-0.5">
                  Configure coordinate scaling, turret geometry, tool word digits, canned cycle formatting, and G/M code mappings.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSyncTemplatesToDialect}
                className="px-2.5 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg3 hover:text-tc-fg1 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                title="Load standard header, tool-change, footer, and modal codes for the selected controller dialect"
              >
                <RefreshCw className="w-3.5 h-3.5 text-tc-amber" />
                Sync Templates to Dialect
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3.5">
              <div>
                <label className="block text-[11px] font-medium text-tc-amber mb-1">
                  Post Name
                </label>
                <input
                  type="text"
                  value={activePost.name || ''}
                  onChange={(e) => updateActivePost((p) => ({ ...p, name: e.target.value }))}
                  className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1 focus:border-tc-amber focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-tc-amber mb-1">
                  Program Number
                </label>
                <input
                  type="text"
                  value={activePost.progNum}
                  onChange={(e) => updateActivePost((p) => ({ ...p, progNum: e.target.value }))}
                  className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1 focus:border-tc-amber focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-tc-amber mb-1">
                  Controller Dialect
                </label>
                <select
                  aria-label="Controller dialect"
                  value={activePost.dialect}
                  onChange={(e) =>
                    updateActivePost((p) => ({
                      ...p,
                      dialect: e.target.value as ControllerDialect,
                    }))
                  }
                  className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1 focus:border-tc-amber focus:outline-none"
                >
                  <option value="FANUC_0I">Fanuc 0i-TF / 31i-T (2-Line G71/G76)</option>
                  <option value="FANUC_0T">Fanuc 0T (System A)</option>
                  <option value="HAAS_NGC">Haas NGC Lathe (1-Line G76 / G84 / G184)</option>
                  <option value="LINUXCNC">LinuxCNC Lathe (G7/G8 · G95 · G33.1)</option>
                  <option value="EXPANDED">Expanded Longhand G00/G01/G02/G03 (G99)</option>
                  <option value="GENERIC_PLAIN">Generic 2-Axis Plain G-Code (G94 Feed/Min)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-tc-amber mb-1">
                  Output Program Units
                </label>
                <select
                  value={activePost.units}
                  onChange={(e) => {
                    const nextUnits = e.target.value as 'MM' | 'INCH';
                    updateActivePost((p) => {
                      const targetCode = nextUnits === 'INCH' ? 'G20' : 'G21';
                      const oldCode = nextUnits === 'INCH' ? /\bG21\b/g : /\bG20\b/g;
                      return {
                        ...p,
                        units: nextUnits,
                        header: (p.header || '').replace(oldCode, targetCode),
                      };
                    });
                  }}
                  className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1 focus:border-tc-amber focus:outline-none"
                >
                  <option value="MM">Metric (MM · G21)</option>
                  <option value="INCH">Imperial (INCH · G20)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-tc-amber mb-1">
                  X Coordinate Mode
                </label>
                <select
                  value={activePost.xMode}
                  onChange={(e) =>
                    updateActivePost((p) => ({
                      ...p,
                      xMode: e.target.value as 'DIA' | 'RAD',
                    }))
                  }
                  className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1 focus:border-tc-amber focus:outline-none"
                >
                  <option value="DIA">Diameter Programming (G7 / ØX)</option>
                  <option value="RAD">Radius Programming (G8 / RX)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-tc-amber mb-1">
                  Circular Arc Format (G02/G03)
                </label>
                <select
                  value={activePost.arcFmt}
                  onChange={(e) =>
                    updateActivePost((p) => ({
                      ...p,
                      arcFmt: e.target.value as 'R' | 'IK',
                    }))
                  }
                  className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1 focus:border-tc-amber focus:outline-none"
                >
                  <option value="R">R Radius Word</option>
                  <option value="IK">Incremental I / K Center Vectors</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-tc-amber mb-1">
                  Lathe Turret Architecture
                </label>
                <select
                  value={activePost.turret || 'REAR'}
                  onChange={(e) =>
                    updateActivePost((p) => ({
                      ...p,
                      turret: e.target.value as 'REAR' | 'FRONT',
                    }))
                  }
                  className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1 focus:border-tc-amber focus:outline-none"
                >
                  <option value="REAR">Slant-Bed Rear Turret (+X · Inverted RH M03)</option>
                  <option value="FRONT">Conventional Front Turret (-X · Face-Up RH M03)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-tc-amber mb-1">
                  Tool Word Digits
                </label>
                <select
                  aria-label="Tool word digits"
                  value={String(activePost.tDigits || '4')}
                  onChange={(e) =>
                    updateActivePost((p) => ({
                      ...p,
                      tDigits: e.target.value === '5' ? '5' : '4',
                    }))
                  }
                  className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1 focus:border-tc-amber focus:outline-none"
                >
                  <option value="4">4-Digit Tool + Offset (T0101)</option>
                  <option value="5">5-Digit Station + Offset (T00101)</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-tc-amber mb-1">
                    File Extension
                  </label>
                  <input
                    type="text"
                    value={activePost.fileExtension || '.nc'}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      const ext = raw ? (raw.startsWith('.') ? raw : `.${raw}`) : '.nc';
                      updateActivePost((p) => ({ ...p, fileExtension: ext }));
                    }}
                    className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1 focus:border-tc-amber focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-tc-amber mb-1">
                    N-Step (0 = Off)
                  </label>
                  <NumericInput
                    value={activePost.nStep}
                    onChangeValue={(val) =>
                      updateActivePost((p) => ({ ...p, nStep: Math.max(0, Math.round(val)) }))
                    }
                    className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1 tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              <label className="flex items-center gap-2 text-xs text-tc-fg1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activePost.useCss}
                  onChange={(e) =>
                    updateActivePost((p) => ({ ...p, useCss: e.target.checked }))
                  }
                  className="accent-[#f59e0b]"
                />
                <span>Constant Surface Speed (G96)</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-tc-fg1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activePost.useCanned}
                  onChange={(e) =>
                    updateActivePost((p) => ({ ...p, useCanned: e.target.checked }))
                  }
                  className="accent-[#f59e0b]"
                />
                <span>Canned Cycles (G71/G76/G84)</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-tc-fg1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activePost.useCoolant}
                  onChange={(e) =>
                    updateActivePost((p) => ({ ...p, useCoolant: e.target.checked }))
                  }
                  className="accent-[#f59e0b]"
                />
                <span>Coolant Codes (M08/M09)</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-tc-fg1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activePost.useModalWords !== false}
                  onChange={(e) =>
                    updateActivePost((p) => ({ ...p, useModalWords: e.target.checked }))
                  }
                  className="accent-[#f59e0b]"
                />
                <span>Modal Word Suppression (G/X/Z/F)</span>
              </label>
              <label
                className="flex items-center gap-2 text-xs text-tc-fg1 cursor-pointer"
                title="Comment block after the program number: part no., revision, material, programmer, date and post / AlphaTurn version (set part no., revision and programmer in Setup)"
              >
                <input
                  type="checkbox"
                  checked={activePost.programInfoHeader !== false}
                  onChange={(e) =>
                    updateActivePost((p) => ({ ...p, programInfoHeader: e.target.checked }))
                  }
                  className="accent-[#f59e0b]"
                />
                <span>Program Info Header (part, rev, date, post)</span>
              </label>
            </div>

            {activePost.dialect === 'FANUC_0T' && (
              <div className="rounded-sm border border-tc-b2 bg-tc-s4 p-3">
                <label className="flex items-center gap-2 text-xs font-medium text-tc-fg1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activePost.fanuc0tG71Type2 === true}
                    onChange={(e) =>
                      updateActivePost((p) => ({ ...p, fanuc0tG71Type2: e.target.checked }))
                    }
                    className="accent-[#f59e0b]"
                  />
                  FANUC 0T G71 Type II pocket roughing option
                </label>
                <p className="mt-1 text-[11px] text-tc-fg2">
                  Enable only when the control has the multiple repetitive cycle addition. Type II
                  requires a monotonic Z profile, no more than 10 pockets, zero Z finish allowance,
                  and standard roughing order.
                </p>
              </div>
            )}

            <div className="grid grid-cols-3 gap-3.5 pt-1">
              <div>
                <label className="block text-[11px] font-medium text-tc-amber mb-1">
                  Program Header Template
                </label>
                <textarea
                  rows={5}
                  value={activePost.header}
                  onChange={(e) => updateActivePost((p) => ({ ...p, header: e.target.value }))}
                  spellCheck={false}
                  className="w-full bg-tc-s4 border border-tc-b2 rounded-sm p-2.5 text-xs font-mono text-tc-fg1 focus:border-tc-amber focus:outline-none leading-relaxed"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-tc-amber mb-1">
                  Tool Change Sequence Template
                </label>
                <textarea
                  rows={5}
                  value={activePost.toolChange}
                  onChange={(e) => updateActivePost((p) => ({ ...p, toolChange: e.target.value }))}
                  spellCheck={false}
                  className="w-full bg-tc-s4 border border-tc-b2 rounded-sm p-2.5 text-xs font-mono text-tc-fg1 focus:border-tc-amber focus:outline-none leading-relaxed"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-tc-amber mb-1">
                  Program Footer Template
                </label>
                <textarea
                  rows={5}
                  value={activePost.footer}
                  onChange={(e) => updateActivePost((p) => ({ ...p, footer: e.target.value }))}
                  spellCheck={false}
                  className="w-full bg-tc-s4 border border-tc-b2 rounded-sm p-2.5 text-xs font-mono text-tc-fg1 focus:border-tc-amber focus:outline-none leading-relaxed"
                />
              </div>
            </div>

            <div className="text-[11px] font-mono text-tc-amber">
              Template placeholders: {'{PROG}'} · {'{TITLE}'} · {'{DATE}'} · {'{EST_TIME}'} · {'{WORK_OFFSET}'} · {'{T}'} · {'{DESC}'} · {'{TOOL_NAME}'} · {'{SMAX}'} · {'{SPINDLE}'} · {'{COOLANT}'} · {'{XHOME}'} · {'{ZHOME}'}
            </div>

            {/* Editable [codes] Table */}
            <div className="border-t border-tc-b2 pt-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-tc-amber">
                  Modal G / M Code Dictionary
                </span>
                <span className="text-[11px] font-mono text-tc-fg5">
                  Applies live to compiled NC &amp; concept tokens
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2.5">
                {DEFAULT_POST_CODES.map((item) => {
                  const defaultVal = resolveDefaultCode(item.key, activePost.dialect, item.def);
                  const val = activePost.codes?.[item.key] ?? defaultVal;
                  return (
                    <div key={item.key}>
                      <label className="block text-[10px] font-mono text-tc-fg4 mb-0.5 truncate" title={`${item.label} (<code ${item.key}>)`}>
                        {item.label} (&lt;code {item.key}&gt;)
                      </label>
                      <input
                        type="text"
                        value={val}
                        onChange={(e) =>
                          updateActivePost((p) => ({
                            ...p,
                            codes: {
                              ...(p.codes || {}),
                              [item.key]: e.target.value,
                            },
                          }))
                        }
                        className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2 py-1 text-xs font-mono text-tc-sky focus:border-tc-amber focus:outline-none"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : selectedSection === '__js_hook__' ? (
          <div className="flex-1 flex flex-col p-5 space-y-3 overflow-hidden">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-tc-fg1 flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-tc-sky shrink-0" />
                  JavaScript Postprocessor Hook
                </h2>
                <p className="text-xs text-tc-fg4 mt-0.5">
                  Transform or filter blocks via <code className="text-tc-sky font-mono">onBlock(line, ctx)</code> (return <code className="text-tc-fg4 font-mono">null</code> to omit) and finalize via <code className="text-tc-sky font-mono">onPostEnd(lines, ctx)</code>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => updateActivePost((p) => ({ ...p, script: defaultPostHook }))}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg4 hover:text-tc-fg1 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Hook
              </button>
            </div>

            {hookError && (
              <div className="p-3 rounded-sm border border-red-500/40 bg-red-500/12 dark:bg-red-950/45 text-red-800 dark:text-red-200 flex items-start gap-2.5 text-xs">
                <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                <div className="min-w-0 font-mono">
                  <div className="font-semibold text-red-700 dark:text-red-300">Hook Execution Error</div>
                  <div className="mt-0.5 break-words">{hookError}</div>
                </div>
              </div>
            )}

            <textarea
              aria-label="JavaScript postprocessor hook code"
              value={activePost.script}
              onChange={(e) => updateActivePost((p) => ({ ...p, script: e.target.value }))}
              spellCheck={false}
              className="flex-1 w-full bg-tc-s4 border border-tc-b2 rounded-sm p-4 font-mono text-xs text-tc-sky focus:border-tc-amber focus:outline-none resize-none leading-relaxed"
            />

            <div className="text-[11px] font-mono text-tc-fg5">
              Available <code className="text-tc-fg3">ctx</code> fields: <code className="text-tc-fg4">ctx.post</code> · <code className="text-tc-fg4">ctx.stock</code> · <code className="text-tc-fg4">ctx.tools</code> · <code className="text-tc-fg4">ctx.ops</code> · <code className="text-tc-fg4">ctx.units</code> · <code className="text-tc-fg4">ctx.xMode</code> · <code className="text-tc-fg4">ctx.turret</code>
            </div>
          </div>
        ) : (
          /* Concept Template Editor + Live Sample Output + Clickable Token Grid */
          <div className="flex-1 flex flex-col p-5 overflow-y-auto space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-tc-b2 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-tc-fg1 font-mono">
                    [{selectedSection}]
                  </h2>
                  {activeConceptMeta?.needed && (
                    <span className="text-[11px] font-mono text-tc-amber">· Core Concept</span>
                  )}
                </div>
                <p className="text-xs text-tc-fg4 mt-1">{activeConceptMeta?.description}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!activeConceptMeta) return;
                  updateActivePost((p) => ({
                    ...p,
                    concepts: {
                      ...(p.concepts || initialConceptMap),
                      [selectedSection]: activeConceptMeta.defaultTemplate,
                    },
                  }));
                }}
                className="flex items-center gap-1.5 px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg4 hover:text-tc-fg1 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                Reset Concept
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-tc-fg4 mb-1.5">
                Concept Template (click any token below to insert at cursor; leave blank on cycle concepts to use dialect built-in)
              </label>
              <textarea
                ref={textareaRef}
                rows={3}
                value={currentConcepts[selectedSection] || ''}
                onChange={(e) =>
                  updateActivePost((p) => ({
                    ...p,
                    concepts: {
                      ...(p.concepts || initialConceptMap),
                      [selectedSection]: e.target.value,
                    },
                  }))
                }
                spellCheck={false}
                placeholder="Enter G-code template with <tokens> and [optional groups]..."
                className="w-full bg-tc-s4 border border-tc-b2 rounded-sm p-3 font-mono text-sm text-tc-fg1 focus:border-tc-amber focus:outline-none leading-relaxed"
              />
            </div>

            {/* Two-Case Sample Output Preview */}
            <div className="grid grid-cols-2 gap-3.5 pt-1">
              <div>
                <div className="text-[11px] font-medium text-tc-amber mb-1.5">
                  Sample 1 · All Optional Words Present &amp; Changed
                </div>
                <pre className="bg-tc-s4 border border-tc-b2 rounded-sm p-2.5 text-xs font-mono text-tc-emerald whitespace-pre-wrap min-h-[54px] tabular-nums">
                  {renderConceptPreview(currentConcepts[selectedSection] || '', sample1Vars)}
                </pre>
              </div>
              <div>
                <div className="text-[11px] font-medium text-tc-fg4 mb-1.5">
                  Sample 2 · Modal Coordinates / Speeds Unchanged
                </div>
                <pre className="bg-tc-s4 border border-tc-b2 rounded-sm p-2.5 text-xs font-mono text-tc-fg3 whitespace-pre-wrap min-h-[54px] tabular-nums">
                  {renderConceptPreview(currentConcepts[selectedSection] || '', sample2Vars)}
                </pre>
              </div>
            </div>

            {/* Clickable Token Grid */}
            <div className="space-y-3 pt-2 border-t border-tc-b2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-tc-fg3">
                  Available Postprocessor Tokens
                </span>
                <span className="text-[11px] font-mono text-tc-fg5">
                  Optional groups: [ F&lt;F changed&gt;]
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {POST_TOKEN_GROUPS.map((grp) => (
                  <div
                    key={grp.group}
                    className="bg-tc-s4 border border-tc-b2 rounded-sm p-3 space-y-2"
                  >
                    <div className="text-[11px] font-medium text-tc-amber">{grp.group}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {grp.tokens.map((t) => (
                        <button
                          key={t.token}
                          type="button"
                          onClick={() => handleInsertToken(t.token)}
                          title={t.help}
                          className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 hover:border-tc-amber rounded-sm text-xs font-mono text-tc-sky transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right Column: Live Compiled NC Output Preview */}
      {showLiveNcPanel && (
        <>
          <div
            onPointerDown={(e) => startPaneResize(e, 'RIGHT', rightPaneWidth)}
            onDoubleClick={() => setRightPaneWidth(400)}
            title="Drag to resize Live Compiled NC pane (double-click to reset)"
            className={`relative z-20 w-1 shrink-0 cursor-col-resize select-none transition-colors after:content-[''] after:absolute after:-inset-x-1.5 after:inset-y-0 ${
              activePaneResize === 'RIGHT' ? 'bg-[#f59e0b]' : 'bg-tc-s7 hover:bg-[#f59e0b]'
            }`}
          />
          <div
            style={{ width: `${rightPaneWidth}px` }}
            className="shrink-0 bg-tc-s0 flex flex-col overflow-hidden"
          >
          <div className="h-10 px-3 border-b border-tc-b2 bg-tc-s4 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Code2 className="w-4 h-4 text-tc-amber shrink-0" />
              <span className="text-xs font-semibold text-tc-fg1 truncate">
                Live Compiled NC
              </span>
              <span className="text-[11px] font-mono text-tc-fg5 tabular-nums shrink-0">
                · {compiledLines.length} lines
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const text = compiledLines.map((l) => l.text).join('\n');
                  navigator.clipboard.writeText(text);
                  setCopiedNc(true);
                  setTimeout(() => setCopiedNc(false), 1800);
                }}
                className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[11px] font-mono text-tc-fg3 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                title="Copy compiled G-code program"
              >
                {copiedNc ? (
                  <Check className="w-3 h-3 text-tc-emerald" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                Copy
              </button>
              {onDownloadNc && (
                <button
                  type="button"
                  onClick={onDownloadNc}
                  className="px-2 py-1 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-sm text-[11px] font-mono flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  title="Export compiled NC file with configured extension"
                >
                  <Download className="w-3 h-3" />
                  {activePost.fileExtension || '.nc'}
                </button>
              )}
            </div>
          </div>

          {hookError && (
            <div className="px-3 py-2 bg-red-500/12 dark:bg-red-950/50 border-b border-red-500/40 flex items-center justify-between gap-2 text-xs text-red-800 dark:text-red-200 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                <span className="font-mono truncate">Hook Error: {hookError}</span>
              </div>
              {selectedSection !== '__js_hook__' && (
                <button
                  type="button"
                  onClick={() => setSelectedSection('__js_hook__')}
                  className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-red-500/40 rounded-xs text-[10px] font-mono text-red-800 dark:text-red-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Open Hook
                </button>
              )}
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-2.5 font-mono text-xs leading-relaxed">
            {compiledLines.length === 0 ? (
              <div className="h-full flex items-center justify-center text-tc-fg5 text-xs px-4 text-center">
                No compiled NC lines yet. Add or enable operations in Program Flow to preview live postprocessor output.
              </div>
            ) : (
              <div className="flex flex-col gap-y-0.5">
                {compiledLines.map((line, idx) => (
                  <div
                    key={idx}
                    className="px-1.5 py-0.5 rounded-xs hover:bg-tc-s4 whitespace-pre overflow-x-auto"
                  >
                    <span className="text-tc-fg6 mr-3 select-none inline-block w-8 tabular-nums">
                      {String(idx + 1).padStart(3, '0')}
                    </span>
                    {renderSyntaxHighlightedGcode(line.text, false, activePost.dialect)}
                  </div>
                ))}
              </div>
            )}
          </div>
          </div>
        </>
      )}
    </div>
  );
};
