import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import YouTube, { type YouTubeProps } from 'react-youtube';
import { fetchLyricsContent, getCachedLyricsContent, getLyricsList, type SongSummary } from './api';
import {
  extractTocItems,
  inspectVocabTable,
  parseMarkdownSections,
  remarkHeadingIds,
  TIMESTAMP_EXACT_REGEX,
  TIMESTAMP_SPLIT_REGEX,
  timestampToSeconds,
} from './utils/markdown';
import './App.css';

type ReadingMode = 'full' | 'lyrics' | 'summary';
type YouTubePlayer = Parameters<NonNullable<YouTubeProps['onReady']>>[0]['target'];

interface AsyncSongState {
  fileName: string;
  content: string | null;
  error: string | null;
}

const YT_STATE_PLAYING = 1;

function getSongIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('song');
}

function updateSongUrl(songId: string, replace = false) {
  const url = new URL(window.location.href);
  if (url.searchParams.get('song') === songId) return;
  url.searchParams.set('song', songId);
  if (replace) {
    window.history.replaceState({ songId }, '', url);
  } else {
    window.history.pushState({ songId }, '', url);
  }
}

function renderNodesWithTimestamps(
  nodes: ReactNode,
  activeTimestamp: number | null,
  onSeek: (seconds: number) => void
): ReactNode {
  if (typeof nodes === 'string') {
    const parts = nodes.split(TIMESTAMP_SPLIT_REGEX);
    if (parts.length === 1) return nodes;
    return parts.map((part, index) => {
      if (TIMESTAMP_EXACT_REGEX.test(part)) {
        const seconds = timestampToSeconds(part);
        if (seconds !== null) {
          const isActive = activeTimestamp !== null && Math.abs(seconds - activeTimestamp) < 0.05;
          return (
            <button
              key={index}
              type="button"
              className={`timestamp-btn ${isActive ? 'is-active' : ''}`}
              onClick={(e) => {
                e.preventDefault();
                onSeek(seconds);
              }}
            >
              {part}
            </button>
          );
        }
      }
      return <Fragment key={index}>{part}</Fragment>;
    });
  }

  if (Array.isArray(nodes)) {
    return nodes.map((node, index) => (
      <Fragment key={index}>
        {renderNodesWithTimestamps(node, activeTimestamp, onSeek)}
      </Fragment>
    ));
  }

  return nodes;
}

function App() {
  const songs = useMemo(() => getLyricsList(), []);

  const [selectedSong, setSelectedSong] = useState<SongSummary | null>(() => {
    if (songs.length === 0) return null;
    const requestedId = getSongIdFromUrl();
    return songs.find((s) => s.id === requestedId) ?? songs[0];
  });

  const [asyncSongState, setAsyncSongState] = useState<AsyncSongState | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const [searchTerm, setSearchTerm] = useState('');
  const [readingMode, setReadingMode] = useState<ReadingMode>('full');
  const [collapseVocabTables, setCollapseVocabTables] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [isTocOpen, setIsTocOpen] = useState(false);

  const [isFloatingPlayer, setIsFloatingPlayer] = useState(false);
  const [isMiniMinimized, setIsMiniMinimized] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);

  const playerRef = useRef<YouTubePlayer | null>(null);
  const videoSlotRef = useRef<HTMLDivElement | null>(null);
  const tocDropdownRef = useRef<HTMLDivElement | null>(null);

  const cachedContent = selectedSong ? getCachedLyricsContent(selectedSong.fileName) : undefined;
  const matchedAsync =
    selectedSong && asyncSongState?.fileName === selectedSong.fileName ? asyncSongState : null;

  const content = cachedContent ?? matchedAsync?.content ?? '';
  const loadError = cachedContent === undefined ? (matchedAsync?.error ?? null) : null;
  const contentLoading = Boolean(
    selectedSong && cachedContent === undefined && matchedAsync === null
  );

  // Fetch markdown asynchronously when not in memory cache and keep URL in sync
  useEffect(() => {
    if (!selectedSong) return;
    updateSongUrl(selectedSong.id, true);

    if (getCachedLyricsContent(selectedSong.fileName) !== undefined) {
      return;
    }

    const controller = new AbortController();
    fetchLyricsContent(selectedSong.fileName, controller.signal)
      .then((text) => {
        if (controller.signal.aborted) return;
        setAsyncSongState({
          fileName: selectedSong.fileName,
          content: text,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        if (controller.signal.aborted) return;
        const message = error instanceof Error ? error.message : '無法讀取歌詞檔案';
        setAsyncSongState({
          fileName: selectedSong.fileName,
          content: null,
          error: message,
        });
      });

    return () => {
      controller.abort();
    };
  }, [selectedSong, retryToken]);

  // Update browser tab title when song changes
  useEffect(() => {
    if (selectedSong) {
      document.title = `${selectedSong.title} | Lyrics & Analysis`;
    } else {
      document.title = 'Lyrics & Analysis';
    }
  }, [selectedSong]);

  const resetPlayerForSongSwitch = useCallback(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setIsFloatingPlayer(false);
    setIsMiniMinimized(false);
    playerRef.current = null;
  }, []);

  // Handle browser Back/Forward navigation
  useEffect(() => {
    const handlePopState = () => {
      const requestedId = getSongIdFromUrl();
      const target = songs.find((s) => s.id === requestedId) ?? songs[0] ?? null;
      if (target) {
        resetPlayerForSongSwitch();
        setIsTocOpen(false);
        setSelectedSong(target);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [songs, resetPlayerForSongSwitch]);

  // Close mobile drawer or TOC dropdown on Escape / outside click
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMobileDrawerOpen(false);
        setIsTocOpen(false);
      }
    };
    const handlePointerDown = (event: MouseEvent) => {
      if (
        isTocOpen &&
        tocDropdownRef.current &&
        !tocDropdownRef.current.contains(event.target as Node)
      ) {
        setIsTocOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isTocOpen]);

  const handleSelectSong = (song: SongSummary) => {
    setIsMobileDrawerOpen(false);
    setIsTocOpen(false);
    if (selectedSong?.id === song.id) return;
    resetPlayerForSongSwitch();
    updateSongUrl(song.id);
    setSelectedSong(song);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const parsed = useMemo(() => {
    if (!content || !selectedSong) return null;
    return parseMarkdownSections(content, selectedSong.id);
  }, [content, selectedSong]);

  const activeMode: ReadingMode = useMemo(() => {
    if (!parsed) return 'full';
    if (readingMode === 'lyrics' && !parsed.hasLyricsOnly) return 'full';
    if (readingMode === 'summary' && !parsed.hasSummary) return 'full';
    return readingMode;
  }, [parsed, readingMode]);

  const displayedMarkdown = useMemo(() => {
    if (!parsed) return '';
    if (activeMode === 'lyrics') return parsed.lyricsOnlyMarkdown;
    if (activeMode === 'summary') return parsed.summaryMarkdown;
    return parsed.fullMarkdown;
  }, [parsed, activeMode]);

  const tocItems = useMemo(() => extractTocItems(displayedMarkdown), [displayedMarkdown]);
  const youtubeId = parsed?.meta.youtubeId ?? selectedSong?.youtubeId ?? null;
  const showFloatingPlayer = Boolean(youtubeId && !contentLoading && isFloatingPlayer);

  // Observe inline video slot to automatically float mini player when scrolled past
  useEffect(() => {
    const target = videoSlotRef.current;
    if (!youtubeId || contentLoading || !target) {
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        const scrolledPastTop = !entry.isIntersecting && entry.boundingClientRect.top < 68;
        setIsFloatingPlayer(scrolledPastTop);
      },
      {
        rootMargin: '-68px 0px 0px 0px',
        threshold: 0.05,
      }
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [youtubeId, contentLoading, selectedSong?.id]);

  // Collect all timestamps in the visible markdown for active line highlighting
  const sortedTimestamps = useMemo(() => {
    const set = new Set<number>();
    const matches = displayedMarkdown.match(TIMESTAMP_SPLIT_REGEX);
    if (matches) {
      for (const token of matches) {
        const sec = timestampToSeconds(token);
        if (sec !== null) set.add(sec);
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [displayedMarkdown]);

  // Poll YouTube playback position only while playing a song that has timestamps
  useEffect(() => {
    if (!isPlaying || sortedTimestamps.length === 0) return;
    const timer = window.setInterval(async () => {
      try {
        const time = await playerRef.current?.getCurrentTime?.();
        if (typeof time === 'number' && !Number.isNaN(time)) {
          setCurrentTime(time);
        }
      } catch {
        // Ignore transient player state errors
      }
    }, 300);
    return () => window.clearInterval(timer);
  }, [isPlaying, sortedTimestamps.length]);

  const activeTimestamp = useMemo(() => {
    if (sortedTimestamps.length === 0 || !isPlaying) return null;
    let latest: number | null = null;
    for (const sec of sortedTimestamps) {
      if (sec <= currentTime + 0.2) {
        latest = sec;
      } else {
        break;
      }
    }
    return latest;
  }, [sortedTimestamps, currentTime, isPlaying]);

  const seekTo = useCallback((seconds: number) => {
    const player = playerRef.current;
    if (!player) return;
    player.seekTo(Math.max(0, seconds), true);
    player.playVideo();
    setCurrentTime(Math.max(0, seconds));
  }, []);

  const seekRelative = async (delta: number) => {
    const player = playerRef.current;
    if (!player) return;
    try {
      const now = await player.getCurrentTime();
      if (typeof now === 'number') {
        seekTo(now + delta);
      }
    } catch {
      // Ignore if player is not ready
    }
  };

  const togglePlayPause = () => {
    const player = playerRef.current;
    if (!player) return;
    if (isPlaying) {
      player.pauseVideo();
    } else {
      player.playVideo();
    }
  };

  const scrollToPlayer = () => {
    videoSlotRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const scrollToHeading = (headingId: string) => {
    const element = document.getElementById(headingId);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    setIsTocOpen(false);
  };

  const filteredSongs = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    if (!query) return songs;
    return songs.filter((song) => {
      const haystack = `${song.title} ${song.id} ${song.artist} ${song.lyricist} ${song.composer} ${song.work}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [songs, searchTerm]);

  const processNodes = useCallback(
    (nodes: ReactNode) => renderNodesWithTimestamps(nodes, activeTimestamp, seekTo),
    [activeTimestamp, seekTo]
  );

  const markdownComponents: Components = useMemo(
    () => ({
      p: ({ children }) => <p>{processNodes(children)}</p>,
      td: ({ children }) => <td>{processNodes(children)}</td>,
      th: ({ children }) => <th>{processNodes(children)}</th>,
      h1: ({ id, children }) => <h1 id={id}>{processNodes(children)}</h1>,
      h2: ({ id, children }) => <h2 id={id}>{processNodes(children)}</h2>,
      h3: ({ id, children }) => <h3 id={id}>{processNodes(children)}</h3>,
      h4: ({ id, children }) => <h4 id={id}>{processNodes(children)}</h4>,
      h5: ({ id, children }) => <h5 id={id}>{processNodes(children)}</h5>,
      h6: ({ id, children }) => <h6 id={id}>{processNodes(children)}</h6>,
      li: ({ children }) => <li>{processNodes(children)}</li>,
      blockquote: ({ children }) => <blockquote>{processNodes(children)}</blockquote>,
      strong: ({ children }) => <strong>{processNodes(children)}</strong>,
      em: ({ children }) => <em>{processNodes(children)}</em>,
      table: ({ children }) => {
        if (collapseVocabTables) {
          const { isVocab, rowCount } = inspectVocabTable(children);
          if (isVocab) {
            return (
              <details className="vocab-details">
                <summary>單字解析（{rowCount} 個詞彙）— 點擊展開</summary>
                <div className="table-wrapper">
                  <table>{children}</table>
                </div>
              </details>
            );
          }
        }
        return (
          <div className="table-wrapper">
            <table>{children}</table>
          </div>
        );
      },
    }),
    [processNodes, collapseVocabTables]
  );

  const onPlayerReady: YouTubeProps['onReady'] = (event) => {
    playerRef.current = event.target;
  };

  const onPlayerStateChange: YouTubeProps['onStateChange'] = (event) => {
    setIsPlaying(event.data === YT_STATE_PLAYING);
  };

  const handleToggleSidebar = () => {
    if (window.matchMedia('(max-width: 768px)').matches) {
      setIsMobileDrawerOpen((prev) => !prev);
    } else {
      setIsSidebarCollapsed((prev) => !prev);
    }
  };

  const handleRetryLoad = () => {
    setAsyncSongState(null);
    setRetryToken((n) => n + 1);
  };

  return (
    <div className="app-container">
      {isMobileDrawerOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setIsMobileDrawerOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`sidebar ${isSidebarCollapsed ? 'is-collapsed' : ''} ${
          isMobileDrawerOpen ? 'is-mobile-open' : ''
        }`}
        aria-label="曲目選單"
      >
        <div className="sidebar-header">
          <div className="sidebar-title-row">
            <h1>Lyrics &amp; Analysis</h1>
            <span className="song-count-badge">
              {searchTerm.trim()
                ? `${filteredSongs.length} / ${songs.length}`
                : `${songs.length} 首`}
            </span>
          </div>
          <div className="search-box">
            <input
              type="text"
              placeholder="搜尋歌名、歌手、作詞、作品..."
              className="search-input"
              aria-label="搜尋歌曲"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            {searchTerm && (
              <button
                type="button"
                className="search-clear-btn"
                aria-label="清除搜尋"
                onClick={() => setSearchTerm('')}
              >
                ×
              </button>
            )}
          </div>
        </div>

        <nav className="file-list">
          {filteredSongs.length === 0 ? (
            <div className="empty-search">
              <div>找不到符合「{searchTerm}」的曲目</div>
              <button
                type="button"
                className="empty-search-reset"
                onClick={() => setSearchTerm('')}
              >
                顯示全部曲目
              </button>
            </div>
          ) : (
            filteredSongs.map((song) => {
              const isActive = selectedSong?.id === song.id;
              return (
                <button
                  key={song.id}
                  type="button"
                  className={`file-item ${isActive ? 'active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleSelectSong(song)}
                >
                  <span className="file-item-text">
                    <span className="file-item-title">{song.title}</span>
                    {song.artist && <span className="file-item-artist">{song.artist}</span>}
                  </span>
                  {song.youtubeId && (
                    <span className="file-item-yt" title="附有 YouTube 影片">
                      ▶
                    </span>
                  )}
                </button>
              );
            })
          )}
        </nav>
      </aside>

      <div className="main-wrapper">
        <header className="reading-toolbar">
          <div className="toolbar-left">
            <button
              type="button"
              className="toolbar-btn"
              onClick={handleToggleSidebar}
              aria-label="切換曲目側邊欄"
            >
              ☰ 曲目
            </button>
            {selectedSong && <span className="toolbar-song-name">{selectedSong.title}</span>}
          </div>

          <div className="toolbar-controls">
            <div className="mode-tabs" role="tablist" aria-label="閱讀模式">
              <button
                type="button"
                role="tab"
                aria-selected={activeMode === 'full'}
                className={`mode-tab ${activeMode === 'full' ? 'is-active' : ''}`}
                onClick={() => setReadingMode('full')}
              >
                全部內容
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeMode === 'lyrics'}
                className={`mode-tab ${activeMode === 'lyrics' ? 'is-active' : ''}`}
                disabled={!parsed?.hasLyricsOnly}
                onClick={() => setReadingMode('lyrics')}
              >
                純歌詞
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeMode === 'summary'}
                className={`mode-tab ${activeMode === 'summary' ? 'is-active' : ''}`}
                disabled={!parsed?.hasSummary}
                onClick={() => setReadingMode('summary')}
              >
                文法總結
              </button>
            </div>

            {activeMode === 'full' && (
              <button
                type="button"
                className={`toolbar-btn ${collapseVocabTables ? 'is-active' : ''}`}
                onClick={() => setCollapseVocabTables((prev) => !prev)}
                title="收合或展開逐句單字解析表格"
              >
                {collapseVocabTables ? '展開單字表' : '收合單字表'}
              </button>
            )}

            {tocItems.length > 0 && (
              <div className="toc-dropdown-wrapper" ref={tocDropdownRef}>
                <button
                  type="button"
                  className={`toolbar-btn ${isTocOpen ? 'is-active' : ''}`}
                  onClick={() => setIsTocOpen((prev) => !prev)}
                  aria-expanded={isTocOpen}
                >
                  📑 目錄
                </button>
                {isTocOpen && (
                  <div className="toc-popover" role="menu">
                    <ul className="toc-list">
                      {tocItems.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            className={`toc-link level-${item.level}`}
                            onClick={() => scrollToHeading(item.id)}
                          >
                            {item.text}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        <div className="content-layout">
          <main className="content-area">
            {contentLoading ? (
              <div className="loading-content">正在載入歌詞解析...</div>
            ) : loadError ? (
              <div className="error-card">
                <p>{loadError}</p>
                {selectedSong && (
                  <button type="button" className="toolbar-btn" onClick={handleRetryLoad}>
                    重新載入
                  </button>
                )}
              </div>
            ) : !selectedSong ? (
              <div className="error-card">
                <p>目前沒有可顯示的歌詞檔案。</p>
              </div>
            ) : (
              <article className="markdown-body">
                <section className="song-hero">
                  <h1 className="song-hero-title">{parsed?.meta.title ?? selectedSong.title}</h1>
                  <div className="song-meta-grid">
                    {(parsed?.meta.artist || selectedSong.artist) && (
                      <span className="meta-pill">
                        <strong>歌手</strong> {parsed?.meta.artist || selectedSong.artist}
                      </span>
                    )}
                    {(parsed?.meta.lyricist || selectedSong.lyricist) && (
                      <span className="meta-pill">
                        <strong>作詞</strong> {parsed?.meta.lyricist || selectedSong.lyricist}
                      </span>
                    )}
                    {(parsed?.meta.composer || selectedSong.composer) && (
                      <span className="meta-pill">
                        <strong>作曲／編曲</strong>{' '}
                        {parsed?.meta.composer || selectedSong.composer}
                      </span>
                    )}
                    {(parsed?.meta.work || selectedSong.work) && (
                      <span className="meta-pill">
                        <strong>作品資訊</strong> {parsed?.meta.work || selectedSong.work}
                      </span>
                    )}
                    {parsed?.meta.youtubeUrl && (
                      <a
                        className="meta-link-pill"
                        href={parsed.meta.youtubeUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        ▶ YouTube 連結 ↗
                      </a>
                    )}
                  </div>
                </section>

                {youtubeId && (
                  <div ref={videoSlotRef} className="video-slot">
                    {showFloatingPlayer && (
                      <div className="video-placeholder-text">
                        <span>影片正在右下角懸浮播放</span>
                        <button type="button" className="toolbar-btn" onClick={scrollToPlayer}>
                          回到影片位置
                        </button>
                      </div>
                    )}
                    <div
                      className={`video-frame ${showFloatingPlayer ? 'is-floating' : ''} ${
                        isMiniMinimized ? 'is-minimized' : ''
                      }`}
                    >
                      {showFloatingPlayer && (
                        <div className="mini-player-bar">
                          <span className="mini-player-title">{selectedSong.title}</span>
                          <div className="mini-player-actions">
                            <button
                              type="button"
                              onClick={() => void seekRelative(-5)}
                              title="倒退 5 秒"
                            >
                              -5s
                            </button>
                            <button
                              type="button"
                              onClick={togglePlayPause}
                              title={isPlaying ? '暫停' : '播放'}
                            >
                              {isPlaying ? '⏸' : '▶'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void seekRelative(5)}
                              title="前進 5 秒"
                            >
                              +5s
                            </button>
                            <button
                              type="button"
                              onClick={() => setIsMiniMinimized((v) => !v)}
                              title={isMiniMinimized ? '展開影片畫面' : '縮小為迷你控制條'}
                            >
                              {isMiniMinimized ? '⤢' : '—'}
                            </button>
                            <button type="button" onClick={scrollToPlayer} title="回到影片位置">
                              ↑
                            </button>
                          </div>
                        </div>
                      )}
                      <div className="video-embed-wrapper">
                        <YouTube
                          key={youtubeId}
                          videoId={youtubeId}
                          onReady={onPlayerReady}
                          onStateChange={onPlayerStateChange}
                          opts={{
                            width: '100%',
                            height: '100%',
                            playerVars: {
                              autoplay: 0,
                              origin: window.location.origin,
                            },
                          }}
                        />
                      </div>
                    </div>
                  </div>
                )}

                <ReactMarkdown
                  remarkPlugins={[remarkGfm, remarkHeadingIds]}
                  components={markdownComponents}
                >
                  {displayedMarkdown}
                </ReactMarkdown>
              </article>
            )}
          </main>

          {tocItems.length > 0 && !contentLoading && !loadError && (
            <aside className="toc-rail" aria-label="章節目錄">
              <p className="toc-title">章節目錄</p>
              <ul className="toc-list">
                {tocItems.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={`toc-link level-${item.level}`}
                      onClick={() => scrollToHeading(item.id)}
                    >
                      {item.text}
                    </button>
                  </li>
                ))}
              </ul>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}

export default App;
