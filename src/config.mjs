import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

export const SITE_URL = 'https://www.toquefacil.com.br';
export const LIST_URL = `${SITE_URL}/minhasmusicas`;

export const OUTPUT_DIR = path.join(ROOT, 'output');
export const STATE_FILE = path.join(OUTPUT_DIR, 'state.json');
export const LIBRARY_FILE = path.join(OUTPUT_DIR, 'cifras-letras-biblioteca-toquefacil.json');

/** Perfil dedicado do GeraImporte — não conflita com o Chrome do dia a dia */
export const APP_CHROME_PROFILE = path.join(ROOT, '.chrome-profile');

const SYSTEM_CHROME_PROFILE = path.join(
  process.env.LOCALAPPDATA || '',
  'Google',
  'Chrome',
  'User Data',
);

/** @deprecated mantido só para referência — não é mais usado */
export { SYSTEM_CHROME_PROFILE };

export const DEFAULT_CONFIG = {
  cdpUrl: process.env.CDP_URL || '',
  /** Sempre perfil do app — variáveis de ambiente do Chrome do sistema são ignoradas */
  chromeUserDataDir: APP_CHROME_PROFILE,
  chromeProfile: process.env.CHROME_PROFILE || 'Default',
  headless: process.env.HEADLESS === '1',
  pageSize: Number(process.env.PAGE_SIZE) || 0,
  maxRetries: Number(process.env.MAX_RETRIES) || 5,
  retryDelayMs: Number(process.env.RETRY_DELAY_MS) || 3000,
  navigationTimeoutMs: Number(process.env.NAV_TIMEOUT_MS) || 60000,
  delayBetweenSongsMs: Number(process.env.DELAY_MS) || 800,
};

export const SERVER_PORT = Number(process.env.PORT) || 3847;
export const APP_VERSION = '1.3.0';

export function parseArgs(argv) {
  const args = {
    resume: true,
    dryRun: false,
    inspectOnly: false,
    limit: 0,
  };

  for (const arg of argv) {
    if (arg === '--no-resume') args.resume = false;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--inspect') args.inspectOnly = true;
    else if (arg.startsWith('--limit=')) args.limit = Number(arg.split('=')[1]) || 0;
    else if (arg.startsWith('--cdp=')) DEFAULT_CONFIG.cdpUrl = arg.slice('--cdp='.length);
    else if (arg.startsWith('--profile-dir=')) {
      DEFAULT_CONFIG.chromeUserDataDir = arg.slice('--profile-dir='.length);
    } else if (arg.startsWith('--profile=')) {
      DEFAULT_CONFIG.chromeProfile = arg.slice('--profile='.length);
    }
  }

  return args;
}

export function formatDuration(ms) {
  const sec = Math.floor(ms / 1000);
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return min > 0 ? `${min}m ${rem}s` : `${sec}s`;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function defaultChromeArgs() {
  return [
    '--disable-blink-features=AutomationControlled',
    '--no-first-run',
    '--no-default-browser-check',
  ];
}

export function chromeProfileDir(config = DEFAULT_CONFIG) {
  if (config.chromeProfile && config.chromeProfile !== 'Default') {
    return path.join(config.chromeUserDataDir, config.chromeProfile);
  }
  return config.chromeUserDataDir;
}

export function platformHint() {
  return `${os.platform()} ${os.release()}`;
}
