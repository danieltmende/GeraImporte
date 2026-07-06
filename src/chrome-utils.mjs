import { exec } from 'child_process';
import { promisify } from 'util';
import { chromium } from 'playwright';

const execAsync = promisify(exec);

const CDP_CANDIDATES = [
  'http://127.0.0.1:9222',
  'http://localhost:9222',
  'http://127.0.0.1:9223',
];

export async function isChromeRunning() {
  if (process.platform !== 'win32') return false;
  try {
    const { stdout } = await execAsync('tasklist /FI "IMAGENAME eq chrome.exe" /NH', {
      windowsHide: true,
    });
    return /chrome\.exe/i.test(stdout);
  } catch {
    return false;
  }
}

export async function tryConnectCdp(urls = CDP_CANDIDATES) {
  for (const url of urls) {
    try {
      const browser = await chromium.connectOverCDP(url);
      const context = browser.contexts()[0];
      if (context) return { browser, context, url };
    } catch {
      /* tenta próxima URL */
    }
  }
  return null;
}

export function isSystemChromeProfile(userDataDir) {
  return /Google[\\/]Chrome[\\/]User Data/i.test(userDataDir || '');
}

export function explainLaunchError(error) {
  const msg = error instanceof Error ? error.message : String(error);

  if (/sess[aã]o de navegador existente|existing session|has been closed|Target page/i.test(msg)) {
    return [
      'Não foi possível abrir o Chrome porque ele já está em uso.',
      '',
      'Solução 1 (recomendada): use o perfil próprio do GeraImporte — feche só a janela que o app abriu, não o Chrome do dia a dia.',
      'Solução 2: feche TODAS as janelas do Google Chrome (verifique o ícone na bandeja do sistema) e tente novamente.',
      'Solução 3: abra o Chrome com depuração remota e defina CDP_URL=http://127.0.0.1:9222',
    ].join('\n');
  }

  return msg;
}
