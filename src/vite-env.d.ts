/// <reference types="vite/client" />

declare module 'virtual:lyrics-manifest' {
  import type { SongSummary } from './utils/metadata';
  const manifest: SongSummary[];
  export default manifest;
}
