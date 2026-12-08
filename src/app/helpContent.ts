import readme from '../../README.md?raw';
import type { OperationType } from '../types/cam';
import { BLOCK_CATEGORIES, BLOCK_PLAIN_HELP, BLOCK_TYPE_LABELS } from './workspace';

/** A rendered help block: a paragraph, a bullet list or a sub-heading. Inline text keeps the
 * README's `**bold**`, `` `code` `` and `[label](url)` markup; HelpPanel renders it. */
export type HelpBlock =
  | { kind: 'p'; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'h'; text: string };

export interface HelpTopic {
  id: string;
  title: string;
  group: string;
  blocks: HelpBlock[];
}

/** README sections that are developer-only and stay out of the in-app help. */
const DEV_ONLY_SECTIONS = new Set(['Development', 'Build for Windows']);

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseBlocks(lines: string[]): HelpBlock[] {
  const blocks: HelpBlock[] = [];
  let para: string[] = [];
  let list: string[] | null = null;
  const flushPara = () => {
    if (para.length) blocks.push({ kind: 'p', text: para.join(' ') });
    para = [];
  };
  const flushList = () => {
    if (list?.length) blocks.push({ kind: 'ul', items: list });
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      flushPara();
      list ??= [];
      list.push(bullet[1]);
    } else if (/^###\s+/.test(line)) {
      flushPara();
      flushList();
      blocks.push({ kind: 'h', text: line.replace(/^###\s+/, '') });
    } else if (line.trim() === '') {
      flushPara();
      flushList();
    } else if (list && /^\s+\S/.test(raw)) {
      list[list.length - 1] += ` ${line.trim()}`;
    } else {
      flushList();
      para.push(line.trim());
    }
  }
  flushPara();
  flushList();
  return blocks;
}

/** Splits markdown into one topic per `##` section (`###` become sub-headings). */
export function parseMarkdownTopics(markdown: string, group: string): HelpTopic[] {
  const topics: HelpTopic[] = [];
  let title: string | null = null;
  let body: string[] = [];
  const flush = () => {
    if (title && !DEV_ONLY_SECTIONS.has(title)) {
      topics.push({ id: slugify(title), title, group, blocks: parseBlocks(body) });
    }
  };
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const h2 = /^##\s+(.*)$/.exec(line);
    if (h2) {
      flush();
      title = h2[1].trim();
      body = [];
    } else if (title) {
      body.push(line);
    }
  }
  flush();
  return topics;
}

const GETTING_STARTED: HelpTopic = {
  id: 'getting-started',
  title: 'Getting started',
  group: 'Basics',
  blocks: [
    {
      kind: 'p',
      text: 'AlphaTurn programs 2-axis CNC lathes. A project holds the **stock and setup**, the **OD and ID contours** of the finished part, an ordered list of **machining blocks**, the **tool library** and the **post-processor** that turns the toolpaths into G-code.',
    },
    {
      kind: 'ul',
      items: [
        '**Start** a project from the Start Page: a sample part, a blank project or the guided **Wizard**, which builds stock, contours, tools and blocks from a few questions.',
        '**Program Flow** (left) lists Setup, the contours and the machining blocks. Select an item to edit it in the inspector; double-click a contour to open the sketch editor.',
        '**Contours** draws and dimensions the part profile. **Tools** edits the turret. **Post** chooses the controller dialect and output options.',
        '**G-Code** (bottom dock) shows the posted program, its diff from the previous regeneration, findings, and DNC transfer.',
        'Every change to stock, contours, tools and blocks can be undone with `Ctrl+Z`; the clock button in Program Flow shows the full history.',
      ],
    },
    { kind: 'h', text: 'Keyboard' },
    {
      kind: 'ul',
      items: [
        '`F1` opens this help, on the topic of the selected block when one is selected.',
        'In the block list: `Up`/`Down` select, `Alt+Up`/`Alt+Down` reorder, `Space` enables or disables, `Delete` removes, `Enter` edits the name.',
        '`Ctrl+Z` / `Ctrl+Y` undo and redo; `Ctrl+N`, `Ctrl+O`, `Ctrl+S` for files; `Ctrl+1`–`4` switch workspace tabs; `?` lists all shortcuts.',
      ],
    },
  ],
};

function categoriesFor(type: OperationType): string[] {
  return BLOCK_CATEGORIES.filter((c) => c.items.some((i) => i.type === type)).map((c) => c.title);
}

function blockTopics(): HelpTopic[] {
  return (Object.keys(BLOCK_TYPE_LABELS) as OperationType[]).map((type) => {
    const cats = categoriesFor(type);
    const blocks: HelpBlock[] = [{ kind: 'p', text: BLOCK_PLAIN_HELP[type] }];
    if (cats.length) blocks.push({ kind: 'p', text: `Found under **Add block ▾ → ${cats.join(' / ')}**.` });
    blocks.push({
      kind: 'p',
      text: 'Choose the tool, cutting data (surface speed, feed, max RPM) and the region in the block inspector. The badge at the top of the inspector shows the cycle that will be posted; Findings reports anything the CAM engine could not do safely.',
    });
    return { id: `block:${type}`, title: BLOCK_TYPE_LABELS[type], group: 'Machining blocks', blocks };
  });
}

let cachedTopics: HelpTopic[] | null = null;

export function getHelpTopics(): HelpTopic[] {
  cachedTopics ??= [GETTING_STARTED, ...parseMarkdownTopics(readme, 'Reference'), ...blockTopics()];
  return cachedTopics;
}

export function topicText(topic: HelpTopic): string {
  return [
    topic.title,
    ...topic.blocks.map((b) => (b.kind === 'ul' ? b.items.join(' ') : b.text)),
  ].join(' ');
}
