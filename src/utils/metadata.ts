export interface SongMeta {
  title: string;
  artist: string;
  lyricist: string;
  composer: string;
  work: string;
  youtubeUrl: string | null;
  youtubeId: string | null;
}

export interface SongSummary extends SongMeta {
  id: string;
  fileName: string;
}

const YOUTUBE_PATTERNS: readonly RegExp[] = [
  /https?:\/\/(?:www\.)?youtube\.com\/watch\?[^\s)>\]]*v=([a-zA-Z0-9_-]{11})[^\s)>\]]*/,
  /https?:\/\/youtu\.be\/([a-zA-Z0-9_-]{11})(?:[^\s)>\]]*)/,
  /https?:\/\/(?:www\.)?youtube\.com\/embed\/([a-zA-Z0-9_-]{11})(?:[^\s)>\]]*)/,
  /https?:\/\/(?:www\.)?youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})(?:[^\s)>\]]*)/,
];

/**
 * Extracts the first YouTube URL and 11-character video ID from markdown text.
 */
export function extractYoutubeInfo(text: string): { url: string | null; id: string | null } {
  for (const pattern of YOUTUBE_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      return { url: match[0], id: match[1] };
    }
  }
  return { url: null, id: null };
}

export function extractYoutubeId(text: string): string | null {
  return extractYoutubeInfo(text).id;
}

function matchMetadataLine(headerText: string, pattern: RegExp): string {
  const match = headerText.match(pattern);
  return match ? match[1].trim() : '';
}

/**
 * Parses song metadata from the header section of a lyrics markdown document.
 */
export function parseSongMeta(raw: string, fallbackId: string): SongMeta {
  const normalized = raw.replace(/\r\n/g, '\n');
  const firstH2Index = normalized.search(/^##\s+/m);
  const headerText = firstH2Index >= 0 ? normalized.slice(0, firstH2Index) : normalized;

  const bracketTitle = headerText.match(/^#\s*「([^」]+)」/m);
  const plainH1 = headerText.match(/^#\s+(.+)$/m);
  const title = (bracketTitle?.[1] ?? plainH1?.[1] ?? fallbackId).trim();

  const artist = matchMetadataLine(headerText, /^\*\*歌手\*\*[：:]\s*(.+)$/m);
  const lyricist = matchMetadataLine(headerText, /^\*\*作詞[^*]*\*\*[：:]\s*(.+)$/m);
  const composer = matchMetadataLine(headerText, /^\*\*[^*]*作曲[^*]*\*\*[：:]\s*(.+)$/m);
  const work = matchMetadataLine(headerText, /^\*\*(?:作品|發售日)\*\*[：:]\s*(.+)$/m);

  const ytFromHeader = extractYoutubeInfo(headerText);
  const yt = ytFromHeader.id ? ytFromHeader : extractYoutubeInfo(normalized);

  return {
    title,
    artist,
    lyricist,
    composer,
    work,
    youtubeUrl: yt.url,
    youtubeId: yt.id,
  };
}
