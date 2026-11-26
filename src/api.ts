import manifest from 'virtual:lyrics-manifest';
import type { SongSummary } from './utils/metadata';

export type { SongSummary };

const localMarkdownModules = import.meta.glob<string>(['../*.md', '!../README.md'], {
  query: '?raw',
  import: 'default',
});

const contentCache = new Map<string, string>();

/**
 * Returns the build-time indexed list of songs with extracted metadata.
 */
export function getLyricsList(): SongSummary[] {
  return manifest;
}

/**
 * Checks whether a song's markdown content is already cached in memory.
 */
export function getCachedLyricsContent(fileName: string): string | undefined {
  return contentCache.get(fileName);
}

/**
 * Loads raw markdown content for a song from local Vite bundles with in-memory caching
 * and cancellation support.
 */
export async function fetchLyricsContent(
  fileName: string,
  signal?: AbortSignal
): Promise<string> {
  if (signal?.aborted) {
    throw new DOMException('Request aborted', 'AbortError');
  }

  const cached = contentCache.get(fileName);
  if (cached !== undefined) {
    return cached;
  }

  const entry = Object.entries(localMarkdownModules).find(
    ([modulePath]) => modulePath.split('/').pop() === fileName
  );

  if (!entry) {
    throw new Error(`找不到歌詞檔案：${fileName}`);
  }

  const text = await entry[1]();

  if (signal?.aborted) {
    throw new DOMException('Request aborted', 'AbortError');
  }

  contentCache.set(fileName, text);
  return text;
}
