'use strict';

(() => {
  const IS_SMOKE = new URLSearchParams(window.location.search).has('smoke');
  const AUTO_NEXT_KEY = 'nzreels:auto-next';
  const DEFAULT_ASPECT = 9 / 16;

  const dom = {
    main: document.querySelector('.main'),
    brandButton: document.getElementById('brandButton'),
    topbar: document.getElementById('topbar'),
    topbarCenter: document.getElementById('topbarCenter'),
    serviceMenu: document.getElementById('serviceMenu'),
    topbarServiceIcon: document.getElementById('topbarServiceIcon'),
    topbarServiceName: document.getElementById('topbarServiceName'),
    topbarServiceTagline: document.getElementById('topbarServiceTagline'),
    searchForm: document.getElementById('searchForm'),
    searchInput: document.getElementById('searchInput'),

    homeView: document.getElementById('homeView'),
    homeLoading: document.getElementById('homeLoading'),
    homeLoadingText: document.getElementById('homeLoadingText'),
    homeError: document.getElementById('homeError'),
    homeErrorText: document.getElementById('homeErrorText'),
    homeRetryButton: document.getElementById('homeRetryButton'),
    homeContent: document.getElementById('homeContent'),
    heroSection: document.getElementById('heroSection'),
    continueSection: document.getElementById('continueSection'),
    continueCount: document.getElementById('continueCount'),
    continueRow: document.getElementById('continueRow'),
    categoryTabs: document.getElementById('categoryTabs'),
    catalogGrid: document.getElementById('catalogGrid'),
    catalogFooter: document.getElementById('catalogFooter'),

    searchView: document.getElementById('searchView'),
    searchBackButton: document.getElementById('searchBackButton'),
    searchTitle: document.getElementById('searchTitle'),
    searchMeta: document.getElementById('searchMeta'),
    searchState: document.getElementById('searchState'),
    searchGrid: document.getElementById('searchGrid'),
    searchFooter: document.getElementById('searchFooter'),

    watchView: document.getElementById('watchView'),
    watchBackButton: document.getElementById('watchBackButton'),
    watchBackLabel: document.getElementById('watchBackLabel'),
    watchTitle: document.getElementById('watchTitle'),
    watchCategories: document.getElementById('watchCategories'),
    watchEpisodeCount: document.getElementById('watchEpisodeCount'),
    watchLoading: document.getElementById('watchLoading'),
    watchError: document.getElementById('watchError'),
    watchErrorText: document.getElementById('watchErrorText'),
    watchRetryButton: document.getElementById('watchRetryButton'),
    watchLayout: document.getElementById('watchLayout'),
    stageShell: document.getElementById('stageShell'),
    stage: document.getElementById('stage'),
    video: document.getElementById('videoPlayer'),
    videoOverlay: document.getElementById('videoOverlay'),
    videoSpinner: document.getElementById('videoSpinner'),
    videoOverlayText: document.getElementById('videoOverlayText'),
    videoRetryButton: document.getElementById('videoRetryButton'),
    prevEpisodeButton: document.getElementById('prevEpisodeButton'),
    nextEpisodeButton: document.getElementById('nextEpisodeButton'),
    nowPlayingLabel: document.getElementById('nowPlayingLabel'),
    prefetchLabel: document.getElementById('prefetchLabel'),
    aspectBadge: document.getElementById('aspectBadge'),
    autoNextToggle: document.getElementById('autoNextToggle'),
    fullscreenButton: document.getElementById('fullscreenButton'),
    episodePanelCount: document.getElementById('episodePanelCount'),
    episodesList: document.getElementById('episodesList'),
    compactEpisodesButton: document.getElementById('compactEpisodesButton'),

    toast: document.getElementById('toast'),
  };

  const video = dom.video;

  const state = {
    view: 'home',
    activeServiceId: null,
    services: [],
    serviceStates: Object.create(null),
    serviceSwitchSeq: 0,
    tabs: [],
    tabsLoaded: false,
    activeTabKey: null,
    allTabKey: null,
    tabData: Object.create(null),
    initialLoaded: false,
    initialLoading: false,
    initialError: null,
    progress: [],
    progressById: new Map(),
    search: emptySearchState(),
    watch: null,
    homeScroll: 0,
    searchScroll: 0,
    autoNext: true,
    searchRequestSeq: 0,
    watchLoadSeq: 0,
    lastProgressSaveAt: 0,
    toastTimer: null,
  };

  let autoNextTimer = null;
  let videoErrorBusy = false;
  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function emptySearchState() {
    return {
      query: '',
      results: [],
      cursor: null,
      hasMore: false,
      loaded: false,
      loading: false,
      loadingMore: false,
      error: null,
    };
  }

  function emptyTabData() {
    return {
      collections: [],
      cursor: '0',
      hasMore: false,
      loaded: false,
      loading: false,
      loadingMore: false,
      error: null,
    };
  }

  function safeArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function normalizeProgress(list) {
    if (!Array.isArray(list)) return [];
    const result = [];
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const serviceId = String(raw.serviceId || 'pinedrama');
      if (!/^[a-z0-9_-]{1,30}$/.test(serviceId)) continue;
      const id = String(raw.id || '');
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) continue;
      const title = typeof raw.title === 'string' ? raw.title : '';
      const categories = Array.isArray(raw.categories) ? raw.categories.filter((x) => typeof x === 'string').slice(0, 5) : [];
      result.push({
        serviceId,
        id,
        title,
        categories,
        coverUrl: typeof raw.coverUrl === 'string' ? raw.coverUrl : null,
        numVideos: Number.isFinite(Number(raw.numVideos)) ? Math.max(0, Number(raw.numVideos)) : 0,
        lastEpisodeSeq: Number.isFinite(Number(raw.lastEpisodeSeq)) ? Math.max(0, Number(raw.lastEpisodeSeq)) : 0,
        lastTime: Number.isFinite(Number(raw.lastTime)) ? Math.max(0, Number(raw.lastTime)) : 0,
        lastDuration: Number.isFinite(Number(raw.lastDuration)) ? Math.max(0, Number(raw.lastDuration)) : 0,
        updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0,
      });
    }
    result.sort((a, b) => b.updatedAt - a.updatedAt);
    return result;
  }

  function progressKey(serviceId, id) {
    return `${serviceId}\u0000${id}`;
  }

  function progressFor(serviceId, id) {
    return state.progressById.get(progressKey(serviceId, String(id))) || null;
  }

  function progressToCollection(record) {
    return {
      serviceId: record.serviceId,
      id: record.id,
      title: record.title || 'Novela',
      categories: record.categories || [],
      coverUrl: record.coverUrl || null,
      numVideos: record.numVideos || 0,
      isLimitedFree: true,
      labelNew: false,
      labelHot: false,
    };
  }

  function formatDurationMs(ms) {
    const totalSeconds = Math.max(0, Math.round(Number(ms || 0) / 1000));
    if (!totalSeconds) return '';
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const two = (value) => String(value).padStart(2, '0');
    if (hours > 0) return `${hours}:${two(minutes)}:${two(seconds)}`;
    return `${two(minutes)}:${two(seconds)}`;
  }

  function formatEpisodeCount(count) {
    const number = Math.max(0, Number(count) || 0);
    return `${number} ${number === 1 ? 'episódio' : 'episódios'}`;
  }

  function gcd(a, b) {
    let x = Math.abs(Math.round(a));
    let y = Math.abs(Math.round(b));
    while (y) {
      const temp = y;
      y = x % y;
      x = temp;
    }
    return x || 1;
  }

  function aspectInfo(width, height) {
    const valid = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
    if (!valid) {
      return {
        ratio: DEFAULT_ASPECT,
        label: '9:16',
        title: 'Proporção 9:16',
        orientation: 'portrait',
      };
    }
    const ratio = width / height;
    let label = '';
    if (Math.abs(ratio - 9 / 16) < 0.02) label = '9:16';
    else if (Math.abs(ratio - 16 / 9) < 0.02) label = '16:9';
    else if (Math.abs(ratio - 1) < 0.018) label = '1:1';
    else if (Math.abs(ratio - 4 / 3) < 0.025) label = '4:3';
    else if (Math.abs(ratio - 3 / 4) < 0.025) label = '3:4';
    else {
      const divisor = gcd(width, height);
      const a = Math.round(width / divisor);
      const b = Math.round(height / divisor);
      label = a <= 40 && b <= 40 ? `${a}:${b}` : `${ratio.toFixed(2).replace(/\.?0+$/, '')}:1`;
    }
    const orientation = ratio >= 1 ? 'landscape' : 'portrait';
    return {
      ratio,
      label,
      title: `Proporção ${label}`,
      orientation,
    };
  }

  function showToast(message, options = {}) {
    if (!dom.toast) return;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    dom.toast.textContent = String(message || '');
    dom.toast.classList.toggle('error', options.type === 'error');
    dom.toast.hidden = false;
    // Força o navegador a aplicar o estado inicial antes da transição.
    requestAnimationFrame(() => dom.toast.classList.add('show'));
    state.toastTimer = setTimeout(() => {
      dom.toast.classList.remove('show');
      state.toastTimer = setTimeout(() => {
        dom.toast.hidden = true;
        state.toastTimer = null;
      }, 220);
    }, options.duration || 3400);
  }

  function readAutoNextPreference() {
    try {
      const stored = window.localStorage.getItem(AUTO_NEXT_KEY) ?? window.localStorage.getItem('pinedrama:auto-next');
      return stored === null ? true : stored === '1';
    } catch (_) {
      return true;
    }
  }

  function writeAutoNextPreference(value) {
    try {
      window.localStorage.setItem(AUTO_NEXT_KEY, value ? '1' : '0');
    } catch (_) {
      // Sem persistência local disponível.
    }
  }

  async function apiCall(method, payload) {
    const bridge = window.nzreels;
    if (!bridge || typeof bridge[method] !== 'function') {
      throw new Error('A ponte do aplicativo não está disponível. Recarregue a janela.');
    }
    let result;
    try {
      result = await bridge[method](payload);
    } catch (_) {
      throw new Error('Não foi possível falar com o aplicativo. Recarregue a janela e tente novamente.');
    }
    if (!result || result.ok !== true) {
      const detail = result && result.error && result.error.message;
      const error = new Error(detail || 'Ocorreu um erro inesperado ao falar com o NZ Reels.');
      if (result && result.error && result.error.code) error.code = result.error.code;
      throw error;
    }
    return result.data;
  }

  // ---------------------------------------------------------------------------
  // API-backed views
  // ---------------------------------------------------------------------------

  function ensureTabData(key) {
    if (!state.tabData[key]) state.tabData[key] = emptyTabData();
    return state.tabData[key];
  }

  function mergeCollections(existing, incoming) {
    const merged = [];
    const seen = new Set();
    for (const item of [...safeArray(existing), ...safeArray(incoming)]) {
      if (!item || !item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
    return merged;
  }

  function currentService() {
    return state.services.find((service) => service.id === state.activeServiceId) || null;
  }

  function getServiceById(serviceId) {
    return state.services.find((service) => service.id === serviceId) || null;
  }

  function emptyServiceState() {
    return {
      tabs: [],
      tabsLoaded: false,
      activeTabKey: null,
      allTabKey: null,
      tabData: Object.create(null),
      initialLoaded: false,
      initialError: null,
      scrollTop: 0,
    };
  }

  function serviceIconSrc(service) {
    const icon = service && typeof service.icon === 'string' && /^[A-Za-z0-9_.-]+\.(png|jpg|jpeg|webp)$/i.test(service.icon)
      ? service.icon
      : 'pinedrama.png';
    return `../assets/services/${icon}`;
  }

  function serviceAccentColor(service) {
    return service && typeof service.accent === 'string' && /^#[0-9a-f]{6}$/i.test(service.accent)
      ? service.accent
      : '#5ee7b9';
  }

  function updateServiceMenuActive() {
    for (const button of dom.serviceMenu.querySelectorAll('.service-button')) {
      const active = button.dataset.serviceId === state.activeServiceId;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
  }

  function renderServiceMenu() {
    dom.serviceMenu.replaceChildren();
    if (state.services.length === 0) {
      dom.serviceMenu.appendChild(el('span', 'service-menu-loading', 'Nenhum canal disponível.'));
      return;
    }
    for (const service of state.services) {
      const button = el('button', 'service-button');
      button.type = 'button';
      button.dataset.serviceId = service.id;
      button.style.setProperty('--service-accent', serviceAccentColor(service));

      const icon = document.createElement('img');
      icon.className = 'service-icon';
      icon.src = serviceIconSrc(service);
      icon.alt = '';
      icon.draggable = false;
      icon.addEventListener('error', () => {
        const fallback = el('span', 'service-icon-fallback', String(service.name || 'NZ').slice(0, 2).toUpperCase());
        fallback.setAttribute('aria-hidden', 'true');
        icon.replaceWith(fallback);
      }, { once: true });

      const copy = el('span', 'service-copy');
      copy.appendChild(el('strong', 'service-name', service.name));
      if (service.tagline) copy.appendChild(el('span', 'service-tagline', service.tagline));

      const dot = el('span', 'service-active-dot');
      dot.setAttribute('aria-hidden', 'true');

      button.appendChild(icon);
      button.appendChild(copy);
      button.appendChild(dot);
      button.addEventListener('click', () => handleServiceSelect(service.id));
      dom.serviceMenu.appendChild(button);
    }
    updateServiceMenuActive();
  }

  function updateServiceIdentityUi() {
    const service = currentService();
    if (!service) return;
    dom.topbarServiceIcon.src = serviceIconSrc(service);
    dom.topbarServiceName.textContent = service.name;
    dom.topbarServiceTagline.textContent = service.tagline || '';
    dom.searchInput.placeholder = `Buscar em ${service.name}...`;
    dom.searchInput.setAttribute('aria-label', `Buscar novelas em ${service.name}`);
    if (dom.homeLoadingText) dom.homeLoadingText.textContent = `Carregando o catálogo do ${service.name}...`;
    updateServiceMenuActive();
  }

  function updateHomeVisibility() {
    const loaded = Boolean(state.initialLoaded);
    const error = state.initialError || '';
    dom.homeLoading.hidden = loaded || Boolean(error);
    dom.homeError.hidden = !error || loaded;
    dom.homeContent.hidden = !loaded;
    if (error && !loaded) dom.homeErrorText.textContent = error;
    if (dom.homeLoadingText) {
      const service = currentService();
      dom.homeLoadingText.textContent = service
        ? `Carregando o catálogo do ${service.name}...`
        : 'Carregando canais...';
    }
  }

  function saveActiveServiceState() {
    const serviceId = state.activeServiceId;
    if (!serviceId) return;
    if (state.view === 'home') state.homeScroll = dom.main.scrollTop;
    const serviceState = state.serviceStates[serviceId] || emptyServiceState();
    serviceState.tabs = state.tabs;
    serviceState.tabsLoaded = state.tabsLoaded;
    serviceState.activeTabKey = state.activeTabKey;
    serviceState.allTabKey = state.allTabKey;
    serviceState.tabData = state.tabData;
    serviceState.initialLoaded = state.initialLoaded;
    serviceState.initialError = state.initialError;
    serviceState.scrollTop = state.homeScroll;
    state.serviceStates[serviceId] = serviceState;
    state.initialLoading = false;
    for (const data of Object.values(state.tabData)) {
      data.loading = false;
      data.loadingMore = false;
    }
  }

  function restoreServiceState(serviceId) {
    const serviceState = state.serviceStates[serviceId] || emptyServiceState();
    state.tabs = serviceState.tabs || [];
    state.tabsLoaded = Boolean(serviceState.tabsLoaded);
    state.activeTabKey = serviceState.activeTabKey || null;
    state.allTabKey = serviceState.allTabKey || null;
    state.tabData = serviceState.tabData || Object.create(null);
    state.initialLoaded = Boolean(serviceState.initialLoaded);
    state.initialError = serviceState.initialError || null;
    state.initialLoading = false;
    state.homeScroll = Number(serviceState.scrollTop) || 0;
  }

  function isActiveServiceRequest(serviceId, generation) {
    return state.activeServiceId === serviceId && state.serviceSwitchSeq === generation;
  }

  function resumeActiveTabIfNeeded() {
    if (!state.tabsLoaded || !state.activeTabKey) return;
    const data = ensureTabData(state.activeTabKey);
    if (!data.loaded && !data.loading && !data.error) {
      loadTab(state.activeTabKey, { force: false });
    }
  }

  function renderLoadedHome() {
    renderTabs();
    renderHero();
    renderContinueSection();
    renderCatalogView();
    resumeActiveTabIfNeeded();
  }

  async function loadServices() {
    const list = await apiCall('services');
    if (!Array.isArray(list)) throw new Error('Não foi possível carregar os canais.');
    const services = [];
    const seen = new Set();
    for (const raw of list) {
      if (!raw || typeof raw.id !== 'string' || !/^[a-z0-9_-]{1,30}$/.test(raw.id)) continue;
      if (seen.has(raw.id)) continue;
      seen.add(raw.id);
      services.push({
        id: raw.id,
        name: String(raw.name || raw.id),
        icon: typeof raw.icon === 'string' ? raw.icon : '',
        accent: typeof raw.accent === 'string' ? raw.accent : '',
        tagline: typeof raw.tagline === 'string' ? raw.tagline : '',
        available: raw.available !== false,
      });
    }
    if (services.length === 0) throw new Error('Nenhum canal está disponível no momento.');
    state.services = services;
    state.serviceStates = Object.create(null);
    for (const service of services) state.serviceStates[service.id] = emptyServiceState();
    const preferred = services.find((service) => service.id === 'pinedrama') || services[0];
    state.activeServiceId = preferred.id;
    state.serviceSwitchSeq += 1;
    state.tabs = [];
    state.tabsLoaded = false;
    state.activeTabKey = null;
    state.allTabKey = null;
    state.tabData = Object.create(null);
    state.initialLoaded = false;
    state.initialError = null;
    state.initialLoading = false;
    state.homeScroll = 0;
    renderServiceMenu();
    setView('home');
    updateServiceIdentityUi();
    updateHomeVisibility();
  }

  function switchService(serviceId) {
    const target = getServiceById(serviceId);
    if (!target) return;
    if (state.view === 'watch') leaveWatch();
    if (state.view === 'home') state.homeScroll = dom.main.scrollTop;
    if (state.activeServiceId) saveActiveServiceState();

    state.searchRequestSeq += 1;
    state.search = emptySearchState();
    dom.searchInput.value = '';
    state.activeServiceId = serviceId;
    state.serviceSwitchSeq += 1;
    restoreServiceState(serviceId);
    state.initialLoading = false;
    setView('home');
    updateServiceIdentityUi();
    updateHomeVisibility();
    dom.main.scrollTop = 0;

    if (state.initialLoaded) {
      renderLoadedHome();
      requestAnimationFrame(() => {
        if (state.activeServiceId === serviceId && state.view === 'home') {
          dom.main.scrollTop = state.homeScroll;
        }
      });
    } else if (state.initialError) {
      dom.homeLoading.hidden = true;
      dom.homeContent.hidden = true;
      dom.homeError.hidden = false;
      dom.homeErrorText.textContent = state.initialError;
    } else {
      loadInitialCatalog();
    }
  }

  function handleServiceSelect(serviceId) {
    if (serviceId === state.activeServiceId) {
      if (state.view === 'watch' || state.view === 'search') showHome();
      else dom.main.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    switchService(serviceId);
  }

  function setView(view) {
    state.view = view;
    const isHome = view === 'home';
    const isSearch = view === 'search';
    const isWatch = view === 'watch';
    dom.homeView.hidden = !isHome;
    dom.searchView.hidden = !isSearch;
    dom.watchView.hidden = !isWatch;
    dom.topbar.hidden = isWatch;
    dom.main.classList.toggle('watch-mode', isWatch);
    if (!isWatch && state.watch) {
      // A view só muda depois de sair do player; isto é uma proteção extra.
      stopVideoAndReset();
    }
    const service = currentService();
    if (isWatch && state.watch) {
      document.title = `NZ Reels — ${state.watch.collection.title}`;
    } else if (isSearch) {
      document.title = service ? `NZ Reels — Buscar em ${service.name}` : 'NZ Reels — Busca';
    } else {
      document.title = service ? `NZ Reels — ${service.name}` : 'NZ Reels';
    }
  }

  function showHome(options = {}) {
    if (state.view === 'watch') leaveWatch();
    setView('home');
    if (state.tabsLoaded) {
      renderHero();
      renderContinueSection();
    }
    const scrollTarget = options.resetScroll ? 0 : state.homeScroll;
    requestAnimationFrame(() => {
      dom.main.scrollTop = scrollTarget;
    });
  }

  function showSearchView() {
    if (state.view === 'watch') leaveWatch();
    if (!state.search.query && !state.search.loaded) {
      showHome();
      return;
    }
    setView('search');
    dom.searchInput.value = state.search.query || '';
    renderSearch();
    requestAnimationFrame(() => {
      dom.main.scrollTop = state.searchScroll;
    });
  }

  function goBackFromWatch() {
    if (!state.watch) {
      showHome();
      return;
    }
    const target = state.watch.source === 'search' ? 'search' : 'home';
    leaveWatch();
    if (target === 'search' && state.search.loaded) {
      setView('search');
      dom.searchInput.value = state.search.query || '';
      renderSearch();
      requestAnimationFrame(() => {
        dom.main.scrollTop = state.searchScroll;
      });
    } else {
      setView('home');
      if (state.tabsLoaded) {
        renderHero();
        renderContinueSection();
      }
      requestAnimationFrame(() => {
        dom.main.scrollTop = state.homeScroll;
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Progress
  // ---------------------------------------------------------------------------

  function updateLocalProgress(record) {
    const sanitized = normalizeProgress([record])[0];
    if (!sanitized) return;
    const index = state.progress.findIndex((item) => item.serviceId === sanitized.serviceId && item.id === sanitized.id);
    if (index >= 0) state.progress.splice(index, 1);
    state.progress.unshift(sanitized);
    state.progress.sort((a, b) => b.updatedAt - a.updatedAt);
    state.progressById = new Map(state.progress.map((item) => [progressKey(item.serviceId, item.id), item]));
  }

  function applyProgressList(list) {
    state.progress = normalizeProgress(list);
    state.progressById = new Map(state.progress.map((item) => [progressKey(item.serviceId, item.id), item]));
    if (state.view === 'home' && state.tabsLoaded) {
      renderHero();
      renderContinueSection();
    }
  }

  async function loadProgress() {
    try {
      const list = await apiCall('progressList');
      applyProgressList(list);
    } catch (_) {
      // O histórico local é opcional; falhas não devem impedir o catálogo.
    }
  }

  function persistProgress(options = {}) {
    const watch = state.watch;
    if (!watch) return;
    const episode = currentEpisode(watch);
    if (!episode) return;

    if (!options.force) {
      const now = Date.now();
      if (now - state.lastProgressSaveAt < 5000) return;
      state.lastProgressSaveAt = now;
    } else {
      state.lastProgressSaveAt = Date.now();
    }

    const hasPlayableState = video.readyState >= 1 && Number.isFinite(video.duration) && video.duration > 0;
    const duration = hasPlayableState ? video.duration : (episode.durationMs ? episode.durationMs / 1000 : 0);
    let time = hasPlayableState && Number.isFinite(video.currentTime) ? video.currentTime : 0;
    if (video.error && Number.isFinite(watch.lastKnownTime)) time = watch.lastKnownTime;
    time = clamp(time, 0, duration > 0 ? duration : Math.max(0, time));

    const record = {
      serviceId: watch.serviceId,
      id: watch.collection.id,
      title: watch.collection.title,
      categories: watch.collection.categories || [],
      coverUrl: watch.collection.coverUrl || null,
      numVideos: watch.episodes.length || watch.collection.numVideos || 0,
      lastEpisodeSeq: episode.seq,
      lastTime: time,
      lastDuration: duration,
      updatedAt: Date.now(),
    };
    updateLocalProgress(record);
    apiCall('progressSave', record).catch(() => {});
  }

  // ---------------------------------------------------------------------------
  // Catalog, tabs and search
  // ---------------------------------------------------------------------------

  function fallbackTabs() {
    return [{ key: 'all', name: 'Todas' }];
  }

  function getActiveTab() {
    return state.tabs.find((tab) => tab.key === state.activeTabKey) || null;
  }

  function getAllTabKey() {
    if (state.allTabKey && state.tabData[state.allTabKey]) return state.allTabKey;
    return state.tabs[0] ? state.tabs[0].key : null;
  }

  async function loadInitialCatalog() {
    if (!state.activeServiceId) {
      updateHomeVisibility();
      return;
    }
    if (state.initialLoading) return;
    const serviceId = state.activeServiceId;
    const generation = state.serviceSwitchSeq;
    state.initialLoading = true;
    state.initialError = null;
    updateHomeVisibility();
    try {
      const result = await apiCall('initialCatalog', {
        serviceId,
        cursor: '0',
        count: 20,
      });
      if (!isActiveServiceRequest(serviceId, generation)) return;
      const tabs = safeArray(result.tabs).length > 0 ? result.tabs : fallbackTabs();
      state.tabs = tabs;
      state.tabsLoaded = true;
      state.allTabKey = tabs[0]?.key || null;
      state.activeTabKey = state.allTabKey;
      state.tabData = Object.create(null);
      if (state.allTabKey) {
        const data = ensureTabData(state.allTabKey);
        data.collections = safeArray(result.collections);
        data.cursor = result.cursor === null || result.cursor === undefined ? null : String(result.cursor);
        data.hasMore = Boolean(result.hasMore);
        data.loaded = true;
      }
      state.initialLoaded = true;
      state.initialError = null;
      updateHomeVisibility();
      renderLoadedHome();
    } catch (error) {
      if (!isActiveServiceRequest(serviceId, generation)) return;
      state.initialLoaded = false;
      state.initialError = error.message || 'Verifique sua conexão e tente novamente.';
      updateHomeVisibility();
    } finally {
      if (isActiveServiceRequest(serviceId, generation)) {
        state.initialLoading = false;
      }
    }
  }

  function renderTabs() {
    dom.categoryTabs.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const tab of state.tabs) {
      const button = el('button', 'tab-chip', tab.name);
      button.type = 'button';
      button.setAttribute('role', 'tab');
      button.dataset.tabKey = tab.key;
      const active = tab.key === state.activeTabKey;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
      button.addEventListener('click', () => {
        if (state.view !== 'home') return;
        if (state.activeTabKey === tab.key) {
          const current = ensureTabData(tab.key);
          if (current.loaded && !current.error) return;
        }
        state.activeTabKey = tab.key;
        updateTabVisuals();
        const data = ensureTabData(tab.key);
        if (data.loaded && !data.error) {
          renderCatalogView();
        } else {
          loadTab(tab.key, { force: Boolean(data.error) });
        }
      });
      fragment.appendChild(button);
    }
    dom.categoryTabs.appendChild(fragment);
  }

  function updateTabVisuals() {
    for (const button of dom.categoryTabs.querySelectorAll('.tab-chip')) {
      const active = button.dataset.tabKey === state.activeTabKey;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    }
  }

  async function loadTab(key, options = {}) {
    const serviceId = state.activeServiceId;
    const generation = state.serviceSwitchSeq;
    const tab = state.tabs.find((item) => item.key === key);
    if (!tab) return;
    const data = ensureTabData(key);
    if (data.loading) return;
    if (data.loaded && !data.error && !options.force) return;
    data.loading = true;
    data.loadingMore = false;
    data.error = null;
    if (state.activeTabKey === key && state.view === 'home') renderCatalogView();
    try {
      const result = await apiCall('catalog', {
        serviceId,
        tabKey: key,
        cursor: '0',
        count: 20,
      });
      if (!isActiveServiceRequest(serviceId, generation)) return;
      data.collections = safeArray(result.collections);
      data.cursor = result.cursor === null || result.cursor === undefined ? null : String(result.cursor);
      data.hasMore = Boolean(result.hasMore);
      data.loaded = true;
    } catch (error) {
      if (!isActiveServiceRequest(serviceId, generation)) return;
      data.error = error.message || 'Não foi possível carregar esta categoria.';
      data.loaded = true;
    } finally {
      if (isActiveServiceRequest(serviceId, generation)) {
        data.loading = false;
        if (state.activeTabKey === key && state.view === 'home') renderCatalogView();
      }
    }
  }

  async function loadMoreActiveTab() {
    const serviceId = state.activeServiceId;
    const generation = state.serviceSwitchSeq;
    const tab = getActiveTab();
    if (!tab) return;
    const data = ensureTabData(tab.key);
    if (data.loading || data.loadingMore || data.error || !data.hasMore || !data.cursor) return;
    data.loadingMore = true;
    renderCatalogView();
    try {
      const result = await apiCall('catalog', {
        serviceId,
        tabKey: tab.key,
        cursor: data.cursor,
        count: 20,
      });
      if (!isActiveServiceRequest(serviceId, generation)) return;
      const merged = mergeCollections(data.collections, result.collections);
      const added = merged.length - data.collections.length;
      data.collections = merged;
      data.cursor = result.cursor === null || result.cursor === undefined ? null : String(result.cursor);
      data.hasMore = Boolean(result.hasMore) && added > 0;
    } catch (error) {
      if (!isActiveServiceRequest(serviceId, generation)) return;
      showToast(error.message || 'Não foi possível carregar mais novelas.', { type: 'error' });
    } finally {
      if (isActiveServiceRequest(serviceId, generation)) {
        data.loadingMore = false;
        if (state.activeTabKey === tab.key && state.view === 'home') renderCatalogView();
      }
    }
  }

  function getFeaturedCollection() {
    const allKey = getAllTabKey();
    const data = allKey ? state.tabData[allKey] : null;
    if (data && data.collections.length > 0) return data.collections[0];
    for (const tabData of Object.values(state.tabData)) {
      if (tabData.collections && tabData.collections.length > 0) return tabData.collections[0];
    }
    return null;
  }

  function createImageElement(src, className) {
    const img = document.createElement('img');
    img.className = className;
    img.src = src;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.draggable = false;
    return img;
  }

  function posterPlaceholder(text, className = 'poster-placeholder') {
    return el('div', className, text || 'NZ Reels');
  }

  function createCollectionCard(collection, options = {}) {
    const progress = options.progress || null;
    const source = options.source || 'home';
    const title = collection.title || 'Novela';
    const button = el('button', 'collection-card');
    button.type = 'button';

    const poster = el('div', 'poster-wrap');
    if (collection.coverUrl) {
      const image = createImageElement(collection.coverUrl, 'poster-img');
      image.addEventListener('error', () => {
        image.replaceWith(posterPlaceholder(title));
      }, { once: true });
      poster.appendChild(image);
    } else {
      poster.appendChild(posterPlaceholder(title));
    }
    poster.appendChild(el('div', 'poster-scrim'));

    const top = el('div', 'poster-top');
    const badges = el('div', 'poster-badges');
    if (progress && progress.lastEpisodeSeq > 0) {
      badges.appendChild(el('span', 'badge badge-progress', `Ep. ${progress.lastEpisodeSeq}`));
    }
    if (collection.labelHot) badges.appendChild(el('span', 'badge badge-hot', 'Em alta'));
    if (collection.labelNew) badges.appendChild(el('span', 'badge badge-new', 'Novo'));
    if (badges.childElementCount > 0) top.appendChild(badges);
    poster.appendChild(top);

    const numVideos = collection.numVideos || (progress && progress.numVideos) || 0;
    if (numVideos > 0) poster.appendChild(el('span', 'episode-chip', `${numVideos} eps`));

    if (progress && progress.lastEpisodeSeq > 0 && progress.lastDuration > 0) {
      const fraction = clamp(progress.lastTime / progress.lastDuration, 0, 1);
      if (fraction > 0) {
        const track = el('span', 'card-progress');
        const fill = el('span', 'card-progress-fill');
        fill.style.width = `${Math.round(fraction * 100)}%`;
        track.appendChild(fill);
        poster.appendChild(track);
      }
    }

    const subtitle = collection.categories?.length ? collection.categories.join(' • ') : 'Novela curta';

    button.appendChild(poster);
    button.appendChild(el('div', 'card-title', title));
    button.appendChild(el('div', 'card-subtitle', subtitle));
    button.setAttribute(
      'aria-label',
      progress && progress.lastEpisodeSeq > 0
        ? `${title} — continuar no episódio ${progress.lastEpisodeSeq}`
        : `Abrir ${title}`,
    );
    button.addEventListener('click', () => openWatch(collection, source));
    return button;
  }

  function renderCollectionGrid(container, collections, source) {
    const fragment = document.createDocumentFragment();
    for (const collection of collections) {
      fragment.appendChild(createCollectionCard(collection, { source }));
    }
    container.replaceChildren(fragment);
  }

  function renderSkeletonGrid(container, count = 12) {
    const fragment = document.createDocumentFragment();
    for (let index = 0; index < count; index += 1) {
      const card = el('div', 'skeleton-card');
      card.appendChild(el('div', 'skeleton-poster'));
      card.appendChild(el('div', 'skeleton-line wide'));
      card.appendChild(el('div', 'skeleton-line short'));
      fragment.appendChild(card);
    }
    container.replaceChildren(fragment);
  }

  function makeStateBox(options) {
    const box = el('div', `state-box${options.compact ? ' compact' : ''}`);
    if (options.icon) box.appendChild(el('span', 'state-icon', options.icon));
    if (options.title) box.appendChild(el('h2', '', options.title));
    if (options.message) box.appendChild(el('p', 'muted', options.message));
    if (options.buttonLabel) {
      const button = el('button', options.buttonClass || 'ghost-button', options.buttonLabel);
      button.type = 'button';
      button.addEventListener('click', options.onClick);
      box.appendChild(button);
    }
    return box;
  }

  function renderCatalogView() {
    dom.catalogFooter.replaceChildren();
    const tab = getActiveTab();
    if (!tab) {
      renderSkeletonGrid(dom.catalogGrid, 12);
      return;
    }
    const data = ensureTabData(tab.key);
    if (data.loading || (!data.loaded && !data.error)) {
      renderSkeletonGrid(dom.catalogGrid, 12);
      return;
    }
    if (data.error) {
      dom.catalogGrid.replaceChildren(makeStateBox({
        icon: '!',
        title: 'Não foi possível abrir esta categoria',
        message: data.error,
        buttonLabel: 'Tentar novamente',
        onClick: () => loadTab(tab.key, { force: true }),
      }));
      return;
    }
    if (data.collections.length === 0) {
      dom.catalogGrid.replaceChildren(makeStateBox({
        message: 'Nenhuma novela encontrada nesta seleção por enquanto.',
      }));
      return;
    }
    renderCollectionGrid(dom.catalogGrid, data.collections, 'home');
    if (data.hasMore) {
      const button = el('button', 'load-more-button', data.loadingMore ? 'Carregando...' : 'Carregar mais novelas');
      button.type = 'button';
      button.disabled = data.loadingMore;
      button.addEventListener('click', loadMoreActiveTab);
      dom.catalogFooter.appendChild(button);
    }
  }

  function renderHero() {
    const featured = getFeaturedCollection();
    if (!featured) {
      dom.heroSection.hidden = true;
      dom.heroSection.replaceChildren();
      return;
    }
    const featuredServiceId = featured.serviceId || state.activeServiceId;
    const progress = progressFor(featuredServiceId, featured.id);
    const title = featured.title || 'Novela';
    const copy = el('div', 'hero-copy');
    const service = currentService();
    copy.appendChild(el('span', 'eyebrow-pill', `Em destaque • ${service ? service.name : 'NZ Reels'}`));
    copy.appendChild(el('h1', 'hero-title', title));

    if (featured.categories && featured.categories.length > 0) {
      const categories = el('div', 'chip-row hero-categories');
      for (const category of featured.categories.slice(0, 4)) {
        categories.appendChild(el('span', 'chip', category));
      }
      copy.appendChild(categories);
    }

    const meta = el('div', 'hero-meta');
    meta.appendChild(el('span', '', formatEpisodeCount(featured.numVideos)));
    meta.appendChild(el('span', 'dot', '•'));
    meta.appendChild(el('span', '', 'Grátis para assistir'));
    meta.appendChild(el('span', 'dot', '•'));
    meta.appendChild(el('span', '', 'Sem login'));
    copy.appendChild(meta);

    const actions = el('div', 'hero-actions');
    const cta = el('button', 'primary-button');
    cta.type = 'button';
    const playGlyph = el('span', '', '▶');
    playGlyph.setAttribute('aria-hidden', 'true');
    cta.appendChild(playGlyph);
    cta.appendChild(el('span', '', progress && progress.lastEpisodeSeq > 0 ? `Continuar • Ep. ${progress.lastEpisodeSeq}` : 'Assistir agora'));
    cta.addEventListener('click', () => openWatch(featured, 'home'));
    actions.appendChild(cta);
    copy.appendChild(actions);

    const art = el('div', 'hero-art');
    art.appendChild(el('div', 'hero-glow'));
    const posterWrap = el('div', 'hero-poster-wrap');
    if (featured.coverUrl) {
      const image = createImageElement(featured.coverUrl, 'hero-poster');
      image.loading = 'eager';
      image.addEventListener('error', () => {
        image.replaceWith(posterPlaceholder(title, 'hero-poster-fallback'));
      }, { once: true });
      posterWrap.appendChild(image);
    } else {
      posterWrap.appendChild(posterPlaceholder(title, 'hero-poster-fallback'));
    }
    art.appendChild(posterWrap);

    dom.heroSection.replaceChildren(copy, art);
    dom.heroSection.hidden = false;
  }

  function renderContinueSection() {
    const records = state.progress
      .filter((record) => record.serviceId === state.activeServiceId && record.title && record.lastEpisodeSeq > 0)
      .slice(0, 12);
    if (records.length === 0) {
      dom.continueSection.hidden = true;
      dom.continueRow.replaceChildren();
      return;
    }
    dom.continueCount.textContent = `${records.length} em andamento`;
    const fragment = document.createDocumentFragment();
    for (const record of records) {
      fragment.appendChild(createCollectionCard(progressToCollection(record), {
        source: 'home',
        progress: record,
      }));
    }
    dom.continueRow.replaceChildren(fragment);
    dom.continueSection.hidden = false;
  }

  function handleSearchSubmit(event) {
    event.preventDefault();
    const query = dom.searchInput.value.trim();
    if (!query) {
      showToast('Digite o nome de uma novela para buscar.');
      dom.searchInput.focus();
      return;
    }
    runSearch(query);
  }

  async function runSearch(query) {
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) return;
    if (state.view === 'home') state.homeScroll = dom.main.scrollTop;
    if (state.view === 'watch') leaveWatch();
    const requestId = ++state.searchRequestSeq;
    const serviceId = state.activeServiceId;
    state.search = {
      ...emptySearchState(),
      query: cleanQuery,
      loading: true,
    };
    dom.searchInput.value = cleanQuery;
    setView('search');
    dom.main.scrollTop = 0;
    dom.searchTitle.textContent = `Resultados para “${cleanQuery}”`;
    dom.searchState.hidden = true;
    dom.searchState.replaceChildren();
    renderSearch();
    try {
      const result = await apiCall('search', { serviceId, keyword: cleanQuery, cursor: '0', count: 20 });
      if (requestId !== state.searchRequestSeq) return;
      state.search.results = safeArray(result.collections);
      state.search.cursor = result.cursor === null || result.cursor === undefined ? null : String(result.cursor);
      state.search.hasMore = Boolean(result.hasMore);
      state.search.loaded = true;
      state.search.loading = false;
      state.search.error = null;
      renderSearch();
    } catch (error) {
      if (requestId !== state.searchRequestSeq) return;
      state.search.loading = false;
      state.search.loaded = false;
      state.search.error = error.message || 'Não foi possível concluir a busca.';
      renderSearch();
    }
  }

  function renderSearchState(kind, message) {
    dom.searchState.replaceChildren();
    dom.searchState.hidden = false;
    dom.searchState.className = `state-box search-empty${kind === 'error' ? ' error-box' : ''}`;
    if (kind === 'error') {
      dom.searchState.appendChild(el('span', 'state-icon', '!'));
      dom.searchState.appendChild(el('p', 'muted', message || 'Não foi possível concluir a busca.'));
      const retry = el('button', 'ghost-button', 'Tentar novamente');
      retry.type = 'button';
      retry.addEventListener('click', () => runSearch(state.search.query));
      dom.searchState.appendChild(retry);
    } else {
      dom.searchState.appendChild(el('p', 'muted', message || 'Nenhuma novela encontrada.'));
    }
  }

  function renderSearch() {
    const search = state.search;
    dom.searchTitle.textContent = search.query ? `Resultados para “${search.query}”` : 'Resultados';
    dom.searchFooter.replaceChildren();

    if (search.loading) {
      dom.searchMeta.textContent = 'Buscando novelas...';
      dom.searchState.hidden = true;
      dom.searchState.replaceChildren();
      dom.searchGrid.hidden = false;
      renderSkeletonGrid(dom.searchGrid, 12);
      return;
    }

    if (search.error) {
      dom.searchMeta.textContent = 'Não foi possível concluir a busca.';
      dom.searchGrid.hidden = true;
      dom.searchGrid.replaceChildren();
      renderSearchState('error', search.error);
      return;
    }

    if (!search.loaded || search.results.length === 0) {
      dom.searchMeta.textContent = 'Nenhuma novela encontrada.';
      dom.searchGrid.hidden = true;
      dom.searchGrid.replaceChildren();
      renderSearchState('empty', 'Nenhuma novela encontrada para essa busca. Tente outro termo.');
      return;
    }

    dom.searchState.hidden = true;
    dom.searchState.replaceChildren();
    dom.searchGrid.hidden = false;
    const count = search.results.length;
    dom.searchMeta.textContent = `${count} ${count === 1 ? 'novela encontrada' : 'novelas encontradas'}${search.hasMore ? ' • ainda há mais' : ''}`;
    renderCollectionGrid(dom.searchGrid, search.results, 'search');

    if (search.hasMore) {
      const button = el('button', 'load-more-button', search.loadingMore ? 'Carregando...' : 'Carregar mais resultados');
      button.type = 'button';
      button.disabled = search.loadingMore;
      button.addEventListener('click', loadMoreSearch);
      dom.searchFooter.appendChild(button);
    }
  }

  async function loadMoreSearch() {
    const search = state.search;
    if (search.loading || search.loadingMore || search.error || !search.hasMore || !search.cursor) return;
    const requestId = state.searchRequestSeq;
    const serviceId = state.activeServiceId;
    const query = search.query;
    search.loadingMore = true;
    renderSearch();
    try {
      const result = await apiCall('search', { serviceId, keyword: query, cursor: search.cursor, count: 20 });
      if (requestId !== state.searchRequestSeq || state.search.query !== query) return;
      const merged = mergeCollections(search.results, result.collections);
      const added = merged.length - search.results.length;
      search.results = merged;
      search.cursor = result.cursor === null || result.cursor === undefined ? null : String(result.cursor);
      search.hasMore = Boolean(result.hasMore) && added > 0;
    } catch (error) {
      if (requestId === state.searchRequestSeq && state.search.query === query) {
        search.hasMore = true;
        showToast(error.message || 'Não foi possível carregar mais resultados.', { type: 'error' });
      }
    } finally {
      if (requestId === state.searchRequestSeq && state.search.query === query) {
        search.loadingMore = false;
        if (state.view === 'search') renderSearch();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Watch view and player
  // ---------------------------------------------------------------------------

  function currentEpisode(watch) {
    if (!watch || !Array.isArray(watch.episodes)) return null;
    return watch.episodes[watch.index] || null;
  }

  function resetPrefetchUi(watch) {
    if (watch) {
      watch.prefetchSeq = (watch.prefetchSeq || 0) + 1;
      watch.prefetchFor = null;
      watch.prefetchStatus = 'idle';
      watch.prefetchUrl = null;
      watch.prefetchTriggeredRequest = null;
    }
    if (dom.prefetchLabel) dom.prefetchLabel.hidden = true;
  }

  async function prefetchNextEpisode(watch) {
    if (state.watch !== watch || !watch) return;
    const next = watch.episodes[watch.index + 1];
    const playbackRequest = watch.playbackRequest;
    if (!next || !next.id) {
      resetPrefetchUi(watch);
      return;
    }
    if (watch.prefetchFor === next.id && (watch.prefetchStatus === 'loading' || watch.prefetchStatus === 'ready')) {
      return;
    }
    const prefetchSeq = (watch.prefetchSeq || 0) + 1;
    watch.prefetchSeq = prefetchSeq;
    watch.prefetchFor = next.id;
    watch.prefetchStatus = 'loading';
    if (dom.prefetchLabel) dom.prefetchLabel.hidden = true;
    try {
      const status = await apiCall('cachePrefetch', {
        serviceId: watch.serviceId,
        episodeId: next.id,
      });
      if (state.watch !== watch || watch.prefetchSeq !== prefetchSeq || watch.playbackRequest !== playbackRequest) return;
      if (status && status.ready) {
        watch.prefetchStatus = 'ready';
        watch.prefetchUrl = typeof status.localUrl === 'string' ? status.localUrl : null;
        if (dom.prefetchLabel) dom.prefetchLabel.hidden = false;
      } else {
        watch.prefetchStatus = 'idle';
      }
    } catch (_) {
      if (state.watch === watch && watch.prefetchSeq === prefetchSeq) {
        watch.prefetchStatus = 'idle';
      }
    }
  }

  async function startEpisodePlayback(watch, episode, resumeTime, autoPlay, prefetchedUrl = null) {
    if (state.watch !== watch || !episode) return;
    if (prefetchedUrl) {
      setVideoSource(watch, episode, 0, resumeTime, autoPlay, prefetchedUrl);
      return;
    }
    const playbackRequest = watch.playbackRequest;
    let localUrl = null;
    if (episode.id) {
      try {
        const status = await apiCall('cacheStatus', {
          serviceId: watch.serviceId,
          episodeId: episode.id,
        });
        if (state.watch !== watch || watch.playbackRequest !== playbackRequest) return;
        if (status && status.ready && typeof status.localUrl === 'string') localUrl = status.localUrl;
      } catch (_) {
        // Sem cache local: segue pela fonte original.
      }
    }
    if (state.watch !== watch || watch.playbackRequest !== playbackRequest) return;
    setVideoSource(watch, episode, 0, resumeTime, autoPlay, localUrl);
  }

  function setVideoLoading(message) {
    dom.videoOverlay.hidden = false;
    dom.videoOverlay.classList.remove('error');
    dom.videoOverlay.classList.add('loading');
    dom.videoSpinner.hidden = false;
    dom.videoOverlayText.textContent = message || 'Carregando vídeo...';
    dom.videoRetryButton.hidden = true;
  }

  function hideVideoOverlay() {
    dom.videoOverlay.hidden = true;
    dom.videoOverlay.classList.remove('error', 'loading');
    dom.videoRetryButton.hidden = true;
  }

  function showVideoError(message) {
    dom.videoOverlay.hidden = false;
    dom.videoOverlay.classList.remove('loading');
    dom.videoOverlay.classList.add('error');
    dom.videoSpinner.hidden = true;
    dom.videoOverlayText.textContent = message || 'Não foi possível reproduzir este episódio.';
    dom.videoRetryButton.hidden = false;
  }

  function fitStage() {
    if (!state.watch || dom.watchLayout.hidden || state.view !== 'watch') return;
    const availableWidth = dom.stageShell.clientWidth;
    const availableHeight = dom.stageShell.clientHeight;
    if (availableWidth < 10 || availableHeight < 10) return;
    const ratio = state.watch.aspect && state.watch.aspect.ratio ? state.watch.aspect.ratio : DEFAULT_ASPECT;
    let width = availableWidth;
    let height = width / ratio;
    if (height > availableHeight) {
      height = availableHeight;
      width = height * ratio;
    }
    dom.stage.style.width = `${Math.max(1, Math.floor(width))}px`;
    dom.stage.style.height = `${Math.max(1, Math.floor(height))}px`;
  }

  function applyAspect(width, height) {
    const watch = state.watch;
    if (!watch) return;
    const effective = watch.aspectOverride || { width, height };
    const info = aspectInfo(effective.width, effective.height);
    watch.aspect = info;
    dom.stage.dataset.aspect = info.orientation;
    dom.stage.classList.toggle('portrait', info.orientation === 'portrait');
    dom.stage.classList.toggle('landscape', info.orientation === 'landscape');
    dom.aspectBadge.textContent = info.label;
    dom.aspectBadge.title = info.title;
    fitStage();
  }

  function applyAspectFromVideo() {
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      applyAspect(video.videoWidth, video.videoHeight);
    }
  }

  function updateHeaderForCollection(collection) {
    dom.watchTitle.textContent = collection.title || 'Novela';
    dom.watchCategories.replaceChildren();
    for (const category of (collection.categories || []).slice(0, 4)) {
      dom.watchCategories.appendChild(el('span', 'chip', category));
    }
    dom.watchEpisodeCount.textContent = collection.numVideos > 0 ? formatEpisodeCount(collection.numVideos) : '';
  }

  function renderEpisodeThumb(episode) {
    const thumb = el('span', 'episode-thumb');
    if (episode.coverUrl) {
      const image = createImageElement(episode.coverUrl, 'episode-thumb-img');
      image.addEventListener('error', () => {
        image.remove();
        thumb.classList.add('episode-thumb-fallback');
        thumb.textContent = String(episode.seq);
      }, { once: true });
      thumb.appendChild(image);
    } else {
      thumb.classList.add('episode-thumb-fallback');
      thumb.textContent = String(episode.seq);
    }
    return thumb;
  }

  function renderEpisodeList(watch) {
    const fragment = document.createDocumentFragment();
    watch.episodes.forEach((episode, index) => {
      const button = el('button', 'episode-item');
      button.type = 'button';
      button.dataset.index = String(index);
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', 'false');
      button.appendChild(renderEpisodeThumb(episode));
      const copy = el('span', 'episode-copy');
      copy.appendChild(el('strong', 'episode-name', `Episódio ${episode.seq}`));
      const duration = formatDurationMs(episode.durationMs);
      if (duration) copy.appendChild(el('span', 'episode-duration', duration));
      button.appendChild(copy);
      const playing = el('span', 'episode-playing', '▶');
      playing.setAttribute('aria-hidden', 'true');
      button.appendChild(playing);
      button.addEventListener('click', () => {
        if (state.watch !== watch) return;
        if (dom.compactEpisodesButton.getAttribute('aria-expanded') === 'true') {
          dom.compactEpisodesButton.setAttribute('aria-expanded', 'false');
          if (dom.compactEpisodesButton.offsetWidth) dom.compactEpisodesButton.focus();
        }
        if (index === watch.index) {
          if (video.paused) video.play().catch(() => {});
          return;
        }
        selectEpisode(watch, index, { autoplay: true, resumeTime: 0 });
      });
      fragment.appendChild(button);
    });
    dom.episodesList.replaceChildren(fragment);
    dom.episodePanelCount.textContent = String(watch.episodes.length);
    dom.watchEpisodeCount.textContent = formatEpisodeCount(watch.episodes.length);
  }

  function updateEpisodeListSelection(watch, options = {}) {
    for (const button of dom.episodesList.querySelectorAll('.episode-item')) {
      const active = Number(button.dataset.index) === watch.index;
      button.setAttribute('aria-selected', String(active));
      if (active && options.scroll !== false) {
        button.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function updateEpisodeUi(watch) {
    const episode = currentEpisode(watch);
    if (!episode) return;
    dom.nowPlayingLabel.textContent = `Episódio ${episode.seq} de ${watch.episodes.length}`;
    dom.prevEpisodeButton.disabled = watch.index <= 0;
    dom.nextEpisodeButton.disabled = watch.index >= watch.episodes.length - 1;
    updateEpisodeListSelection(watch, { scroll: true });
  }

  function stopVideoAndReset() {
    if (autoNextTimer) {
      clearTimeout(autoNextTimer);
      autoNextTimer = null;
    }
    try {
      video.pause();
    } catch (_) {
      // ignore
    }
    try {
      video.removeAttribute('src');
      video.load();
    } catch (_) {
      // ignore
    }
    dom.video.removeAttribute('poster');
    dom.videoOverlay.hidden = true;
    dom.videoOverlay.classList.remove('error', 'loading');
    dom.videoRetryButton.hidden = true;
    dom.stage.removeAttribute('data-aspect');
    dom.stage.classList.remove('portrait', 'landscape');
    if (dom.prefetchLabel) dom.prefetchLabel.hidden = true;
  }

  function leaveWatch() {
    const watch = state.watch;
    if (!watch) return;
    if (autoNextTimer) {
      clearTimeout(autoNextTimer);
      autoNextTimer = null;
    }
    persistProgress({ force: true });
    watch.loadId += 1;
    state.watch = null;
    dom.compactEpisodesButton.setAttribute('aria-expanded', 'false');
    stopVideoAndReset();
    videoErrorBusy = false;
    dom.watchLoading.hidden = true;
    dom.watchError.hidden = true;
    dom.watchLayout.hidden = true;
  }

  function chooseInitialEpisode(watch) {
    const episodes = watch.episodes;
    const progress = progressFor(watch.serviceId, watch.collection.id);
    let index = 0;
    let resumeTime = 0;
    if (progress && progress.lastEpisodeSeq > 0) {
      const found = episodes.findIndex((episode) => episode.seq === progress.lastEpisodeSeq);
      if (found >= 0) {
        index = found;
        const episode = episodes[found];
        const knownDuration = progress.lastDuration > 0
          ? progress.lastDuration
          : (episode.durationMs ? episode.durationMs / 1000 : 0);
        const nearEnd = knownDuration > 0 && progress.lastTime >= knownDuration - 2;
        if (nearEnd && dom.autoNextToggle.checked && found + 1 < episodes.length) {
          index = found + 1;
          resumeTime = 0;
        } else {
          resumeTime = progress.lastTime > 0 ? progress.lastTime : 0;
        }
      }
    }
    return { index, resumeTime };
  }

  function applyWatchFeed(watch, data) {
    const episodes = safeArray(data.episodes);
    if (episodes.length === 0) {
      throw new Error('Esta novela não tem episódios disponíveis no momento.');
    }
    watch.feed = data;
    watch.episodes = episodes;
    const initial = chooseInitialEpisode(watch);
    renderEpisodeList(watch);
    dom.watchLoading.hidden = true;
    dom.watchError.hidden = true;
    dom.watchLayout.hidden = false;
    requestAnimationFrame(() => {
      fitStage();
      if (state.watch === watch) {
        selectEpisode(watch, initial.index, { autoplay: true, resumeTime: initial.resumeTime });
      }
    });
  }

  async function loadWatchFeed(watch, options = {}) {
    const loadId = watch.loadId;
    dom.watchLoading.hidden = false;
    dom.watchError.hidden = true;
    dom.watchLayout.hidden = true;
    try {
      const data = await apiCall('collection', {
        serviceId: watch.serviceId,
        collectionId: watch.collection.id,
        force: Boolean(options.force),
      });
      if (state.watch !== watch || watch.loadId !== loadId || state.view !== 'watch') return;
      applyWatchFeed(watch, data);
    } catch (error) {
      if (state.watch !== watch || watch.loadId !== loadId || state.view !== 'watch') return;
      watch.error = error.message || 'Não foi possível carregar os episódios.';
      dom.watchLoading.hidden = true;
      dom.watchLayout.hidden = true;
      dom.watchError.hidden = false;
      dom.watchErrorText.textContent = watch.error;
    }
  }

  function openWatch(collection, source) {
    if (!collection || !collection.id) return;
    if (state.view === 'watch' && state.watch && state.watch.collection.id === collection.id) return;
    if (state.view === 'watch') leaveWatch();
    if (state.view === 'home') state.homeScroll = dom.main.scrollTop;
    if (state.view === 'search') state.searchScroll = dom.main.scrollTop;
    const backTo = source === 'search' ? 'search' : 'home';
    const loadId = ++state.watchLoadSeq;
    const serviceId = collection.serviceId || state.activeServiceId;

    state.watch = {
      serviceId,
      collection: {
        serviceId,
        id: collection.id,
        title: collection.title || 'Novela',
        categories: collection.categories || [],
        coverUrl: collection.coverUrl || null,
        numVideos: collection.numVideos || 0,
      },
      source: backTo,
      loadId,
      feed: null,
      episodes: [],
      index: -1,
      aspect: aspectInfo(0, 0),
      aspectOverride: null,
      pendingSeekTime: 0,
      autoplayOnSelect: true,
      urlIndex: 0,
      refreshTried: false,
      refreshBusy: false,
      errorBusy: false,
      playbackRequest: 0,
      usingCache: false,
      prefetchSeq: 0,
      prefetchFor: null,
      prefetchStatus: 'idle',
      prefetchTriggeredRequest: null,
      lastKnownTime: 0,
      lastKnownDuration: 0,
      error: null,
    };

    videoErrorBusy = false;
    hideVideoOverlay();
    if (dom.prefetchLabel) dom.prefetchLabel.hidden = true;
    dom.episodePanelCount.textContent = '0';
    dom.watchEpisodeCount.textContent = collection.numVideos > 0 ? formatEpisodeCount(collection.numVideos) : '';
    dom.episodesList.replaceChildren();
    dom.nowPlayingLabel.textContent = 'Episódio —';
    dom.prevEpisodeButton.disabled = true;
    dom.nextEpisodeButton.disabled = true;
    dom.watchBackLabel.textContent = backTo === 'search' ? 'Voltar à busca' : 'Voltar ao início';
    dom.watchError.hidden = true;
    dom.watchErrorText.textContent = '';
    dom.stage.classList.add('portrait');
    dom.stage.classList.remove('landscape');
    dom.aspectBadge.textContent = '9:16';
    dom.aspectBadge.title = 'Proporção 9:16';
    updateHeaderForCollection(state.watch.collection);
    setView('watch');
    loadWatchFeed(state.watch, { force: false });
  }

  function setVideoSource(watch, episode, urlIndex, resumeTime, autoPlay = true, sourceOverride = null) {
    if (state.watch !== watch || !episode) return;
    const source = sourceOverride || episode.playUrls[urlIndex];
    if (!source) {
      showVideoError('Não foi possível reproduzir este episódio.');
      return;
    }
    watch.usingCache = Boolean(sourceOverride);
    watch.pendingSeekTime = Math.max(0, Number(resumeTime) || 0);
    watch.autoplayOnSelect = autoPlay !== false;
    dom.video.poster = episode.coverUrl || watch.collection.coverUrl || '';
    setVideoLoading('Carregando vídeo...');
    try {
      dom.video.src = source;
    } catch (_) {
      showVideoError('Não foi possível reproduzir este episódio.');
    }
  }

  function selectEpisode(watch, index, options = {}) {
    if (state.watch !== watch) return;
    const episode = watch.episodes[index];
    if (!episode) return;
    const prefetchedUrl = watch.prefetchFor === episode.id && watch.prefetchStatus === 'ready'
      ? watch.prefetchUrl : null;
    if (autoNextTimer) {
      clearTimeout(autoNextTimer);
      autoNextTimer = null;
    }
    watch.index = index;
    watch.playbackRequest += 1;
    watch.urlIndex = 0;
    watch.refreshTried = false;
    watch.refreshBusy = false;
    watch.errorBusy = false;
    watch.lastKnownTime = Number(options.resumeTime) || 0;
    watch.lastKnownDuration = episode.durationMs ? episode.durationMs / 1000 : 0;
    watch.autoplayOnSelect = options.autoplay !== false;
    videoErrorBusy = false;
    resetPrefetchUi(watch);
    watch.usingCache = false;
    applyAspect(episode.width, episode.height);
    updateEpisodeUi(watch);
    if (!prefetchedUrl) setVideoLoading('Carregando vídeo...');
    const resumeTime = Number(options.resumeTime) || 0;
    startEpisodePlayback(watch, episode, resumeTime, options.autoplay !== false, prefetchedUrl);
  }

  function armAutoNext(watch) {
    if (autoNextTimer) {
      clearTimeout(autoNextTimer);
      autoNextTimer = null;
    }
    if (!watch || state.watch !== watch || !dom.autoNextToggle.checked) return;
    if (watch.index + 1 >= watch.episodes.length) return;
    autoNextTimer = setTimeout(() => {
      autoNextTimer = null;
      if (state.watch !== watch || state.view !== 'watch' || !dom.autoNextToggle.checked) return;
      if (watch.index + 1 < watch.episodes.length) {
        selectEpisode(watch, watch.index + 1, { autoplay: true, resumeTime: 0 });
      }
    }, 0);
  }

  function showVideoErrorOverlay(watch, message) {
    if (state.watch !== watch) return;
    showVideoError(message);
    watch.errorShown = true;
  }

  async function refreshFeedForPlayback(watch, resumeTime, requestId) {
    if (state.watch !== watch || watch.refreshBusy) return;
    watch.refreshBusy = true;
    try {
      const data = await apiCall('collection', {
        serviceId: watch.serviceId,
        collectionId: watch.collection.id,
        force: true,
      });
      if (state.watch !== watch || watch.playbackRequest !== requestId) return;
      const episodes = safeArray(data.episodes);
      if (episodes.length === 0) throw new Error('Esta novela não tem episódios disponíveis no momento.');
      const episode = currentEpisode(watch);
      if (!episode) throw new Error('Episódio não encontrado.');
      watch.feed = data;
      watch.episodes = episodes;
      resetPrefetchUi(watch);
      const found = episodes.findIndex((item) => item.seq === episode.seq);
      watch.index = found >= 0 ? found : Math.min(watch.index, episodes.length - 1);
      watch.urlIndex = 0;
      renderEpisodeList(watch);
      updateEpisodeUi(watch);
      const current = currentEpisode(watch);
      if (!current) throw new Error('Episódio não encontrado.');
      applyAspect(current.width, current.height);
      setVideoSource(watch, current, 0, resumeTime, true);
    } catch (error) {
      if (state.watch === watch && watch.playbackRequest === requestId) {
        showVideoErrorOverlay(watch, error.message || 'Não foi possível reproduzir este episódio.');
      }
    } finally {
      watch.refreshBusy = false;
    }
  }

  async function handleVideoError() {
    const watch = state.watch;
    if (!watch || state.view !== 'watch') return;
    if (videoErrorBusy) return;
    if (video.error && video.error.code === 1) return; // abortado por troca de fonte
    const episode = currentEpisode(watch);
    if (!episode) return;
    videoErrorBusy = true;
    const resumeTime = Math.max(
      Number.isFinite(video.currentTime) ? video.currentTime : 0,
      Number.isFinite(watch.lastKnownTime) ? watch.lastKnownTime : 0,
    );
    try {
      if (watch.usingCache) {
        watch.usingCache = false;
        apiCall('cacheInvalidate', {
          serviceId: watch.serviceId,
          episodeId: episode.id,
        }).catch(() => {});
        setVideoSource(watch, episode, 0, resumeTime, true);
        return;
      }
      if (watch.urlIndex + 1 < episode.playUrls.length) {
        watch.urlIndex += 1;
        setVideoSource(watch, episode, watch.urlIndex, resumeTime, true);
        return;
      }
      if (!watch.refreshTried) {
        watch.refreshTried = true;
        const requestId = watch.playbackRequest;
        setVideoLoading('Atualizando o vídeo...');
        await refreshFeedForPlayback(watch, resumeTime, requestId);
        return;
      }
      showVideoErrorOverlay(watch, 'Não foi possível reproduzir este episódio. Você pode tentar novamente.');
    } finally {
      videoErrorBusy = false;
    }
  }

  function retryCurrentVideo() {
    const watch = state.watch;
    if (!watch) return;
    const episode = currentEpisode(watch);
    if (!episode) return;
    const resumeTime = Math.max(
      Number.isFinite(video.currentTime) ? video.currentTime : 0,
      Number.isFinite(watch.lastKnownTime) ? watch.lastKnownTime : 0,
    );
    watch.playbackRequest += 1;
    watch.urlIndex = 0;
    watch.refreshTried = false;
    watch.refreshBusy = false;
    watch.errorBusy = false;
    videoErrorBusy = false;
    hideVideoOverlay();
    setVideoSource(watch, episode, 0, resumeTime, true);
  }

  function handleVideoCanPlay() {
    if (!state.watch) return;
    if (dom.videoOverlay.classList.contains('error')) return;
    hideVideoOverlay();
  }

  function handleVideoPlaying() {
    handleVideoCanPlay();
    const watch = state.watch;
    if (!watch || state.view !== 'watch') return;
    if (watch.prefetchTriggeredRequest === watch.playbackRequest) return;
    watch.prefetchTriggeredRequest = watch.playbackRequest;
    prefetchNextEpisode(watch);
  }

  function handleVideoPause() {
    const watch = state.watch;
    if (!watch || state.view !== 'watch') return;
    if (video.error) return;
    if (!dom.videoOverlay.classList.contains('error')) {
      hideVideoOverlay();
    }
    if (video.readyState < 1) return;
    persistProgress({ force: true });
  }

  function handleVideoTimeUpdate() {
    const watch = state.watch;
    if (!watch) return;
    if (Number.isFinite(video.currentTime)) watch.lastKnownTime = video.currentTime;
    if (Number.isFinite(video.duration) && video.duration > 0) watch.lastKnownDuration = video.duration;
    if (video.readyState >= 2 && !video.paused) persistProgress({ force: false });
  }

  function handleVideoEnded() {
    const watch = state.watch;
    if (!watch) return;
    persistProgress({ force: true });
    armAutoNext(watch);
  }

  function goToAdjacentEpisode(delta) {
    const watch = state.watch;
    if (!watch) return;
    const index = watch.index + delta;
    if (index < 0 || index >= watch.episodes.length) return;
    selectEpisode(watch, index, { autoplay: true, resumeTime: 0 });
  }

  // ---------------------------------------------------------------------------
  // Event bindings and initialization
  // ---------------------------------------------------------------------------

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await dom.stageShell.requestFullscreen();
      }
    } catch (_) {
      showToast('Não foi possível entrar em tela cheia.');
    }
  }

  // Atalhos do player: N (próximo), P (anterior) e F (tela cheia).
  function handlePlayerShortcut(event) {
    if (state.view !== 'watch' || dom.watchLayout.hidden) return false;
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return false;
    const key = event.key.toLowerCase();
    if (key === 'n') goToAdjacentEpisode(1);
    else if (key === 'p') goToAdjacentEpisode(-1);
    else if (key === 'f') toggleFullscreen();
    else return false;
    event.preventDefault();
    return true;
  }

  function setupEventBindings() {
    dom.brandButton.addEventListener('click', () => {
      if (state.view === 'home') {
        dom.main.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      showHome();
    });
    dom.searchForm.addEventListener('submit', handleSearchSubmit);
    dom.homeRetryButton.addEventListener('click', () => {
      if (!state.activeServiceId || state.services.length === 0) bootApp();
      else loadInitialCatalog();
    });
    dom.searchBackButton.addEventListener('click', () => showHome());
    dom.watchBackButton.addEventListener('click', goBackFromWatch);
    dom.compactEpisodesButton.addEventListener('click', () => {
      const button = dom.compactEpisodesButton;
      const expand = button.getAttribute('aria-expanded') === 'false';
      button.setAttribute('aria-expanded', String(expand));
      if (expand) {
        const selected = dom.episodesList.querySelector('[aria-selected="true"]');
        selected?.scrollIntoView({ block: 'nearest' });
      }
    });
    dom.watchRetryButton.addEventListener('click', () => {
      const watch = state.watch;
      if (!watch) return;
      watch.loadId += 1;
      dom.watchError.hidden = true;
      dom.watchErrorText.textContent = '';
      loadWatchFeed(watch, { force: true });
    });
    dom.prevEpisodeButton.addEventListener('click', () => goToAdjacentEpisode(-1));
    dom.nextEpisodeButton.addEventListener('click', () => goToAdjacentEpisode(1));
    dom.videoRetryButton.addEventListener('click', retryCurrentVideo);
    dom.fullscreenButton.addEventListener('click', toggleFullscreen);
    dom.autoNextToggle.addEventListener('change', () => {
      state.autoNext = dom.autoNextToggle.checked;
      writeAutoNextPreference(state.autoNext);
    });

    video.addEventListener('loadedmetadata', () => {
      const watch = state.watch;
      if (!watch) return;
      applyAspectFromVideo();
      if (watch.pendingSeekTime > 0) {
        const duration = Number.isFinite(video.duration) ? video.duration : 0;
        const target = duration > 0 ? Math.min(watch.pendingSeekTime, Math.max(0, duration - 0.5)) : watch.pendingSeekTime;
        try {
          video.currentTime = target;
          watch.lastKnownTime = target;
        } catch (_) {
          // O navegador ignora a busca se o metadata ainda não estiver pronto.
        }
        watch.pendingSeekTime = 0;
      }
      if (watch.autoplayOnSelect) {
        const playPromise = video.play();
        if (playPromise && typeof playPromise.catch === 'function') playPromise.catch(() => {});
      }
      persistProgress({ force: true });
    });
    video.addEventListener('durationchange', () => {
      const watch = state.watch;
      if (watch && Number.isFinite(video.duration) && video.duration > 0) watch.lastKnownDuration = video.duration;
    });
    video.addEventListener('loadeddata', handleVideoCanPlay);
    video.addEventListener('canplay', handleVideoCanPlay);
    video.addEventListener('playing', handleVideoPlaying);
    video.addEventListener('waiting', () => {
      if (state.watch && !dom.videoOverlay.classList.contains('error')) {
        setVideoLoading('Carregando vídeo...');
      }
    });
    video.addEventListener('pause', handleVideoPause);
    video.addEventListener('timeupdate', handleVideoTimeUpdate);
    video.addEventListener('seeked', () => {
      if (state.watch) persistProgress({ force: true });
    });
    video.addEventListener('ended', handleVideoEnded);
    video.addEventListener('error', () => { handleVideoError(); });

    window.addEventListener('keydown', (event) => {
      if (event.defaultPrevented) return;
      if (handlePlayerShortcut(event)) return;
      if (event.key !== 'Escape') return;
      if (state.view === 'watch' && !document.fullscreenElement) {
        event.preventDefault();
        const episodesButton = dom.compactEpisodesButton;
        if (episodesButton.offsetWidth && episodesButton.getAttribute('aria-expanded') === 'true') {
          episodesButton.setAttribute('aria-expanded', 'false');
          episodesButton.focus();
          return;
        }
        goBackFromWatch();
      } else if (state.view === 'search' && document.activeElement === dom.searchInput && dom.searchInput.value) {
        dom.searchInput.value = '';
      }
    });

    window.addEventListener('beforeunload', () => {
      persistProgress({ force: true });
    });
    window.addEventListener('pagehide', () => {
      persistProgress({ force: true });
    });

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => {
        if (state.view === 'watch') fitStage();
      });
      observer.observe(dom.stageShell);
    }
    window.addEventListener('resize', () => {
      if (state.view === 'watch') fitStage();
    });
    document.addEventListener('fullscreenchange', () => {
      requestAnimationFrame(() => {
        if (state.view === 'watch') fitStage();
      });
    });
  }

  function installSmokeHooks() {
    window.__nzreelsSmoke = {
      getSnapshot() {
        const watch = state.watch;
        const episode = currentEpisode(watch);
        const stageRect = dom.stage.getBoundingClientRect();
        const shellRect = dom.stageShell.getBoundingClientRect();
        const image = (selector) => document.querySelector(selector);
        const heroImage = image('.hero-poster');
        const posterImages = [...document.querySelectorAll('#catalogGrid .poster-img')];
        const searchImages = [...document.querySelectorAll('#searchGrid .poster-img')];
        const episodeImages = [...document.querySelectorAll('#episodesList .episode-thumb-img')];
        const loaded = (list) => list.filter((img) => img.complete && img.naturalWidth > 0).length;
        const activeTabData = state.activeTabKey ? state.tabData[state.activeTabKey] : null;
        return {
          view: state.view,
          activeServiceId: state.activeServiceId,
          activeServiceName: currentService() ? currentService().name : null,
          services: state.services.map((service) => ({ id: service.id, name: service.name })),
          serviceMenuButtons: dom.serviceMenu.querySelectorAll('.service-button').length,
          topbarHidden: dom.topbar.hidden,
          homeErrorText: dom.homeErrorText.textContent,
          homeLoadingHidden: dom.homeLoading.hidden,
          homeErrorHidden: dom.homeError.hidden,
          homeContentHidden: dom.homeContent.hidden,
          tabs: state.tabs.map((tab) => ({ ...tab })),
          activeTabKey: state.activeTabKey,
          catalogCards: dom.catalogGrid.querySelectorAll('.collection-card').length,
          catalogSkeletonCards: dom.catalogGrid.querySelectorAll('.skeleton-card').length,
          catalogItems: activeTabData
            ? activeTabData.collections.slice(0, 10).map((collection) => ({
              id: collection.id,
              title: collection.title,
              numVideos: collection.numVideos || 0,
              labelHot: Boolean(collection.labelHot),
              labelNew: Boolean(collection.labelNew),
              isLimitedFree: Boolean(collection.isLimitedFree),
            }))
            : [],
          tabInfo: activeTabData ? {
            collections: activeTabData.collections.length,
            cursor: activeTabData.cursor,
            hasMore: activeTabData.hasMore,
            loaded: activeTabData.loaded,
            loading: activeTabData.loading,
            loadingMore: activeTabData.loadingMore,
            error: activeTabData.error,
          } : null,
          continueCards: dom.continueRow.querySelectorAll('.collection-card').length,
          search: {
            query: state.search.query,
            results: state.search.results.length,
            loading: state.search.loading,
            loaded: state.search.loaded,
            error: state.search.error,
          },
          watch: watch ? {
            serviceId: watch.serviceId,
            collectionId: watch.collection.id,
            title: watch.collection.title,
            episodes: watch.episodes.length,
            index: watch.index,
            seq: episode ? episode.seq : null,
            episodeId: episode ? episode.id : null,
            usingCache: Boolean(watch.usingCache),
            prefetchFor: watch.prefetchFor || null,
            prefetchStatus: watch.prefetchStatus || 'idle',
            aspect: watch.aspect ? { ...watch.aspect } : null,
            aspectOverride: watch.aspectOverride ? { ...watch.aspectOverride } : null,
            autoplayOnSelect: watch.autoplayOnSelect,
          } : null,
          video: {
            readyState: video.readyState,
            networkState: video.networkState,
            width: video.videoWidth,
            height: video.videoHeight,
            currentTime: Number(video.currentTime) || 0,
            duration: Number(video.duration) || 0,
            paused: video.paused,
            ended: video.ended,
            errorCode: video.error ? video.error.code : null,
            src: video.currentSrc || video.src || '',
            srcIsLocal: /^http:\/\/127\.0\.0\.1:/.test(video.currentSrc || video.src || ''),
          },
          prefetchLabelVisible: !dom.prefetchLabel.hidden,
          overlay: {
            hidden: dom.videoOverlay.hidden,
            text: dom.videoOverlayText.textContent,
            hasError: dom.videoOverlay.classList.contains('error'),
          },
          aspectBadge: dom.aspectBadge.textContent,
          stage: {
            ratio: stageRect.height > 0 ? stageRect.width / stageRect.height : 0,
            width: stageRect.width,
            height: stageRect.height,
            shellWidth: shellRect.width,
            shellHeight: shellRect.height,
            aspectDataset: dom.stage.dataset.aspect || null,
          },
          window: { width: window.innerWidth, height: window.innerHeight },
          images: {
            heroPresent: Boolean(heroImage),
            heroLoaded: Boolean(heroImage && heroImage.complete && heroImage.naturalWidth > 0),
            catalogLoaded: loaded(posterImages),
            catalogTotal: posterImages.length,
            searchLoaded: loaded(searchImages),
            searchTotal: searchImages.length,
            episodeLoaded: loaded(episodeImages),
            episodeTotal: episodeImages.length,
          },
          progressCount: state.progress.length,
          documentTitle: document.title,
        };
      },
      clickFirstCard() {
        const card = dom.catalogGrid.querySelector('.collection-card');
        if (!card) return false;
        card.click();
        return true;
      },
      clickCatalogCard(index) {
        const card = dom.catalogGrid.querySelectorAll('.collection-card')[Number(index)];
        if (!card) return false;
        card.click();
        return true;
      },
      clickTab(index) {
        const chip = dom.categoryTabs.querySelectorAll('.tab-chip')[Number(index)];
        if (!chip) return false;
        chip.click();
        return true;
      },
      clickContinueCard() {
        const card = dom.continueRow.querySelector('.collection-card');
        if (!card) return false;
        card.click();
        return true;
      },
      nextEpisode() {
        if (!state.watch || state.watch.index + 1 >= state.watch.episodes.length) return false;
        selectEpisode(state.watch, state.watch.index + 1, { autoplay: true, resumeTime: 0 });
        return true;
      },
      selectEpisode(index) {
        if (!state.watch) return false;
        selectEpisode(state.watch, index, { autoplay: true, resumeTime: 0 });
        return true;
      },
      setAspectOverride(width, height) {
        if (!state.watch) return false;
        state.watch.aspectOverride = { width, height };
        applyAspect(width, height);
        return true;
      },
      clearAspectOverride() {
        if (!state.watch) return false;
        state.watch.aspectOverride = null;
        applyAspectFromVideo();
        return true;
      },
      runSearch(query) {
        dom.searchInput.value = String(query || '');
        dom.searchForm.requestSubmit();
        return true;
      },
      goHome() {
        showHome();
      },
      goBack() {
        if (state.view === 'watch') goBackFromWatch();
        else if (state.view === 'search') showHome();
      },
      selectService(serviceId) {
        const button = [...dom.serviceMenu.querySelectorAll('.service-button')]
          .find((item) => item.dataset.serviceId === String(serviceId));
        if (!button) return false;
        button.click();
        return true;
      },
    };
  }

  async function init() {
    state.autoNext = readAutoNextPreference();
    dom.autoNextToggle.checked = state.autoNext;
    dom.main.scrollTop = 0;
    if (IS_SMOKE) installSmokeHooks();
    setupEventBindings();
    await bootApp();
  }

  async function bootApp() {
    try {
      if (!state.activeServiceId || state.services.length === 0) await loadServices();
      await loadProgress();
      if (state.activeServiceId) {
        updateHomeVisibility();
        await loadInitialCatalog();
      }
    } catch (error) {
      state.initialLoading = false;
      state.initialLoaded = false;
      state.initialError = error && error.message
        ? error.message
        : 'Não foi possível iniciar o aplicativo.';
      if (state.services.length === 0) {
        dom.serviceMenu.replaceChildren(el('span', 'service-menu-loading', 'Canais indisponíveis.'));
      }
      updateHomeVisibility();
    }
  }

  init().catch((error) => {
    dom.homeLoading.hidden = true;
    dom.homeContent.hidden = true;
    dom.homeError.hidden = false;
    dom.homeErrorText.textContent = error && error.message ? error.message : 'Não foi possível iniciar o aplicativo.';
  });
})();
