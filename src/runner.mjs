import path from 'path';
import { fileURLToPath } from 'url';
import {
  DEFAULT_CONFIG,
  LIST_URL,
  LIBRARY_FILE,
  formatDuration,
  sleep,
} from './config.mjs';
import {
  closeBrowserSession,
  gotoSafe,
  openEditorForSong,
  toCifrasLetrasSong,
  withRetry,
} from './browser.mjs';
import { getActivePage, getBrowserSession, isSessionOpen } from './session-manager.mjs';
import {
  collectSongRefsFromList,
  ensureLoggedIn,
  extractFromEditor,
  goToNextPage,
  goToPage,
  hasNextPage,
  readPagination,
} from './extractors.mjs';
import {
  isProcessed,
  loadSongs,
  loadState,
  markProcessed,
  recordFailure,
  saveLibraryExport,
  saveState,
  songKey,
  upsertSong,
} from './progress.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function createLogger(onLog) {
  return (message, level = 'info') => {
    const time = new Date().toLocaleTimeString('pt-BR');
    const entry = { time, level, message };
    onLog?.(entry);
    return entry;
  };
}

async function collectAllSongRefs(page, config, log, limit = 0) {
  const all = [];
  const seen = new Set();

  await gotoSafe(page, LIST_URL, config, (msg) => log(msg, 'debug'));
  await ensureLoggedIn(page);

  let pagination = await readPagination(page);
  let totalPages = Math.max(1, pagination.totalPages || 1);
  const expectedTotal = pagination.totalSongs || 0;

  log(
    `Paginação inicial: página ${pagination.currentPage} de ${totalPages}` +
      (expectedTotal ? ` | ~${expectedTotal} músicas no site` : ''),
  );

  let pageNum = 1;
  let emptyPages = 0;
  let itemsPerPage = 0;
  const maxPages = 500;

  while (pageNum <= maxPages) {
    if (pageNum !== pagination.currentPage) {
      try {
        await goToPage(page, pageNum, pagination);
      } catch (error) {
        const advanced = await goToNextPage(page, pagination);
        if (!advanced) {
          const message = error instanceof Error ? error.message : String(error);
          log(`Parando na página ${pageNum}: ${message}`, 'warn');
          break;
        }
      }
      pagination = await readPagination(page);
      pageNum = pagination.currentPage || pageNum;
    }

    totalPages = Math.max(totalPages, pagination.totalPages || 1, pageNum);
    if (expectedTotal > 0 && itemsPerPage > 0) {
      totalPages = Math.max(totalPages, Math.ceil(expectedTotal / itemsPerPage));
    }

    const refs = await collectSongRefsFromList(page);
    if (!itemsPerPage && refs.length > 0) {
      itemsPerPage = refs.length;
      if (expectedTotal > 0) {
        totalPages = Math.max(totalPages, Math.ceil(expectedTotal / itemsPerPage));
        log(`~${itemsPerPage} músicas por página → esperado ~${totalPages} página(s)`);
      }
    }

    let newOnPage = 0;

    for (const ref of refs) {
      const key = songKey(ref.title, ref.artist, ref.id) + `::${ref.editorUrl || ref.previewText || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push({ ...ref, page: pageNum });
      newOnPage += 1;
      if (limit > 0 && all.length >= limit) return all;
    }

    log(
      `Página ${pageNum}/${totalPages}: ${refs.length} na tela, ${newOnPage} nova(s) | acumulado: ${all.length}` +
        (expectedTotal ? ` / ~${expectedTotal}` : ''),
    );

    if (newOnPage === 0) {
      emptyPages += 1;
    } else {
      emptyPages = 0;
    }

    if (expectedTotal > 0 && all.length >= expectedTotal) {
      log(`Todas as ${expectedTotal} músicas foram listadas.`);
      break;
    }

    const nextExists = await hasNextPage(page, pageNum, { ...pagination, totalPages });
    if (!nextExists && emptyPages >= 2) {
      break;
    }

    if (pageNum >= totalPages && nextExists) {
      totalPages = pageNum + 1;
    }

    if (pageNum >= totalPages && !nextExists && emptyPages >= 1 && !expectedTotal) {
      break;
    }

    const nextPage = pageNum + 1;
    if (nextPage > totalPages && !nextExists) {
      break;
    }

    pageNum = nextPage;
  }

  if (expectedTotal > 0 && all.length < expectedTotal) {
    log(
      `Atenção: encontradas ${all.length} de ~${expectedTotal} músicas. Clique em Iniciar novamente para continuar.`,
      'warn',
    );
  }

  return all;
}

async function processSong(page, songRef, songs, state, config, log, dryRun, runStats) {
  const label = songRef.title || songRef.id || songRef.previewText || 'música';
  const alreadyKnown =
    isProcessed(state, songRef.title, songRef.artist, songRef.id) ||
    (songRef.title && songRef.artist && isProcessed(state, songRef.title, songRef.artist));

  if (alreadyKnown) {
    state.stats.skipped += 1;
    runStats.skipped += 1;
    log(`Pulando (já coletada): ${label}`, 'skip');
    return;
  }

  if (dryRun) {
    log(`[teste] ${label} (id=${songRef.id || '?'})`, 'debug');
    return;
  }

  await withRetry(
    `extrair ${label}`,
    async () => {
      await openEditorForSong(page, songRef, config, (msg) => log(msg, 'debug'));
      const extracted = await extractFromEditor(page);

      const merged = {
        title: extracted.title || songRef.title,
        artist: extracted.artist || songRef.artist,
        key: extracted.key || songRef.key,
        content: extracted.content,
        sourceUrl: extracted.sourceUrl,
      };

      if (!merged.content?.trim()) {
        throw new Error('Conteúdo da cifra vazio no editor.');
      }

      const song = toCifrasLetrasSong(merged);
      const action = upsertSong(songs, song);
      markProcessed(state, song.title, song.artist, songRef.id);
      state.stats.collected += 1;
      runStats.collected += 1;

      saveLibraryExport(songs);
      saveState(state);

      log(`${action === 'added' ? 'Coletada' : 'Atualizada'}: ${song.title} — ${song.artist}`, 'success');
    },
    config,
    (msg) => log(msg, 'warn'),
  );

  await gotoSafe(page, LIST_URL, config, () => {});
  if (songRef.page && songRef.page > 1) {
    const pagination = await readPagination(page);
    await goToPage(page, songRef.page, pagination);
  }

  await sleep(config.delayBetweenSongsMs);
}

/**
 * Executa a importação com callbacks para a interface.
 * @param {object} options
 * @param {(entry: {time:string, level:string, message:string}) => void} options.onLog
 * @param {(stats: object) => void} [options.onStats]
 * @param {boolean} [options.resume=true]
 * @param {number} [options.limit=0]
 * @param {boolean} [options.dryRun=false]
 * @param {object} [options.config]
 */
export async function runImport(options = {}) {
  const {
    onLog = () => {},
    onStats = () => {},
    resume = true,
    limit = 0,
    dryRun = false,
    config = DEFAULT_CONFIG,
  } = options;

  const log = createLogger(onLog);
  const started = Date.now();
  const runStats = { collected: 0, skipped: 0, errors: 0 };

  let state = loadState();
  let songs = loadSongs();

  if (!resume) {
    state = {
      version: 1,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      processedKeys: [],
      failed: [],
      stats: { collected: 0, skipped: 0, errors: 0 },
    };
    songs = [];
    saveState(state);
    saveLibraryExport(songs);
    log('Coleta reiniciada do zero.');
  } else {
    log(`Retomando: ${state.processedKeys.length} música(s) já processada(s).`);
  }

  onStats({ ...state.stats, total: songs.length, phase: 'iniciando' });

  if (!isSessionOpen()) {
    throw new Error('Abra o ToqueFácil e faça login antes de iniciar a importação.');
  }

  const loginCheck = await import('./session-manager.mjs').then((m) => m.checkSessionLogin());
  if (!loginCheck.loggedIn) {
    throw new Error(loginCheck.message || 'Faça login no ToqueFácil antes de importar.');
  }

  const page = getActivePage();
  const session = getBrowserSession();

  if (!page || !session?.context) {
    throw new Error(
      'Navegador não encontrado. Clique em "Abrir ToqueFácil", faça login e depois "Verificar login".',
    );
  }

  log('Usando sessão autenticada do navegador aberto.');

  try {
    const refs = await collectAllSongRefs(page, config, log, limit);
    const pending = refs.filter(
      (ref) =>
        !isProcessed(state, ref.title, ref.artist, ref.id) &&
        !(ref.title && ref.artist && isProcessed(state, ref.title, ref.artist)),
    );

    if (!refs.length) {
      throw new Error('Nenhuma música encontrada. Confirme o login no ToqueFácil.');
    }

    log(`Lista: ${refs.length} música(s) | Pendentes: ${pending.length} | Já coletadas: ${refs.length - pending.length}`);

    if (!pending.length) {
      log('Todas as músicas da lista já foram coletadas.', 'success');
      onStats({ ...state.stats, total: refs.length, phase: 'concluido', current: refs.length });
    } else {
      onStats({ ...state.stats, total: pending.length, phase: 'coletando', current: 0 });

      let index = 0;
      for (const ref of pending) {
        index += 1;
        const total = pending.length;
        log(`(${index}/${total}) Processando...`, 'progress');
        onStats({ ...state.stats, total, phase: 'coletando', current: index });

        try {
          await processSong(page, ref, songs, state, config, log, dryRun, runStats);
          onStats({ ...state.stats, total, phase: 'coletando', current: index });
        } catch (error) {
          recordFailure(state, ref, error);
          runStats.errors += 1;
          saveState(state);
          const message = error instanceof Error ? error.message : String(error);
          log(`Erro em "${ref.title || ref.id || 'música'}": ${message}`, 'error');
          onStats({ ...state.stats, total, phase: 'coletando', current: index });
        }
      }
    }
  } finally {
    await closeBrowserSession(session, { keepOpen: true });
  }

  const elapsed = formatDuration(Date.now() - started);
  const result = {
    ok: true,
    elapsed,
    outputFile: LIBRARY_FILE,
    stats: state.stats,
    songCount: songs.length,
  };

  log('--- Resumo ---', 'info');
  log(`Coletadas/atualizadas nesta execução: ${runStats.collected}`, 'info');
  log(`Puladas nesta execução: ${runStats.skipped}`, 'info');
  log(`Erros nesta execução: ${runStats.errors}`, 'info');
  log(`Total no arquivo JSON: ${songs.length} música(s)`, 'info');
  log(`Arquivo: ${LIBRARY_FILE}`, 'info');
  log(`Tempo: ${elapsed}`, 'info');
  log('Se faltarem músicas, clique em Iniciar importação novamente.', 'info');
  log('Importe no CifrasLetras em Config → Exportar/Importar backup.', 'info');

  onStats({ ...state.stats, total: songs.length, phase: 'concluido' });

  return result;
}
