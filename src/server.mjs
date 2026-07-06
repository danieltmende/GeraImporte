import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { SERVER_PORT, APP_CHROME_PROFILE, SITE_URL, APP_VERSION } from './config.mjs';
import { runImport } from './runner.mjs';
import { getStatusSummary, loadState } from './progress.mjs';
import {
  openLoginBrowser,
  checkSessionLogin,
  captureBrowserPreview,
  isSessionOpen,
  closeLoginBrowser,
} from './session-manager.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

const app = express();
app.use(express.json());
app.use(express.static(PUBLIC_DIR));

let running = false;
let sessionLoggedIn = false;
let logHistory = [];
const sseClients = new Set();
const MAX_LOG_HISTORY = 500;

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    res.write(payload);
  }
}

function pushLog(entry) {
  logHistory.push(entry);
  if (logHistory.length > MAX_LOG_HISTORY) {
    logHistory = logHistory.slice(-MAX_LOG_HISTORY);
  }
  broadcast('log', entry);
}

function pushStats(stats) {
  broadcast('stats', stats);
}

function pushSession(status) {
  broadcast('session', status);
}

app.get('/api/status', (_req, res) => {
  const summary = getStatusSummary();
  res.json({
    ...summary,
    running,
    logCount: logHistory.length,
    version: APP_VERSION,
    session: {
      open: isSessionOpen(),
      loggedIn: sessionLoggedIn,
      profileDir: APP_CHROME_PROFILE,
    },
  });
});

app.get('/api/version', (_req, res) => {
  res.json({
    version: APP_VERSION,
    profileDir: APP_CHROME_PROFILE,
    port: SERVER_PORT,
  });
});

app.get('/api/logs', (_req, res) => {
  res.json(logHistory);
});

app.get('/api/session/status', async (_req, res) => {
  const status = isSessionOpen()
    ? await checkSessionLogin()
    : { open: false, loggedIn: false, message: 'Navegador não aberto.' };
  sessionLoggedIn = status.loggedIn;
  res.json({ ...status, profileDir: APP_CHROME_PROFILE });
});

app.get('/api/session/preview', async (_req, res) => {
  const image = await captureBrowserPreview();
  if (!image) {
    res.status(204).end();
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(image);
});

app.post('/api/session/open', async (_req, res) => {
  if (running) {
    res.status(409).json({ error: 'Aguarde a importação terminar.' });
    return;
  }

  try {
    await openLoginBrowser((msg) => {
      pushLog({ time: new Date().toLocaleTimeString('pt-BR'), level: 'info', message: msg });
    });

    const status = {
      open: true,
      loggedIn: false,
      url: `${SITE_URL}/acesso`,
      message: 'Navegador aberto. Faça login e clique em "Verificar login".',
    };
    sessionLoggedIn = false;
    pushSession(status);

    res.json({ ok: true, ...status, profileDir: APP_CHROME_PROFILE });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    pushLog({ time: new Date().toLocaleTimeString('pt-BR'), level: 'error', message });
    res.status(500).json({ error: message });
  }
});

app.post('/api/session/check', async (_req, res) => {
  try {
    const status = await checkSessionLogin();
    sessionLoggedIn = status.loggedIn;
    pushSession(status);
    pushLog({
      time: new Date().toLocaleTimeString('pt-BR'),
      level: status.loggedIn ? 'success' : 'warn',
      message: status.message,
    });
    res.json(status);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: message });
  }
});

app.post('/api/session/close', async (_req, res) => {
  if (running) {
    res.status(409).json({ error: 'Não é possível fechar durante a importação.' });
    return;
  }
  await closeLoginBrowser();
  sessionLoggedIn = false;
  pushSession({ open: false, loggedIn: false, message: 'Navegador fechado.' });
  res.json({ ok: true });
});

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  sseClients.add(res);

  const state = loadState();
  res.write(
    `event: stats\ndata: ${JSON.stringify({ ...state.stats, phase: running ? 'coletando' : 'aguardando', running })}\n\n`,
  );
  res.write(
    `event: session\ndata: ${JSON.stringify({ open: isSessionOpen(), loggedIn: sessionLoggedIn })}\n\n`,
  );

  for (const entry of logHistory.slice(-100)) {
    res.write(`event: log\ndata: ${JSON.stringify(entry)}\n\n`);
  }

  req.on('close', () => {
    sseClients.delete(res);
  });
});

app.post('/api/start', async (_req, res) => {
  if (running) {
    res.status(409).json({ error: 'Importação já em andamento.' });
    return;
  }

  if (!isSessionOpen()) {
    res.status(400).json({
      error: 'Abra o ToqueFácil e faça login antes de iniciar.',
    });
    return;
  }

  const check = await checkSessionLogin();
  if (!check.loggedIn) {
    res.status(400).json({ error: check.message || 'Login não confirmado.' });
    return;
  }

  running = true;
  sessionLoggedIn = true;
  logHistory = [];
  pushLog({ time: new Date().toLocaleTimeString('pt-BR'), level: 'info', message: 'Importação iniciada...' });
  pushStats({ phase: 'iniciando', running: true });

  res.json({ ok: true, message: 'Importação iniciada.' });

  try {
    const result = await runImport({
      onLog: pushLog,
      onStats: (stats) => pushStats({ ...stats, running: true }),
      resume: true,
    });

    pushLog({
      time: new Date().toLocaleTimeString('pt-BR'),
      level: 'success',
      message: `Concluído! ${result.stats.collected} coletada(s), arquivo salvo.`,
    });
    pushStats({ ...result.stats, phase: 'concluido', running: false, songCount: result.songCount });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    pushLog({ time: new Date().toLocaleTimeString('pt-BR'), level: 'error', message: `Falha: ${message}` });
    pushStats({ phase: 'erro', running: false, error: message });
  } finally {
    running = false;
    broadcast('done', { running: false });
  }
});

app.use((_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(SERVER_PORT, () => {
  console.log('');
  console.log(`  GeraImporte v${APP_VERSION}`);
  console.log('  ---------------------------');
  console.log(`  Abra: http://localhost:${SERVER_PORT}`);
  console.log(`  Perfil: ${APP_CHROME_PROFILE}`);
  console.log('');
  console.log('  IMPORTANTE: use SOMENTE esta pasta (GeraImporte).');
  console.log('  Nao use o projeto antigo em CifrasLetras/toquefacil-scraper.');
  console.log('');
});
