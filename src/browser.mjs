import { chromium } from 'playwright';
import {
  DEFAULT_CONFIG,
  APP_CHROME_PROFILE,
  defaultChromeArgs,
  sleep,
} from './config.mjs';
import {
  explainLaunchError,
  isChromeRunning,
  isSystemChromeProfile,
  tryConnectCdp,
} from './chrome-utils.mjs';
import { getAppProfileDir, getBrowserSession } from './session-manager.mjs';

export async function launchBrowserContext(config = DEFAULT_CONFIG, onLog = console.log) {
  const existing = getBrowserSession();
  if (existing?.context) {
    const page = existing.context.pages().find((p) => !p.isClosed()) || (await existing.context.newPage());
    onLog('Reutilizando navegador já aberto para login.');
    return { browser: existing.context, context: existing.context, mode: 'persistent', reused: true };
  }

  if (config.cdpUrl) {
    onLog(`Conectando ao Chrome via CDP: ${config.cdpUrl}`);
    const browser = await chromium.connectOverCDP(config.cdpUrl);
    const context = browser.contexts()[0] ?? (await browser.newContext());
    return { browser, context, mode: 'cdp' };
  }

  const userDataDir = getAppProfileDir();
  const usingSystemProfile = isSystemChromeProfile(config.chromeUserDataDir);

  if (usingSystemProfile && (await isChromeRunning())) {
    onLog('Chrome em execução detectado. Tentando conexão remota...');
    const cdp = await tryConnectCdp();
    if (cdp) {
      onLog(`Conectado ao Chrome via ${cdp.url}`);
      return { browser: cdp.browser, context: cdp.context, mode: 'cdp' };
    }

    throw new Error(
      [
        'O Google Chrome já está aberto.',
        'Use o botão "Abrir ToqueFácil" neste app — ele abre um navegador separado do GeraImporte.',
      ].join('\n'),
    );
  }

  onLog('Abrindo navegador do GeraImporte (perfil próprio, independente do seu Chrome).');

  try {
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chrome',
      headless: config.headless,
      args: defaultChromeArgs(),
      viewport: { width: 1400, height: 900 },
      ignoreHTTPSErrors: true,
    });

    return { browser: context, context, mode: 'persistent' };
  } catch (error) {
    throw new Error(explainLaunchError(error));
  }
}

export async function withRetry(label, fn, config = DEFAULT_CONFIG, onLog = console.log) {
  let lastError;
  for (let attempt = 1; attempt <= config.maxRetries; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      const retryable =
        /timeout|net::|ECONN|ENOTFOUND|ERR_|navigation|disconnected|closed/i.test(message);

      if (!retryable || attempt === config.maxRetries) {
        throw error;
      }

      const wait = config.retryDelayMs * attempt;
      onLog(`Tentativa ${attempt}/${config.maxRetries} falhou: ${message}`);
      onLog(`Aguardando ${wait}ms...`);
      await sleep(wait);
    }
  }
  throw lastError;
}

export async function gotoSafe(page, url, config = DEFAULT_CONFIG, onLog = () => {}) {
  return withRetry(
    `navegar para ${url}`,
    async () => {
      await page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: config.navigationTimeoutMs,
      });
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    },
    config,
    onLog,
  );
}

export async function closeBrowserSession(session, { keepOpen = false } = {}) {
  if (!session || keepOpen || session.reused) return;
  if (session.mode === 'cdp') return;
  await session.context.close();
}

export function resolveEditorUrl(songId) {
  const id = String(songId).trim();
  return [
    `https://www.toquefacil.com.br/editormusica/${id}`,
    `https://www.toquefacil.com.br/editormusica?id=${id}`,
    `https://www.toquefacil.com.br/editormusica?cod=${id}`,
    `https://www.toquefacil.com.br/editormusica?musica=${id}`,
  ];
}

export async function openEditorForSong(page, songRef, config = DEFAULT_CONFIG, onLog = () => {}) {
  if (songRef.editorUrl) {
    await gotoSafe(page, songRef.editorUrl, config, onLog);
    if (await isEditorPage(page)) return songRef.editorUrl;
  }

  if (songRef.editSelector) {
    await gotoSafe(page, songRef.listUrl || 'https://www.toquefacil.com.br/minhasmusicas', config, onLog);
    const locator = page.locator(songRef.editSelector).first();
    if (await locator.count()) {
      await Promise.all([
        page.waitForURL(/editormusica/i, { timeout: config.navigationTimeoutMs }).catch(() => null),
        locator.click(),
      ]);
      if (await isEditorPage(page)) return page.url();
    }
  }

  for (const url of resolveEditorUrl(songRef.id)) {
    await gotoSafe(page, url, config, onLog);
    if (await isEditorPage(page)) return url;
  }

  throw new Error(`Não foi possível abrir o editor da música (id=${songRef.id || 'desconhecido'})`);
}

export async function isEditorPage(page) {
  const url = page.url();
  if (/editormusica/i.test(url)) return true;

  const hasEditorMarkers = await page.evaluate(() => {
    const hasTextarea = document.querySelectorAll('textarea').length > 0;
    const hasTitleField = !!document.querySelector(
      'input[name*="tit"], input[id*="tit"], input[placeholder*="título" i], input[placeholder*="titulo" i]',
    );
    const hasUpdateButton = /atualizar/i.test(document.body?.innerText || '');
    return hasTextarea && (hasTitleField || hasUpdateButton);
  });

  return hasEditorMarkers;
}

export function makeSongId() {
  return globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function toCifrasLetrasSong({ title, artist, key, content, sourceUrl }) {
  const now = new Date().toISOString();
  return {
    id: makeSongId(),
    title: (title || 'Sem título').trim(),
    artist: (artist || 'Artista desconhecido').trim(),
    key: key?.trim() || undefined,
    content: (content || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n'),
    sourceUrl: sourceUrl || undefined,
    createdAt: now,
    updatedAt: now,
  };
}

export { APP_CHROME_PROFILE };
