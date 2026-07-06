import fs from 'fs';
import { LIBRARY_FILE, OUTPUT_DIR, STATE_FILE } from './config.mjs';

function ensureOutputDir() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

export function songKey(title, artist, id) {
  const normalizedTitle = (title || '').trim().toLowerCase();
  const normalizedArtist = (artist || '').trim().toLowerCase();
  if (normalizedTitle || normalizedArtist) {
    return `${normalizedTitle}::${normalizedArtist}`;
  }
  if (id) return `id:${String(id).trim()}`;
  return '';
}

export function loadState() {
  ensureOutputDir();
  if (!fs.existsSync(STATE_FILE)) {
    return {
      version: 1,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      processedKeys: [],
      failed: [],
      stats: { collected: 0, skipped: 0, errors: 0 },
    };
  }
  return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
}

export function saveState(state) {
  ensureOutputDir();
  state.updatedAt = new Date().toISOString();
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

export function loadSongs() {
  ensureOutputDir();
  if (!fs.existsSync(LIBRARY_FILE)) return [];
  const raw = JSON.parse(fs.readFileSync(LIBRARY_FILE, 'utf8'));
  if (Array.isArray(raw)) return raw;
  if (raw?.data?.songs) return raw.data.songs;
  return [];
}

export function saveLibraryExport(songs) {
  ensureOutputDir();
  const file = {
    app: 'CifrasLetras',
    version: 1,
    type: 'library',
    exportedAt: new Date().toISOString(),
    data: {
      songs,
      repertoires: [],
    },
  };
  fs.writeFileSync(LIBRARY_FILE, JSON.stringify(file, null, 2), 'utf8');
}

export function upsertSong(songs, song) {
  const key = songKey(song.title, song.artist);
  const index = songs.findIndex((s) => songKey(s.title, s.artist) === key);
  if (index >= 0) {
    songs[index] = { ...songs[index], ...song, updatedAt: new Date().toISOString() };
    return 'updated';
  }
  songs.push(song);
  return 'added';
}

export function markProcessed(state, title, artist, id) {
  const key = songKey(title, artist, id);
  if (!key) return;
  if (!state.processedKeys.includes(key)) {
    state.processedKeys.push(key);
  }
}

export function isProcessed(state, title, artist, id) {
  const key = songKey(title, artist, id);
  if (!key) return false;
  return state.processedKeys.includes(key);
}

export function recordFailure(state, ref, error) {
  state.failed.push({
    at: new Date().toISOString(),
    ref,
    error: String(error),
  });
  state.stats.errors += 1;
}

export function getStatusSummary() {
  const state = loadState();
  const songs = loadSongs();
  return {
    running: false,
    outputFile: LIBRARY_FILE,
    songCount: songs.length,
    processed: state.processedKeys.length,
    stats: state.stats,
    updatedAt: state.updatedAt,
  };
}
