import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { parseSongMeta, type SongSummary } from './src/utils/metadata.ts';

const VIRTUAL_MANIFEST_ID = 'virtual:lyrics-manifest';
const RESOLVED_VIRTUAL_MANIFEST_ID = `\0${VIRTUAL_MANIFEST_ID}`;

function buildLyricsManifest(rootDir: string): SongSummary[] {
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  const songs: SongSummary[] = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.toLowerCase().endsWith('.md')) continue;
    if (entry.name.toLowerCase() === 'readme.md') continue;

    const fullPath = path.join(rootDir, entry.name);
    const content = fs.readFileSync(fullPath, 'utf-8');
    const id = entry.name.replace(/\.md$/i, '');
    const meta = parseSongMeta(content, id);

    songs.push({
      id,
      fileName: entry.name,
      ...meta,
    });
  }

  return songs.sort((a, b) => a.title.localeCompare(b.title, 'ja'));
}

function lyricsManifestPlugin(): Plugin {
  let rootDir = process.cwd();

  return {
    name: 'lyrics-manifest-plugin',
    configResolved(config) {
      rootDir = config.root;
    },
    resolveId(id) {
      if (id === VIRTUAL_MANIFEST_ID) {
        return RESOLVED_VIRTUAL_MANIFEST_ID;
      }
      return null;
    },
    load(id) {
      if (id === RESOLVED_VIRTUAL_MANIFEST_ID) {
        const manifest = buildLyricsManifest(rootDir);
        return `export default ${JSON.stringify(manifest)};`;
      }
      return null;
    },
    configureServer(server) {
      const handleMdChange = (filePath: string) => {
        if (
          filePath.toLowerCase().endsWith('.md') &&
          path.dirname(path.resolve(filePath)) === path.resolve(rootDir)
        ) {
          const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_MANIFEST_ID);
          if (mod) {
            server.moduleGraph.invalidateModule(mod);
          }
          server.ws.send({ type: 'full-reload' });
        }
      };

      server.watcher.on('add', handleMdChange);
      server.watcher.on('change', handleMdChange);
      server.watcher.on('unlink', handleMdChange);
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), lyricsManifestPlugin()],
  base: '/lyrics/', // Match the repository name for GitHub Pages
});
