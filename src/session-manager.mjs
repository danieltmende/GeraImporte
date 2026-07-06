import fs from 'fs';
import { chromium } from 'playwright';
import {
  APP_CHROME_PROFILE,
  SITE_URL,
  LIST_URL,
  defaultChromeArgs,
  sleep,
} from './config.mjs';

/** Sempre usa o perfil do app — nunca o Chrome do sistema */
export function getAppProfileDir() {
  fs.mkdirSync(APP_CHROME_PROFILE, { recursive: true });
  return APP_CHROME_PROFILE;
}

let session = null;

export function getBrowserSession() {
  return session;
}

export function isSessionOpen() {
  return Boolean(session?.context);
}

async function launchAppBrowser(profileDir, onLog) {
  const baseOptions = {
    headless: false,
    args: [...defaultChromeArgs(), '--start-maximized'],
    viewport: null,
    ignoreHTTPSErrors: true,
  };

  const attempts = [
    { label: 'Google Chrome', options: { ...baseOptions, channel: 'chrome' } },
    { label: 'Chromium (Playwright)', options: { ...baseOptions, channel: 'chromium' } },
    { label: 'Microsoft Edge', options: { ...baseOptions, channel: 'msedge' } },
    { label: 'navegador padrão Playwright', options: baseOptions },
  ];

  let lastError;
  for (const attempt of attempts) {
    try {
      onLog(`Tentando abrir com ${attempt.label}...`);
      const context = await chromium.launchPersistentContext(profileDir, attempt.options);
      return context;
    } catch (error) {
      lastError = error;
      onLog(`Falha com ${attempt.label}: ${error instanceof Error ? error.message : error}`);
    }
  }

  throw lastError || new Error('Não foi possível abrir o navegador.');
}

async function gotoWithRetry(page, url, onLog) {
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      if (page.isClosed()) {
        throw new Error('Página do navegador foi fechada.');
      }
      await page.goto(url, {
        waitUntil: attempt < 3 ? 'domcontentloaded' : 'commit',
        timeout: 60000,
      });
      await page.waitForLoadState('load', { timeout: 15000 }).catch(() => {});
      return;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      onLog(`Navegação tentativa ${attempt}/4: ${message}`);
      if (attempt < 4) await sleep(1200 * attempt);
    }
  }
  throw lastError;
}

async function preparePage(context) {
  await sleep(1200);

  const pages = context.pages().filter((p) => !p.isClosed());
  let page = pages.find((p) => p.url() !== 'about:blank') || pages[0];

  if (!page || page.isClosed()) {
    page = await context.newPage();
  }

  for (const p of context.pages()) {
    if (p !== page && !p.isClosed() && p.url() === 'about:blank') {
      await p.close().catch(() => {});
    }
  }

  await page.bringToFront().catch(() => {});
  return page;
}

export async function openLoginBrowser(onLog = () => {}) {
  if (session?.context) {
    try {
      const page = await preparePage(session.context);
      session.page = page;
      await gotoWithRetry(page, `${SITE_URL}/acesso`, onLog);
      onLog('Navegador já aberto — atualizando página de login.');
      return session;
    } catch {
      await closeLoginBrowser();
    }
  }

  const profileDir = getAppProfileDir();
  onLog(`Abrindo navegador do GeraImporte (${profileDir})`);

  const context = await launchAppBrowser(profileDir, onLog);
  const page = await preparePage(context);

  await gotoWithRetry(page, `${SITE_URL}/acesso`, onLog);

  session = { context, page, mode: 'persistent', profileDir };
  onLog('Navegador aberto! Faça login no ToqueFácil e clique em "Verificar login".');
  return session;
}

export async function checkSessionLogin() {
  if (!session?.context) {
    return { open: false, loggedIn: false, message: 'Navegador não está aberto.' };
  }

  const page = await preparePage(session.context).catch(() => null);
  if (!page) {
    return { open: false, loggedIn: false, message: 'Navegador foi fechado. Clique em Abrir ToqueFácil.' };
  }

  session.page = page;

  try {
    await gotoWithRetry(page, LIST_URL, () => {});
  } catch (error) {
    return {
      open: true,
      loggedIn: false,
      url: page.url(),
      message: `Erro ao acessar Minhas músicas: ${error instanceof Error ? error.message : error}`,
    };
  }

  await sleep(1500);

  const currentUrl = page.url();
  const bodyText = await page.locator('body').innerText().catch(() => '');

  if (/\/acesso\b/i.test(currentUrl)) {
    return {
      open: true,
      loggedIn: false,
      url: currentUrl,
      message: 'Ainda na tela de login. Informe email e senha no navegador.',
    };
  }

  if (
    currentUrl === 'https://www.toquefacil.com.br/' ||
    currentUrl === 'https://www.toquefacil.com.br'
  ) {
    if (/cadastre-se|entrar/i.test(bodyText) && !/minhas\s*músicas|minhas\s*musicas/i.test(bodyText)) {
      return {
        open: true,
        loggedIn: false,
        url: currentUrl,
        message: 'Sessão não autenticada. Faça login no navegador aberto.',
      };
    }
  }

  const hasList = await page.evaluate(() => {
    const text = document.body?.innerText || '';
    const hasTable = document.querySelectorAll('table tr').length > 1;
    const hasSongButtons = document.querySelectorAll(
      '[onclick*="AbrePainel"], [onclick*="editormusica"], a[href*="editormusica"]',
    ).length > 0;
    return (
      hasTable ||
      hasSongButtons ||
      /minhas\s*músicas|minhas\s*musicas/i.test(text) ||
      !!document.querySelector('.pagination')
    );
  });

  if (!hasList) {
    return {
      open: true,
      loggedIn: false,
      url: currentUrl,
      message: 'Login não confirmado. Acesse Minhas músicas no navegador.',
    };
  }

  return {
    open: true,
    loggedIn: true,
    url: currentUrl,
    message: 'Sessão autenticada! Pode iniciar a importação.',
  };
}

export async function captureBrowserPreview() {
  const page = session?.page;
  if (!page || page.isClosed()) return null;
  try {
    return await page.screenshot({ type: 'jpeg', quality: 55 });
  } catch {
    return null;
  }
}

export function getActivePage() {
  if (!session?.context) return null;
  const pages = session.context.pages().filter((p) => !p.isClosed());
  if (!pages.length) return null;
  session.page = pages[0];
  return session.page;
}

export async function closeLoginBrowser() {
  if (session?.context) {
    await session.context.close().catch(() => {});
  }
  session = null;
}
