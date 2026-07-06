import { LIST_URL } from './config.mjs';

const TITLE_SELECTORS = [
  'input[name*="titulo" i]',
  'input[name*="tit" i]',
  'input[id*="titulo" i]',
  'input[id*="tit" i]',
  'input[placeholder*="título" i]',
  'input[placeholder*="titulo" i]',
];

const ARTIST_SELECTORS = [
  'input[name*="artista" i]',
  'input[id*="artista" i]',
  'input[placeholder*="artista" i]',
];

const KEY_SELECTORS = [
  'select[name*="tom" i]',
  'select[id*="tom" i]',
  'input[name*="tom" i]',
  'input[id*="tom" i]',
];

const CONTENT_SELECTORS = [
  'textarea[name*="cifra" i]',
  'textarea[name*="letra" i]',
  'textarea[name*="texto" i]',
  'textarea[id*="cifra" i]',
  'textarea[id*="letra" i]',
  'textarea[id*="editor" i]',
  'textarea',
];

async function readField(page, selectors, mode = 'input') {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    if (!(await locator.count())) continue;
    try {
      if (mode === 'select') {
        const value = await locator.inputValue();
        const label = await locator.evaluate((el) => {
          const option = el.options?.[el.selectedIndex];
          return option?.textContent?.trim() || el.value;
        });
        if (label?.trim()) return label.trim();
        if (value?.trim()) return value.trim();
      } else {
        const value = await locator.inputValue();
        if (value?.trim()) return value.trim();
      }
    } catch {
      /* tenta próximo seletor */
    }
  }
  return '';
}

async function readContent(page) {
  let best = '';
  for (const selector of CONTENT_SELECTORS) {
    const locators = page.locator(selector);
    const count = await locators.count();
    for (let i = 0; i < count; i += 1) {
      const locator = locators.nth(i);
      const value = await locator.inputValue().catch(() => '');
      if (value.length > best.length) best = value;
    }
  }
  return best;
}

export async function extractFromEditor(page) {
  const title = await readField(page, TITLE_SELECTORS);
  const artist = await readField(page, ARTIST_SELECTORS);
  const key = await readField(page, KEY_SELECTORS, 'select');
  const content = await readContent(page);

  if (!title && !content) {
    throw new Error('Editor aberto, mas título e conteúdo não foram encontrados.');
  }

  return { title, artist, key, content, sourceUrl: page.url() };
}

export async function ensureLoggedIn(page) {
  await page.goto(LIST_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);

  const currentUrl = page.url();
  const bodyText = await page.locator('body').innerText();

  if (/\/acesso\b/i.test(currentUrl)) {
    throw new Error(
      'Sessão não autenticada. Faça login no Chrome e tente novamente.',
    );
  }

  if (
    currentUrl === 'https://www.toquefacil.com.br/' ||
    currentUrl === 'https://www.toquefacil.com.br'
  ) {
    if (/cadastre-se|entrar/i.test(bodyText) && !/minhas\s*músicas|minhas\s*musicas/i.test(bodyText)) {
      throw new Error(
        'Redirecionado para a página inicial. Verifique se o Chrome está autenticado no ToqueFácil.',
      );
    }
  }

  const hasListMarkers = await page.evaluate(() => {
    const text = document.body?.innerText || '';
    const hasTable = document.querySelectorAll('table tr').length > 1;
    const hasSongButtons = document.querySelectorAll('[onclick*="AbrePainel"], [onclick*="editormusica"], a[href*="editormusica"]').length > 0;
    const hasPagination = /MoverPagina|paginação|página\s*\d/i.test(text) || document.querySelector('.pagination');
    return hasTable || hasSongButtons || /minhas\s*músicas|minhas\s*musicas/i.test(text) || hasPagination;
  });

  if (!hasListMarkers) {
    throw new Error('Página "Minhas músicas" não reconhecida. Confirme o login no ToqueFácil.');
  }

  return true;
}

export async function readPagination(page) {
  return page.evaluate(() => {
    const result = { currentPage: 1, totalPages: 1, filter: '', totalSongs: 0, hasNextButton: false };

    const text = document.body?.innerText || '';

    const pageMatch =
      text.match(/p[aá]gina\s*(\d+)\s*(?:de|\/)\s*(\d+)/i) ||
      text.match(/(\d+)\s*\/\s*(\d+)\s*(?:p[aá]ginas?)?/i);
    if (pageMatch) {
      result.currentPage = Number(pageMatch[1]) || 1;
      result.totalPages = Math.max(Number(pageMatch[2]) || 1, result.currentPage);
    }

    const totalMatch =
      text.match(/(\d+)\s*m[uú]sicas?\s*(?:cadastradas|encontradas|no total)?/i) ||
      text.match(/total\s*(?:de)?\s*(\d+)\s*m[uú]sicas?/i) ||
      text.match(/exibindo\s*\d+\s*(?:a|de)\s*(\d+)/i) ||
      text.match(/de\s*(\d+)\s*m[uú]sicas?/i);
    if (totalMatch) {
      result.totalSongs = Number(totalMatch[1]) || 0;
    }

    let maxPage = result.totalPages;
    let maxTotalArg = 0;

    for (const el of document.querySelectorAll('[onclick*="MoverPagina"], a, li, span, button')) {
      const onclick = el.getAttribute('onclick') || '';
      const m = onclick.match(/MoverPagina\s*\(\s*(\d+)\s*,\s*(\d+)/i);
      if (m) {
        maxPage = Math.max(maxPage, Number(m[1]));
        maxTotalArg = Math.max(maxTotalArg, Number(m[2]));
      }
      const label = (el.textContent || '').trim();
      if (/^\d+$/.test(label)) {
        maxPage = Math.max(maxPage, Number(label));
      }
      if (/pr[oó]xim|seguinte|»|›|>>/i.test(label) && onclick.includes('MoverPagina')) {
        result.hasNextButton = true;
      }
    }

    if (maxTotalArg > 0) {
      result.totalPages = Math.max(result.totalPages, maxTotalArg);
      maxPage = Math.max(maxPage, maxTotalArg);
    }

    const paginaGlobal = Number(window.pagina);
    if (Number.isFinite(paginaGlobal) && paginaGlobal > 0) {
      result.currentPage = paginaGlobal;
    }

    for (const key of ['totalPaginas', 'paginas', 'qtdPaginas', 'total_paginas', 'paginaAtual']) {
      const v = Number(window[key]);
      if (Number.isFinite(v) && v > 0) {
        if (key === 'paginaAtual') result.currentPage = v;
        else maxPage = Math.max(maxPage, v);
      }
    }

    const filterEl = document.querySelector(
      'input[name*="filtro" i], input[id*="filtro" i], input[name*="busca" i], input[id*="busca" i]',
    );
    if (filterEl) {
      result.filter = filterEl.value || '';
    }

    result.totalPages = Math.max(maxPage, result.currentPage, 1);
    return result;
  });
}

export async function waitForListRefresh(page, previousSignature = '') {
  await page
    .waitForFunction(
      (prev) => {
        const rows = document.querySelectorAll(
          'table tbody tr, [onclick*="AbrePainel"], a[href*="editormusica"]',
        );
        const sig = `${rows.length}:${(document.body?.innerText || '').slice(0, 400)}`;
        return rows.length > 0 && (!prev || sig !== prev);
      },
      previousSignature,
      { timeout: 15000 },
    )
    .catch(() => {});
  await page.waitForTimeout(1200);
}

async function listSignature(page) {
  return page.evaluate(() => {
    const rows = document.querySelectorAll(
      'table tbody tr, [onclick*="AbrePainel"], a[href*="editormusica"]',
    );
    return `${rows.length}:${(document.body?.innerText || '').slice(0, 400)}`;
  });
}

export async function hasNextPage(page, currentPage, pagination = {}) {
  return page.evaluate(({ currentPage, totalPages, hasNextButton }) => {
    if (hasNextButton) return true;
    if (totalPages > currentPage) return true;

    for (const el of document.querySelectorAll('[onclick*="MoverPagina"]')) {
      const onclick = el.getAttribute('onclick') || '';
      const next = onclick.match(/MoverPagina\s*\(\s*(\d+)\s*,/i);
      if (next && Number(next[1]) > currentPage) return true;
      const label = (el.textContent || '').trim();
      if (/pr[oó]xim|seguinte|»|›|>>/i.test(label)) return true;
    }

    const labels = [...document.querySelectorAll('.pagination a, ul.pagination a, nav a, li a')];
    return labels.some((el) => Number((el.textContent || '').trim()) > currentPage);
  }, {
    currentPage,
    totalPages: pagination.totalPages || 1,
    hasNextButton: pagination.hasNextButton || false,
  });
}

export async function goToPage(page, targetPage, pagination) {
  const current = pagination?.currentPage || 1;
  if (targetPage === current) return;

  const before = await listSignature(page);

  const moved = await page.evaluate(({ targetPage, filter, totalPages }) => {
    const safeTotal = Math.max(
      totalPages || 0,
      Number(window.totalPaginas || window.paginas || window.qtdPaginas || 0),
      9999,
    );

    const link = [...document.querySelectorAll('a[onclick*="MoverPagina"], [onclick*="MoverPagina"]')].find((el) => {
      const onclick = el.getAttribute('onclick') || '';
      return (
        onclick.includes(`MoverPagina(${targetPage},`) ||
        onclick.includes(`MoverPagina( ${targetPage},`) ||
        onclick.includes(`MoverPagina(${targetPage} ,`)
      );
    });

    if (link) {
      link.click();
      return 'onclick';
    }

    const numeric = [...document.querySelectorAll('.pagination a, ul.pagination a, nav a, li a')].find(
      (el) => (el.textContent || '').trim() === String(targetPage),
    );
    if (numeric) {
      numeric.click();
      return 'numeric';
    }

    if (typeof window.MoverPagina === 'function') {
      window.MoverPagina(targetPage, safeTotal, filter || '');
      return 'MoverPagina';
    }

    return null;
  }, {
    targetPage,
    filter: pagination?.filter || '',
    totalPages: pagination?.totalPages || 0,
  });

  if (!moved) {
    throw new Error(`Não foi possível navegar para a página ${targetPage}.`);
  }

  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await waitForListRefresh(page, before);
}

export async function goToNextPage(page, pagination) {
  const current = pagination?.currentPage || 1;
  const before = await listSignature(page);

  const moved = await page.evaluate(({ current, filter, totalPages }) => {
    const nextLink = [...document.querySelectorAll('[onclick*="MoverPagina"]')].find((el) => {
      const onclick = el.getAttribute('onclick') || '';
      const label = (el.textContent || '').trim();
      if (/pr[oó]xim|seguinte|»|›|>>/i.test(label)) return true;
      const m = onclick.match(/MoverPagina\s*\(\s*(\d+)\s*,/i);
      return m && Number(m[1]) === current + 1;
    });

    if (nextLink) {
      nextLink.click();
      return 'next-click';
    }

    if (typeof window.MoverPagina === 'function') {
      const safeTotal = Math.max(
        totalPages || 0,
        Number(window.totalPaginas || window.paginas || window.qtdPaginas || 0),
        9999,
      );
      window.MoverPagina(current + 1, safeTotal, filter || '');
      return 'MoverPagina';
    }

    return null;
  }, {
    current,
    filter: pagination?.filter || '',
    totalPages: pagination?.totalPages || 0,
  });

  if (!moved) return false;

  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await waitForListRefresh(page, before);
  return true;
}

export async function collectSongRefsFromList(page) {
  return page.evaluate(() => {
    const refs = [];
    const seen = new Set();

    const isValidRef = (ref) => {
      const title = (ref.title || '').trim().toLowerCase();
      const junk = ['nova', 'novo', 'buscar', 'filtrar', 'entrar', 'sair', 'início', 'inicio'];
      if (!ref.id && junk.includes(title)) return false;
      if (ref.editorUrl && /editormusica\/?$/i.test(ref.editorUrl) && !ref.id) return false;
      if (!ref.id && !ref.title) return false;
      if (title.length < 2) return false;
      return true;
    };

    const pushRef = (ref) => {
      if (!isValidRef(ref)) return;
      const key = `${ref.id || ''}|${ref.title || ''}|${ref.artist || ''}|${ref.editorUrl || ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      refs.push(ref);
    };

    const rows = [...document.querySelectorAll('table tbody tr, table tr, .list-group-item, [data-id]')];
    for (const row of rows) {
      const text = (row.innerText || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length < 3) continue;

      const onclick = row.getAttribute('onclick') || '';
      const rowHtml = row.innerHTML || '';

      let id = null;
      const idMatch =
        onclick.match(/AbrePainel\((\d+)\)/i) ||
        onclick.match(/editormusica\/?(\d+)/i) ||
        rowHtml.match(/AbrePainel\((\d+)\)/i) ||
        rowHtml.match(/editormusica\/?(\d+)/i) ||
        rowHtml.match(/editormusica\?[^"']*(?:id|cod|musica)=(\d+)/i);

      if (idMatch) id = idMatch[1];

      const editLink = row.querySelector('a[href*="editormusica"], button[onclick*="editormusica"], [onclick*="editormusica"]');
      let editorUrl = editLink?.getAttribute('href') || null;
      if (editorUrl && !/^https?:/i.test(editorUrl)) {
        editorUrl = new URL(editorUrl, window.location.origin).href;
      }

      if (!id && editorUrl) {
        const fromUrl = editorUrl.match(/(?:\/|=)(\d+)\b/);
        if (fromUrl) id = fromUrl[1];
      }

      const cells = [...row.querySelectorAll('td')].map((td) => (td.innerText || '').trim()).filter(Boolean);
      let title = cells[0] || '';
      let artist = cells[1] || '';
      let key = cells.find((c) => /^[A-G][#b]?m?$/i.test(c)) || '';

      if (!title) {
        const titleEl = row.querySelector('a, strong, .titulo, .title');
        title = titleEl?.textContent?.trim() || '';
      }

      if (!artist && cells.length >= 2) artist = cells[1];
      if (!title && !id && !editorUrl) continue;

      pushRef({
        id,
        title,
        artist,
        key,
        editorUrl,
        listUrl: window.location.href,
        editSelector: editLink
          ? `a[href="${editLink.getAttribute('href')}"], [onclick="${editLink.getAttribute('onclick')}"]`
          : null,
        previewText: text.slice(0, 180),
      });
    }

    const anchors = [...document.querySelectorAll('a[href*="editormusica"], [onclick*="AbrePainel"]')];
    for (const el of anchors) {
      const href = el.getAttribute('href') || '';
      const onclick = el.getAttribute('onclick') || '';
      const title = (el.textContent || '').trim();
      let id = null;
      let editorUrl = null;

      const idMatch =
        onclick.match(/AbrePainel\((\d+)\)/i) ||
        href.match(/editormusica\/?(\d+)/i) ||
        href.match(/(?:id|cod|musica)=(\d+)/i);
      if (idMatch) id = idMatch[1];

      if (href.includes('editormusica')) {
        editorUrl = /^https?:/i.test(href) ? href : new URL(href, window.location.origin).href;
      }

      if (!id && !editorUrl && !title) continue;

      pushRef({
        id,
        title,
        artist: '',
        key: '',
        editorUrl,
        listUrl: window.location.href,
        editSelector: null,
        previewText: title,
      });
    }

    return refs;
  });
}
