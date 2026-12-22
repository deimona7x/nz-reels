'use strict';

const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  screen,
  session: electronSession,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');

// Em builds portáteis lançados por scripts, o pipe de stdio pode ser fechado
// enquanto o app ainda está abrindo. Erros de escrita no console não devem
// derrubar o player.
if (process.stdout && typeof process.stdout.on === 'function') process.stdout.on('error', () => {});
if (process.stderr && typeof process.stderr.on === 'function') process.stderr.on('error', () => {});

const { PineDramaError } = require('./src/pinedrama-api');
const { ServiceError } = require('./src/service-error');
const { ServiceManager } = require('./src/service-manager');
const { MediaCache } = require('./src/media-cache');
const { ProgressStore } = require('./src/progress-store');

const APP_NAME = 'NZ Reels';
const APP_VERSION = app.getVersion();
const SMOKE_TEST = process.argv.includes('--smoke-test');
const APP_ICON = path.join(__dirname, 'assets', 'icon.png');

app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId('com.personal.nzreels');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let mainWindow = null;
let progressStore = null;
let mediaCache = null;
let serviceManager = null;
let ipcRegistered = false;
const expandedWindows = new WeakMap();

function configureUserData() {
  if (SMOKE_TEST) {
    const smokeData = fs.mkdtempSync(path.join(app.getPath('temp'), 'NZ Reels Smoke Data-'));
    app.setPath('userData', smokeData);
  } else {
    app.setPath('userData', path.join(app.getPath('appData'), APP_NAME));
  }
}

configureUserData();

const gotSingleInstanceLock = SMOKE_TEST ? true : app.requestSingleInstanceLock();

function safeErrorMessage(error) {
  if (error instanceof PineDramaError) return error.message;
  if (error instanceof ServiceError) return error.message;
  if (error && error.public === true && error.message) return error.message;
  if (error && error.code === 'INVALID_PROGRESS') return 'Não foi possível salvar o progresso.';
  return 'Não foi possível concluir a operação. Tente novamente.';
}

function wrapIpc(handler, options = {}) {
  return async (event, payload) => {
    try {
      const data = await handler(payload && typeof payload === 'object' ? payload : {}, event);
      return { ok: true, data };
    } catch (error) {
      if (!options.quiet) {
        console.error(`[NZ Reels] ${options.name || 'IPC'}:`, error && error.stack ? error.stack : error);
      }
      return {
        ok: false,
        error: {
          message: safeErrorMessage(error),
          code: error && error.code ? String(error.code) : 'ERROR',
          retryable: !error || error.retryable !== false,
        },
      };
    }
  };
}

function sanitizeInteger(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function sanitizeCursor(value) {
  if (value === undefined || value === null) return '0';
  const text = String(value).trim();
  if (!text || text.length > 200) return '0';
  return text;
}

function sanitizeServiceId(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^[a-z0-9_-]{1,30}$/.test(text) ? text : '';
}

function requireServiceId(value) {
  const serviceId = sanitizeServiceId(value);
  if (!serviceId) throw new ServiceError('Serviço não reconhecido.', { retryable: false });
  return serviceId;
}

function sanitizeTabKey(value) {
  if (value === undefined || value === null) return '';
  const text = String(value).trim();
  if (!text || text.length > 120 || /[\u0000-\u001f\u007f]/.test(text)) return '';
  return text;
}

function sanitizeKeyword(value) {
  if (value === undefined || value === null) return '';
  const text = String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80);
  return text;
}

function sanitizeIdentifier(value, maxLength = 200) {
  if (value === undefined || value === null) return '';
  const text = String(value).trim();
  if (!text || text.length > maxLength || /[\s\u0000-\u001f\u007f]/.test(text)) return '';
  return text;
}

function registerIpcHandlers() {
  if (ipcRegistered) return;
  ipcRegistered = true;

  ipcMain.handle('nz:services', wrapIpc(async () => serviceManager.listServices(), { name: 'serviços' }));

  ipcMain.handle('nz:catalog-initial', wrapIpc(async (payload) => {
    const serviceId = requireServiceId(payload.serviceId);
    const cursor = sanitizeCursor(payload.cursor);
    const count = sanitizeInteger(payload.count, 20, 1, 50);
    return serviceManager.initialCatalog({ serviceId, cursor, count });
  }, { name: 'catálogo-inicial' }));

  ipcMain.handle('nz:catalog', wrapIpc(async (payload) => {
    const serviceId = requireServiceId(payload.serviceId);
    const tabKey = sanitizeTabKey(payload.tabKey);
    const cursor = sanitizeCursor(payload.cursor);
    const count = sanitizeInteger(payload.count, 20, 1, 50);
    return serviceManager.catalog({ serviceId, tabKey, cursor, count });
  }, { name: 'catálogo' }));

  ipcMain.handle('nz:search', wrapIpc(async (payload) => {
    const serviceId = requireServiceId(payload.serviceId);
    const keyword = sanitizeKeyword(payload.keyword);
    const cursor = sanitizeCursor(payload.cursor);
    const count = sanitizeInteger(payload.count, 20, 1, 50);
    return serviceManager.search({ serviceId, keyword, cursor, count });
  }, { name: 'busca' }));

  ipcMain.handle('nz:collection', wrapIpc(async (payload) => {
    const serviceId = requireServiceId(payload.serviceId);
    const collectionId = sanitizeIdentifier(payload.collectionId);
    return serviceManager.collectionFeed({ serviceId, collectionId, force: Boolean(payload.force) });
  }, { name: 'episódios' }));

  ipcMain.handle('nz:progress-list', wrapIpc(async () => progressStore.load(), { name: 'progresso-listar' }));
  ipcMain.handle('nz:progress-save', wrapIpc(async (payload) => progressStore.save(payload), { name: 'progresso-salvar' }));

  ipcMain.handle('nz:cache-status', wrapIpc(async (payload) => {
    const serviceId = requireServiceId(payload.serviceId);
    const episodeId = sanitizeIdentifier(payload.episodeId);
    return serviceManager.cacheStatus({ serviceId, episodeId });
  }, { name: 'cache-consultar' }));

  ipcMain.handle('nz:cache-prefetch', wrapIpc(async (payload) => {
    const serviceId = requireServiceId(payload.serviceId);
    const episodeId = sanitizeIdentifier(payload.episodeId);
    return serviceManager.cachePrefetch({ serviceId, episodeId });
  }, { name: 'cache-preparar' }));

  ipcMain.handle('nz:cache-invalidate', wrapIpc(async (payload) => {
    const serviceId = requireServiceId(payload.serviceId);
    const episodeId = sanitizeIdentifier(payload.episodeId);
    return serviceManager.cacheInvalidate({ serviceId, episodeId });
  }, { name: 'cache-invalidar' }));

  ipcMain.handle('nz:cache-stats', wrapIpc(async () => serviceManager.cacheStats(), { name: 'cache-estatísticas' }));
}

function configurePermissions() {
  const session = electronSession.defaultSession;
  session.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'fullscreen');
  });
  session.setPermissionCheckHandler((_webContents, permission) => permission === 'fullscreen');
}

function toggleCompactWindow(window) {
  if (!window || window.isFullScreen()) return;
  const previous = expandedWindows.get(window);
  if (previous) {
    expandedWindows.delete(window);
    window.setBounds(previous.bounds);
    if (previous.maximized) window.maximize();
    return;
  }

  const maximized = window.isMaximized();
  expandedWindows.set(window, { bounds: window.getNormalBounds(), maximized });
  const area = screen.getDisplayMatching(window.getBounds()).workArea;
  const width = Math.min(400, area.width);
  const height = Math.min(650, area.height);
  const resize = () => window.setBounds({
    x: area.x + Math.max(0, area.width - width - 16),
    y: area.y + Math.min(16, area.height - height),
    width,
    height,
  });
  if (maximized) {
    window.once('unmaximize', resize);
    window.unmaximize();
  } else {
    resize();
  }
}

function createApplicationMenu() {
  const template = [
    {
      label: 'Arquivo',
      submenu: [
        {
          label: 'Sobre o NZ Reels',
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'Sobre o NZ Reels',
              message: 'NZ Reels',
              detail: `Versão ${APP_VERSION}\nPlayer desktop de novelas do PineDrama.`,
              buttons: ['OK'],
            });
          },
        },
        { type: 'separator' },
        { label: 'Sair', role: 'quit' },
      ],
    },
    {
      label: 'Editar',
      submenu: [
        { label: 'Desfazer', role: 'undo' },
        { label: 'Refazer', role: 'redo' },
        { type: 'separator' },
        { label: 'Recortar', role: 'cut' },
        { label: 'Copiar', role: 'copy' },
        { label: 'Colar', role: 'paste' },
        { label: 'Selecionar tudo', role: 'selectAll' },
      ],
    },
    {
      label: 'Visualizar',
      submenu: [
        { label: 'Recarregar', role: 'reload' },
        { label: 'Tela cheia', role: 'togglefullscreen' },
        {
          label: 'Alternar janela compacta',
          accelerator: 'Ctrl+Shift+M',
          click: (_item, window) => toggleCompactWindow(window),
        },
        {
          label: 'Sempre visível',
          type: 'checkbox',
          accelerator: 'Ctrl+Shift+T',
          click: (item, window) => {
            if (window) window.setAlwaysOnTop(item.checked);
          },
        },
        { type: 'separator' },
        { label: 'Aumentar zoom', role: 'zoomIn' },
        { label: 'Diminuir zoom', role: 'zoomOut' },
        { label: 'Tamanho padrão', role: 'resetZoom' },
        ...(app.isPackaged
          ? []
          : [
            { type: 'separator' },
            { label: 'Ferramentas de desenvolvedor', role: 'toggleDevTools' },
          ]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 360,
    minHeight: 350,
    title: APP_NAME,
    backgroundColor: '#060a09',
    show: false,
    autoHideMenuBar: true,
    icon: fs.existsSync(APP_ICON) ? APP_ICON : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  mainWindow = window;

  if (SMOKE_TEST) {
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) window.showInactive();
    });
  } else {
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) window.show();
    });
  }

  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.webContents.on('will-navigate', (event) => event.preventDefault());

  const indexPath = path.join(__dirname, 'renderer', 'index.html');
  if (SMOKE_TEST) {
    window.loadFile(indexPath, { query: { smoke: '1' } });
    runSmokeTest(window);
  } else {
    window.loadFile(indexPath);
  }
  return window;
}

async function startApplication() {
  const userData = app.getPath('userData');
  mediaCache = new MediaCache({
    directory: path.join(userData, 'media-cache'),
    logger: (...args) => console.warn('[NZ Reels cache]', ...args),
  });
  try {
    await mediaCache.start();
  } catch (error) {
    console.error('[NZ Reels] cache local indisponível:', error && error.stack ? error.stack : error);
  }
  serviceManager = new ServiceManager({
    mediaCache,
    storageDirectory: path.join(userData, 'service-data'),
    logger: (message, detail) => console.warn('[NZ Reels service]', message, detail || ''),
  });
  progressStore = new ProgressStore(path.join(app.getPath('userData'), 'progress.json'));
  await progressStore.load().catch(() => {});
  if (!SMOKE_TEST) await importLegacyPineDramaProgress();
  registerIpcHandlers();
  configurePermissions();
  createApplicationMenu();
  createWindow();
}

async function importLegacyPineDramaProgress() {
  try {
    if (progressStore.list().length > 0) return;
    const legacyPath = path.join(app.getPath('appData'), 'PineDrama', 'progress.json');
    const raw = await fs.promises.readFile(legacyPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.collections || typeof parsed.collections !== 'object') return;
    const records = [];
    for (const [id, value] of Object.entries(parsed.collections)) {
      if (!value || typeof value !== 'object') continue;
      records.push({ ...value, id: value.id || id, serviceId: 'pinedrama' });
      if (records.length >= 200) break;
    }
    if (records.length > 0) await progressStore.importRecords(records);
  } catch (_) {
    // A importação é opcional e não deve atrapalhar a abertura do app.
  }
}

async function runSmokeTest(window) {
  const smokeOutput = process.env.NZREELS_SMOKE_DIR || path.join(app.getPath('temp'), 'NZ Reels Smoke Output');
  fs.mkdirSync(smokeOutput, { recursive: true });
  const logFile = path.join(smokeOutput, 'smoke.log');
  try {
    fs.writeFileSync(logFile, '');
  } catch (_) {
    // ignore
  }

  const log = (...parts) => {
    const line = parts.map((part) => {
      if (typeof part === 'string') return part;
      try {
        return JSON.stringify(part);
      } catch (_) {
        return String(part);
      }
    }).join(' ');
    try {
      fs.appendFileSync(logFile, `${line}\n`);
    } catch (_) {
      // ignore
    }
    try {
      console.log(`[smoke] ${line}`);
    } catch (_) {
      // O log em arquivo continua sendo a fonte de verdade do smoke test.
    }
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const execute = (source, userGesture = false) => window.webContents.executeJavaScript(source, userGesture);
  const snapshot = () => execute('window.__nzreelsSmoke ? window.__nzreelsSmoke.getSnapshot() : null');
  const isDestroyed = () => window.isDestroyed() || window.webContents.isDestroyed();

  async function waitFor(source, timeoutMs = 30000, label = 'condição') {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (isDestroyed()) return false;
      try {
        const result = await execute(`Boolean(${source})`);
        if (result) return true;
      } catch (_) {
        // A página pode estar recarregando ou ainda carregando.
      }
      await sleep(250);
    }
    log('TIMEOUT', label);
    return false;
  }

  async function screenshot(name) {
    if (isDestroyed()) return;
    try {
      // Em uma janela sem foco o compositor pode entregar o último quadro
      // pintado. Espera dois frames e força um repaint antes de capturar.
      try {
        await execute('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
      } catch (_) {
        // ignore
      }
      try {
        window.webContents.invalidate();
      } catch (_) {
        // ignore
      }
      await sleep(180);
      const image = await window.webContents.capturePage();
      fs.writeFileSync(path.join(smokeOutput, name), image.toPNG());
      log('screenshot', name, image.getSize());
    } catch (error) {
      log('screenshot-erro', name, error && error.message ? error.message : String(error));
    }
  }

  const finish = (code, reason) => {
    try {
      if (code !== 0) {
        log('SMOKE_FAIL', reason || 'falha');
        fs.writeFileSync(path.join(smokeOutput, 'failure.txt'), String(reason || 'falha'));
      } else {
        log('SMOKE_OK');
      }
    } catch (_) {
      // ignore
    }
    setTimeout(() => app.exit(code), 250);
  };

  const fail = async (reason, data) => {
    if (data !== undefined) log('dados-falha', data);
    await screenshot('falha.png');
    finish(1, reason);
  };

  window.webContents.on('console-message', (...args) => {
    const first = args[0];
    if (first && typeof first === 'object' && 'message' in first) {
      log('console', first.level, first.message, first.sourceId, first.lineNumber);
    } else {
      log('console', args[1], args[2], args[3], args[4]);
    }
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    log('render-process-gone', details);
    finish(1, 'processo de renderização encerrado');
  });
  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    log('did-fail-load', errorCode, errorDescription, validatedURL);
    finish(1, 'falha ao carregar a interface');
  });

  log('início', { output: smokeOutput, version: APP_VERSION });

  try {
    const homeReady = await waitFor(
      'window.__nzreelsSmoke && window.__nzreelsSmoke.getSnapshot && window.__nzreelsSmoke.getSnapshot().homeLoadingHidden && !window.__nzreelsSmoke.getSnapshot().homeContentHidden && window.__nzreelsSmoke.getSnapshot().catalogCards > 0',
      60000,
      'catálogo inicial',
    );
    if (!homeReady) {
      return fail('catálogo inicial não carregou', await snapshot());
    }

    const home = await snapshot();
    log('catálogo', home);
    const expectedServices = ['PineDrama'];
    if (
      home.activeServiceId !== 'pinedrama'
      || home.serviceMenuButtons !== expectedServices.length
      || !home.services
      || home.services.length !== expectedServices.length
      || JSON.stringify(home.services.map((service) => service.name)) !== JSON.stringify(expectedServices)
    ) {
      return fail('menu de canais inesperado', home);
    }
    const coversReady = await waitFor(
      "window.__nzreelsSmoke.getSnapshot().images.heroLoaded || window.__nzreelsSmoke.getSnapshot().images.catalogLoaded >= 2",
      20000,
      'capas do catálogo',
    );
    log('capas', { ready: coversReady, ...(await snapshot()).images });
    await sleep(300);
    await screenshot('01-home.png');

    if (!home.tabs || home.tabs.length === 0) return fail('nenhuma categoria no catálogo', home);
    if (home.catalogCards <= 0) return fail('nenhuma novela no catálogo', home);

    const clicked = await execute('window.__nzreelsSmoke.clickFirstCard()', true);
    if (!clicked) return fail('não foi possível abrir a primeira novela', await snapshot());

    const watchReady = await waitFor(
      "window.__nzreelsSmoke.getSnapshot().view === 'watch' && window.__nzreelsSmoke.getSnapshot().watch && window.__nzreelsSmoke.getSnapshot().watch.episodes > 0 && window.__nzreelsSmoke.getSnapshot().video.readyState >= 2 && window.__nzreelsSmoke.getSnapshot().video.width > 0",
      45000,
      'player carregado',
    );
    if (!watchReady) return fail('player não carregou', await snapshot());

    await waitFor(
      "window.__nzreelsSmoke.getSnapshot().video.paused === false || window.__nzreelsSmoke.getSnapshot().video.ended",
      15000,
      'reprodução iniciada',
    );
    await sleep(1200);
    const watch = await snapshot();
    log('player', watch);
    await screenshot('02-assistir-vertical.png');

    if (!watch.video || watch.video.width <= 0 || watch.video.height <= 0) {
      return fail('vídeo sem dimensões', watch);
    }
    if (!watch.watch || watch.watch.episodes <= 1) {
      return fail('poucos episódios para testar', watch);
    }
    if (watch.overlay && watch.overlay.hasError) {
      return fail('erro exibido no player', watch);
    }
    const actualRatio = watch.video.width / watch.video.height;
    if (!watch.stage || watch.stage.ratio <= 0 || Math.abs(watch.stage.ratio - actualRatio) > 0.06) {
      return fail('palco não acompanhou a proporção do vídeo', { watch, actualRatio });
    }
    if (watch.video.paused && !watch.video.ended) {
      return fail('vídeo não iniciou a reprodução', watch);
    }

    toggleCompactWindow(window);
    const compactReady = await waitFor(`(() => {
      const episodeButton = document.getElementById('compactEpisodesButton');
      return innerWidth <= 400 && episodeButton.offsetWidth > 0 &&
        window.__nzreelsSmoke.getSnapshot().stage.height > 300 &&
        getComputedStyle(document.getElementById('episodesPanel')).display === 'none';
    })()`, 5000, 'janela compacta');
    if (!compactReady) return fail('player não se adaptou à janela compacta', await snapshot());
    await screenshot('02a-janela-compacta.png');

    window.setSize(360, 350);
    const minimumReady = await waitFor(`(() => {
      const controls = document.querySelector('.player-controls').getBoundingClientRect();
      return innerWidth <= 360 && controls.bottom <= innerHeight &&
        window.__nzreelsSmoke.getSnapshot().stage.height > 120;
    })()`, 5000, 'janela no tamanho mínimo');
    if (!minimumReady) return fail('player não coube no tamanho mínimo', await snapshot());
    const minimumWindow = (await snapshot()).window;
    const drawerReady = await execute(`(() => {
      const button = document.getElementById('compactEpisodesButton');
      const panel = document.getElementById('episodesPanel');
      button.click();
      const opened = button.getAttribute('aria-expanded') === 'true' && getComputedStyle(panel).display === 'flex';
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
      return opened && getComputedStyle(panel).display === 'none';
    })()`, true);
    if (!drawerReady) return fail('lista de episódios não abriu e fechou na janela compacta', await snapshot());
    toggleCompactWindow(window);
    const desktopRestored = await waitFor(`innerWidth === ${watch.window.width} && innerHeight === ${watch.window.height}`,
      5000, 'tamanho original da janela');
    if (!desktopRestored) return fail('tamanho original da janela não foi restaurado', await snapshot());
    log('janela-compacta', { tamanhoMinimo: minimumWindow, restaurada: (await snapshot()).window });

    const prefetchReady = await waitFor(
      "window.__nzreelsSmoke.getSnapshot().watch && window.__nzreelsSmoke.getSnapshot().watch.prefetchStatus === 'ready' && window.__nzreelsSmoke.getSnapshot().prefetchLabelVisible",
      90000,
      'próximo episódio em cache',
    );
    if (!prefetchReady) return fail('próximo episódio não foi pré-carregado', await snapshot());
    await screenshot('02b-proximo-em-cache.png');
    log('prefetch', {
      cache: mediaCache ? mediaCache.getStats() : null,
      watch: (await snapshot()).watch,
    });

    const firstSeq = watch.watch.seq;
    const autoNextStarted = await execute(`(() => {
      const video = document.getElementById('videoPlayer');
      const autoNext = document.getElementById('autoNextToggle');
      if (!Number.isFinite(video.duration) || video.duration <= 0 || !autoNext.checked) return false;
      video.addEventListener('ended', () => {
        const endedAt = performance.now();
        video.addEventListener('playing', () => {
          window.smokeEpisodeTransitionMs = Math.round(performance.now() - endedAt);
        }, { once: true });
      }, { once: true });
      video.currentTime = Math.max(0, video.duration - 0.25);
      return true;
    })()`, true);
    if (!autoNextStarted) return fail('não foi possível testar o avanço automático', watch);
    const nextReady = await waitFor(
      `window.__nzreelsSmoke.getSnapshot().watch.seq !== ${JSON.stringify(firstSeq)} && window.__nzreelsSmoke.getSnapshot().watch.usingCache === true && window.__nzreelsSmoke.getSnapshot().video.srcIsLocal === true && window.__nzreelsSmoke.getSnapshot().video.readyState >= 2 && window.__nzreelsSmoke.getSnapshot().video.width > 0`,
      30000,
      'próximo episódio em cache',
    );
    if (!nextReady) return fail('próximo episódio não carregou pelo cache local', await snapshot());
    await sleep(600);
    const second = await snapshot();
    log('próximo-episódio', second);
    log('avanço-automático', { ms: await execute('window.smokeEpisodeTransitionMs ?? null') });
    if (!second.watch || second.watch.seq === firstSeq) return fail('sequência de episódio não mudou', second);
    if (!second.watch.usingCache || !second.video.srcIsLocal) {
      return fail('o próximo episódio não foi servido pelo cache local', second);
    }

    await execute('window.__nzreelsSmoke.setAspectOverride(1920, 1080)', true);
    const landscapeReady = await waitFor(
      "window.__nzreelsSmoke.getSnapshot().aspectBadge === '16:9' && window.__nzreelsSmoke.getSnapshot().stage.ratio > 1.7 && window.__nzreelsSmoke.getSnapshot().stage.ratio < 1.85",
      10000,
      'layout 16:9',
    );
    if (!landscapeReady) return fail('layout 16:9 não se adaptou', await snapshot());
    await screenshot('03-assistir-16x9.png');
    const landscape = await snapshot();
    log('layout-16x9', { stage: landscape.stage, badge: landscape.aspectBadge });
    await execute('window.__nzreelsSmoke.clearAspectOverride()', true);

    const restoredReady = await waitFor(
      "window.__nzreelsSmoke.getSnapshot().aspectBadge !== '16:9' && Math.abs(window.__nzreelsSmoke.getSnapshot().stage.ratio - (window.__nzreelsSmoke.getSnapshot().video.width / window.__nzreelsSmoke.getSnapshot().video.height)) < 0.06",
      10000,
      'layout original restaurado',
    );
    if (!restoredReady) return fail('layout original não foi restaurado', await snapshot());

    await execute('window.__nzreelsSmoke.goHome()', true);
    const homeAgain = await waitFor(
      "window.__nzreelsSmoke.getSnapshot().view === 'home' && window.__nzreelsSmoke.getSnapshot().continueCards > 0",
      15000,
      'continuar assistindo',
    );
    if (!homeAgain) return fail('seção "Continuar assistindo" não apareceu', await snapshot());
    await screenshot('04-inicio-continuar.png');
    log('inicio-com-progresso', await snapshot());

    const expectedContinueSeq = second.watch.seq;
    const continueClicked = await execute('window.__nzreelsSmoke.clickContinueCard()', true);
    if (!continueClicked) return fail('não foi possível abrir "Continuar assistindo"', await snapshot());
    const continueReady = await waitFor(
      `window.__nzreelsSmoke.getSnapshot().view === 'watch' && window.__nzreelsSmoke.getSnapshot().watch && window.__nzreelsSmoke.getSnapshot().watch.seq === ${JSON.stringify(expectedContinueSeq)} && window.__nzreelsSmoke.getSnapshot().video.readyState >= 2 && window.__nzreelsSmoke.getSnapshot().video.width > 0`,
      30000,
      'retomada do episódio',
    );
    if (!continueReady) return fail('"Continuar assistindo" não abriu o episódio salvo', await snapshot());
    await sleep(500);
    log('retomada', await snapshot());

    const pressKey = (keyCode) => {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      window.webContents.sendInputEvent({ type: 'char', keyCode });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    };
    const resumedIndex = (await snapshot()).watch.index;
    const indexIs = (index) => `window.__nzreelsSmoke.getSnapshot().watch.index === ${index}`;
    pressKey('p');
    if (!await waitFor(indexIs(resumedIndex - 1), 5000, 'atalho P')) {
      return fail('o atalho P não voltou um episódio', await snapshot());
    }
    pressKey('f');
    if (!await waitFor('document.fullscreenElement !== null', 5000, 'atalho F')) {
      return fail('o atalho F não abriu a tela cheia', await snapshot());
    }
    pressKey('n');
    if (!await waitFor(indexIs(resumedIndex), 5000, 'atalho N em tela cheia')) {
      return fail('o atalho N não avançou em tela cheia', await snapshot());
    }
    pressKey('f');
    if (!await waitFor('document.fullscreenElement === null', 5000, 'sair da tela cheia')) {
      return fail('o atalho F não fechou a tela cheia', await snapshot());
    }
    log('atalhos-ok');
    await execute('window.__nzreelsSmoke.goHome()', true);
    const homeAfterResume = await waitFor(
      "window.__nzreelsSmoke.getSnapshot().view === 'home' && window.__nzreelsSmoke.getSnapshot().continueCards > 0",
      12000,
      'voltar após retomada',
    );
    if (!homeAfterResume) return fail('não voltou ao início depois da retomada', await snapshot());

    const tabClicked = await execute(
      "(() => { const button = document.querySelector('.tab-chip[data-tab-key=\"s2-c101\"]'); if (!button) return false; button.click(); return true; })()",
      true,
    );
    if (!tabClicked) {
      log('aba-populares', 'aba não encontrada');
    } else {
      const tabReady = await waitFor(
        "window.__nzreelsSmoke.getSnapshot().activeTabKey === 's2-c101' && window.__nzreelsSmoke.getSnapshot().tabInfo && window.__nzreelsSmoke.getSnapshot().tabInfo.loaded && !window.__nzreelsSmoke.getSnapshot().tabInfo.loading && window.__nzreelsSmoke.getSnapshot().tabInfo.collections > 0",
        30000,
        'aba Populares',
      );
      if (!tabReady) return fail('aba Populares não carregou', await snapshot());
      log('aba-populares', await snapshot());
      const beforeMore = (await snapshot()).tabInfo.collections;
      const moreClicked = await execute(
        "(() => { const button = document.querySelector('#catalogFooter .load-more-button'); if (!button) return false; button.click(); return true; })()",
        true,
      );
      if (moreClicked) {
        const moreReady = await waitFor(
          `window.__nzreelsSmoke.getSnapshot().activeTabKey === 's2-c101' && window.__nzreelsSmoke.getSnapshot().tabInfo && window.__nzreelsSmoke.getSnapshot().tabInfo.loadingMore === false && window.__nzreelsSmoke.getSnapshot().tabInfo.collections > ${beforeMore}`,
          30000,
          'mais novelas em Populares',
        );
        if (!moreReady) return fail('"Carregar mais" não adicionou novelas', await snapshot());
        log('mais-novelas', await snapshot());
      } else {
        log('mais-novelas', 'sem botão de carregar mais');
      }
    }

    await execute("window.__nzreelsSmoke.runSearch('amor')", true);
    const searchReady = await waitFor(
      "window.__nzreelsSmoke.getSnapshot().view === 'search' && window.__nzreelsSmoke.getSnapshot().search.loading === false && window.__nzreelsSmoke.getSnapshot().search.results > 0",
      30000,
      'busca',
    );
    if (!searchReady) return fail('busca não retornou resultados', await snapshot());
    const searchCoversReady = await waitFor(
      "window.__nzreelsSmoke.getSnapshot().images.searchLoaded >= Math.min(4, window.__nzreelsSmoke.getSnapshot().images.searchTotal)",
      12000,
      'capas da busca',
    );
    log('capas-busca', { ready: searchCoversReady, ...(await snapshot()).images });
    await screenshot('05-busca.png');
    const search = await snapshot();
    log('busca', search);
    if (!search.search || search.search.results <= 0) return fail('busca vazia', search);

    const backToPinedrama = await execute('window.__nzreelsSmoke.selectService("pinedrama")', true);
    if (!backToPinedrama) return fail('não foi possível voltar ao canal PineDrama', await snapshot());
    const pinedramaRestored = await waitFor(
      "window.__nzreelsSmoke.getSnapshot().activeServiceId === 'pinedrama' && window.__nzreelsSmoke.getSnapshot().view === 'home' && window.__nzreelsSmoke.getSnapshot().homeContentHidden === false && window.__nzreelsSmoke.getSnapshot().homeErrorHidden === true && window.__nzreelsSmoke.getSnapshot().catalogCards > 0 && window.__nzreelsSmoke.getSnapshot().activeTabKey === 's2-c101'",
      20000,
      'restaurar canal PineDrama',
    );
    if (!pinedramaRestored) return fail('estado do PineDrama não foi restaurado', await snapshot());
    log('troca-canal-restaurado', await snapshot());
    await screenshot('07-canal-restaurado.png');
    const cacheStats = mediaCache ? mediaCache.getStats() : null;
    log('cache-final', cacheStats);
    if (!cacheStats || cacheStats.entries < 1) {
      return fail('o cache local não guardou o próximo episódio do PineDrama', cacheStats);
    }

    fs.writeFileSync(path.join(smokeOutput, 'snapshot-final.json'), JSON.stringify(await snapshot(), null, 2));
    finish(0);
  } catch (error) {
    log('erro-smoke', error && error.stack ? error.stack : String(error));
    await fail(error && error.message ? error.message : 'erro inesperado no smoke test', await snapshot().catch(() => null));
  }
}

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(startApplication).catch((error) => {
    console.error('[NZ Reels] falha ao iniciar:', error);
    dialog.showErrorBox('NZ Reels', 'Não foi possível iniciar o aplicativo.');
    app.exit(1);
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
