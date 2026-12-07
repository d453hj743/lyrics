import { isValidElement, type ReactNode } from 'react';
import { parseSongMeta, type SongMeta } from './metadata';

export interface TocItem {
  id: string;
  level: 2 | 3;
  text: string;
}

export interface ParsedLyricsDocument {
  meta: SongMeta;
  fullMarkdown: string;
  lyricsOnlyMarkdown: string;
  summaryMarkdown: string;
  hasLyricsOnly: boolean;
  hasSummary: boolean;
}

export const TIMESTAMP_SPLIT_REGEX = /(\[(?:\d+:)?\d{1,2}:\d{2}(?:\.\d+)?\])/g;
export const TIMESTAMP_EXACT_REGEX = /^\[(?:(\d+):)?(\d{1,2}):(\d{2}(?:\.\d+)?)\]$/;

/**
 * Converts [mm:ss], [mm:ss.xx], or [hh:mm:ss] timestamp strings to seconds.
 */
export function timestampToSeconds(timestamp: string): number | null {
  const match = timestamp.match(TIMESTAMP_EXACT_REGEX);
  if (!match) return null;
  const hours = match[1] ? parseInt(match[1], 10) : 0;
  const minutes = parseInt(match[2], 10);
  const seconds = parseFloat(match[3]);
  return hours * 3600 + minutes * 60 + seconds;
}

function isHeaderMetadataLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^#\s+/.test(trimmed)) return true;
  if (/^\*\*(?:歌手|作詞|作曲|編曲|作品|發售日)[^*]*\*\*[：:]/.test(trimmed)) return true;
  if (/^https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\//.test(trimmed)) return true;
  if (/^-{3,}$/.test(trimmed)) return true;
  return false;
}

function stripTrailingDivider(text: string): string {
  return text.replace(/\n+-{3,}\s*$/, '').trim();
}

function isStructuralLyricsLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^#{1,6}\s+/.test(trimmed)) return true;
  if (/^-{3,}$/.test(trimmed)) return true;
  if (/^```/.test(trimmed)) return true;
  if (/^\|/.test(trimmed)) return true;
  return false;
}

/**
 * Ensures consecutive lyric lines inside a `## 完整歌詞` section render line-by-line
 * by adding Markdown hard line breaks (`  `) between adjacent lyric lines.
 */
export function preserveLyricsLineBreaks(section: string): string {
  const lines = section.split('\n');
  let inCodeBlock = false;

  return lines
    .map((line, index) => {
      const trimmed = line.trim();
      if (/^```/.test(trimmed)) {
        inCodeBlock = !inCodeBlock;
        return line;
      }
      if (inCodeBlock || index === 0 || isStructuralLyricsLine(line)) {
        return line;
      }

      const nextLine = lines[index + 1];
      if (nextLine !== undefined && !isStructuralLyricsLine(nextLine)) {
        return `${line.replace(/[ \t]+$/, '')}  `;
      }

      return line;
    })
    .join('\n');
}

/**
 * Splits a lyrics analysis markdown document into metadata and view-mode slices.
 */
export function parseMarkdownSections(raw: string, fallbackId: string): ParsedLyricsDocument {
  const normalized = raw.replace(/\r\n/g, '\n');
  const meta = parseSongMeta(normalized, fallbackId);

  const firstH2Match = normalized.match(/^##\s+/m);
  const firstH2Index = firstH2Match?.index ?? -1;

  let bodyMarkdown: string;
  if (firstH2Index >= 0) {
    const headerPart = normalized.slice(0, firstH2Index);
    const bodyPart = normalized.slice(firstH2Index);
    const nonMetaLines = headerPart
      .split('\n')
      .filter((line) => !isHeaderMetadataLine(line));

    bodyMarkdown =
      nonMetaLines.length > 0
        ? `${nonMetaLines.join('\n').trim()}\n\n${bodyPart}`
        : bodyPart;
  } else {
    bodyMarkdown = normalized
      .split('\n')
      .filter((line) => !isHeaderMetadataLine(line))
      .join('\n');
  }

  const sectionMatches = Array.from(bodyMarkdown.matchAll(/^##\s+(.+)$/gm));
  let lyricsOnlyMarkdown = '';
  const summaryParts: string[] = [];
  const rebuiltParts: string[] = [];
  let cursor = 0;

  for (let i = 0; i < sectionMatches.length; i++) {
    const current = sectionMatches[i];
    const start = current.index ?? 0;
    const end = i + 1 < sectionMatches.length ? (sectionMatches[i + 1].index ?? bodyMarkdown.length) : bodyMarkdown.length;
    const headingText = current[1].trim();
    let slice = bodyMarkdown.slice(start, end);

    if (start > cursor) {
      rebuiltParts.push(bodyMarkdown.slice(cursor, start));
    }

    if (/^完整歌詞/.test(headingText)) {
      slice = preserveLyricsLineBreaks(slice);
      if (!lyricsOnlyMarkdown) {
        lyricsOnlyMarkdown = stripTrailingDivider(slice);
      }
    } else if (/^(?:完整文法與意象總結|文法整理|文法與意象總結)/.test(headingText)) {
      summaryParts.push(stripTrailingDivider(slice));
    }

    rebuiltParts.push(slice);
    cursor = end;
  }

  if (cursor < bodyMarkdown.length) {
    rebuiltParts.push(bodyMarkdown.slice(cursor));
  }

  const fullMarkdown = (sectionMatches.length > 0 ? rebuiltParts.join('') : bodyMarkdown).trim();
  const summaryMarkdown = summaryParts.join('\n\n').trim();

  return {
    meta,
    fullMarkdown,
    lyricsOnlyMarkdown,
    summaryMarkdown,
    hasLyricsOnly: Boolean(lyricsOnlyMarkdown),
    hasSummary: Boolean(summaryMarkdown),
  };
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .trim();
}

/**
 * Extracts H2 and H3 headings outside fenced code blocks in document order.
 */
export function extractTocItems(markdown: string): TocItem[] {
  const items: TocItem[] = [];
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let inCodeBlock = false;

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    const match = line.match(/^(#{2,3})\s+(.+?)\s*#*$/);
    if (!match) continue;

    const level = match[1].length as 2 | 3;
    const text = stripInlineMarkdown(match[2]);
    items.push({
      id: `toc-${items.length}`,
      level,
      text,
    });
  }

  return items;
}

interface MdastNode {
  type: string;
  depth?: number;
  children?: MdastNode[];
  data?: {
    hProperties?: Record<string, unknown>;
    [key: string]: unknown;
  };
}

function isMdastNode(value: unknown): value is MdastNode {
  return typeof value === 'object' && value !== null && 'type' in value && typeof (value as { type: unknown }).type === 'string';
}

/**
 * Remark plugin that assigns sequential `toc-<index>` IDs to H2 and H3 headings,
 * matching `extractTocItems` deterministically across React StrictMode renders.
 */
export function remarkHeadingIds() {
  return (tree: unknown) => {
    if (!isMdastNode(tree)) return;
    let index = 0;
    const visit = (node: MdastNode) => {
      if (node.type === 'heading' && (node.depth === 2 || node.depth === 3)) {
        node.data = node.data ?? {};
        node.data.hProperties = {
          ...(node.data.hProperties ?? {}),
          id: `toc-${index}`,
        };
        index += 1;
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          visit(child);
        }
      }
    };
    visit(tree);
  };
}

function extractReactText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractReactText).join('');
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractReactText(node.props.children);
  }
  return '';
}

function findChildElementByType(children: ReactNode, tagName: string): ReactNode {
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findChildElementByType(child, tagName);
      if (found) return found;
    }
    return null;
  }
  if (isValidElement<{ children?: ReactNode }>(children)) {
    if (children.type === tagName) return children;
    return findChildElementByType(children.props.children, tagName);
  }
  return null;
}

/**
 * Inspects rendered table children to determine if it is a per-line vocabulary table
 * and counts its data rows.
 */
export function inspectVocabTable(children: ReactNode): { isVocab: boolean; rowCount: number } {
  const thead = findChildElementByType(children, 'thead');
  const firstTh = thead ? findChildElementByType(thead, 'th') : null;
  const headerText = firstTh ? extractReactText(firstTh).trim() : '';
  const isVocab = headerText === '單字' || headerText === '詞彙' || headerText === '單詞';

  if (!isVocab) {
    return { isVocab: false, rowCount: 0 };
  }

  const tbody = findChildElementByType(children, 'tbody');
  let rowCount = 0;
  if (isValidElement<{ children?: ReactNode }>(tbody)) {
    const rows = tbody.props.children;
    if (Array.isArray(rows)) {
      rowCount = rows.filter((r) => isValidElement(r)).length;
    } else if (isValidElement(rows)) {
      rowCount = 1;
    }
  }

  return { isVocab: true, rowCount };
}
