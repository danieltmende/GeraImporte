#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { DEFAULT_CONFIG, LIST_URL, parseArgs } from '../src/config.mjs';
import { closeBrowserSession, launchBrowserContext, gotoSafe } from '../src/browser.mjs';
import {
  collectSongRefsFromList,
  ensureLoggedIn,
  readPagination,
} from '../src/extractors.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

async function main() {
  const session = await launchBrowserContext(DEFAULT_CONFIG);
  const page = session.context.pages()[0] || (await session.context.newPage());

  try {
    await gotoSafe(page, LIST_URL, DEFAULT_CONFIG);
    await ensureLoggedIn(page);

    const pagination = await readPagination(page);
    const refs = await collectSongRefsFromList(page);

    const report = {
      url: page.url(),
      title: await page.title(),
      pagination,
      songCount: refs.length,
      sample: refs.slice(0, 10),
    };

    const outputDir = path.join(ROOT, 'output');
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(path.join(outputDir, 'inspect-report.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(outputDir, 'inspect-list.html'), await page.content(), 'utf8');

    console.log(JSON.stringify(report, null, 2));
  } finally {
    await closeBrowserSession(session);
  }
}

main().catch((error) => {
  console.error('Inspect falhou:', error instanceof Error ? error.message : error);
  process.exit(1);
});
