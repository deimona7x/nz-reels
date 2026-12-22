'use strict';

const { SERVICE_DEFINITIONS, createServiceAdapters } = require('./services');
const { ServiceError } = require('./service-error');

function cleanId(value) {
  return typeof value === 'string' ? value.trim() : '';
}

async function withTimeout(promise, milliseconds, label) {
  let timer = null;
  try {
    return await Promise.race([
      promise,
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new ServiceError(`${label} demorou para responder. Tente novamente.`, {
            code: 'TIMEOUT',
            retryable: true,
          }));
        }, milliseconds);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

class ServiceManager {
  constructor({ mediaCache, logger, storageDirectory } = {}) {
    this.mediaCache = mediaCache;
    this.logger = typeof logger === 'function' ? logger : () => {};
    this.storageDirectory = storageDirectory || null;
    this.adapters = createServiceAdapters(this.logger, { storageDirectory: this.storageDirectory });
    this.episodeSources = new Map();
    this.maxSources = 20000;
  }

  listServices() {
    return SERVICE_DEFINITIONS.map((definition) => ({
      id: definition.id,
      name: definition.name,
      icon: definition.icon,
      accent: definition.accent,
      tagline: definition.tagline,
      available: this.adapters.has(definition.id),
    }));
  }

  getDefinition(serviceId) {
    return SERVICE_DEFINITIONS.find((definition) => definition.id === serviceId) || null;
  }

  requireService(serviceId) {
    const id = cleanId(serviceId);
    const definition = this.getDefinition(id);
    if (!definition) {
      throw new ServiceError('Serviço não reconhecido.', { retryable: false });
    }
    const adapter = this.adapters.get(id);
    if (!adapter) {
      throw new ServiceError(`O serviço ${definition.name} não está disponível.`, { retryable: false });
    }
    return adapter;
  }

  decorateCollections(serviceId, collections) {
    if (!Array.isArray(collections)) return [];
    return collections.map((collection) => ({
      ...collection,
      serviceId,
    }));
  }

  decorateCatalog(serviceId, result) {
    const tabs = [];
    const seenTabs = new Set();
    for (const tab of Array.isArray(result.tabs) ? result.tabs : []) {
      if (!tab || !tab.key || seenTabs.has(tab.key)) continue;
      seenTabs.add(tab.key);
      tabs.push({ key: String(tab.key), name: String(tab.name || 'Categoria') });
    }
    const collections = this.decorateCollections(serviceId, result.collections);
    return {
      tabs,
      collections,
      cursor: result.cursor === null || result.cursor === undefined ? null : String(result.cursor),
      hasMore: Boolean(result.hasMore),
    };
  }

  decorateFeed(serviceId, result) {
    const episodes = [];
    for (const raw of Array.isArray(result.episodes) ? result.episodes : []) {
      if (!raw || raw.id === undefined || raw.id === null || raw.id === '') continue;
      const id = String(raw.id);
      if (!id) continue;
      const playUrls = Array.isArray(raw.playUrls)
        ? raw.playUrls.filter((url) => typeof url === 'string' && url.trim().length > 0)
        : [];
      const episode = {
        ...raw,
        id,
        serviceId,
        seq: Number.isFinite(Number(raw.seq)) ? Number(raw.seq) : episodes.length + 1,
        playUrls,
        headers: raw.headers && typeof raw.headers === 'object' ? { ...raw.headers } : {},
        mimeType: raw.mimeType || null,
      };
      if (playUrls.length > 0) {
        const sourceKey = `${serviceId}\u0000${id}`;
        this.episodeSources.delete(sourceKey);
        this.episodeSources.set(sourceKey, {
          urls: playUrls,
          headers: episode.headers,
          contentType: episode.mimeType,
          updatedAt: Date.now(),
        });
      }
      episodes.push(episode);
    }
    while (this.episodeSources.size > this.maxSources) {
      const oldest = this.episodeSources.keys().next().value;
      this.episodeSources.delete(oldest);
    }
    return {
      collectionId: result.collectionId === undefined || result.collectionId === null
        ? ''
        : String(result.collectionId),
      totalEpisodes: Number.isFinite(Number(result.totalEpisodes))
        ? Number(result.totalEpisodes)
        : episodes.length,
      episodes,
    };
  }

  async initialCatalog({ serviceId, cursor = '0', count = 20 } = {}) {
    const adapter = this.requireService(serviceId);
    const result = await withTimeout(
      adapter.initialCatalog({ cursor: String(cursor ?? '0'), count }),
      35000,
      'O catálogo',
    );
    return this.decorateCatalog(serviceId, result);
  }

  async catalog({ serviceId, tabKey, cursor = '0', count = 20 } = {}) {
    const adapter = this.requireService(serviceId);
    const result = await withTimeout(
      adapter.catalog({ tabKey: String(tabKey || ''), cursor: String(cursor ?? '0'), count }),
      35000,
      'O catálogo',
    );
    return this.decorateCatalog(serviceId, result);
  }

  async search({ serviceId, keyword, cursor = '0', count = 20 } = {}) {
    const adapter = this.requireService(serviceId);
    const result = await withTimeout(
      adapter.search({ keyword: String(keyword || ''), cursor: String(cursor ?? '0'), count }),
      35000,
      'A busca',
    );
    return {
      collections: this.decorateCollections(serviceId, result.collections),
      cursor: result.cursor === null || result.cursor === undefined ? null : String(result.cursor),
      hasMore: Boolean(result.hasMore),
    };
  }

  async collectionFeed({ serviceId, collectionId, force = false } = {}) {
    const adapter = this.requireService(serviceId);
    const result = await withTimeout(
      adapter.collectionFeed({ collectionId: String(collectionId || ''), force: Boolean(force) }),
      35000,
      'O carregamento dos episódios',
    );
    return this.decorateFeed(serviceId, result);
  }

  getEpisodeSource(serviceId, episodeId) {
    return this.episodeSources.get(`${cleanId(serviceId)}\u0000${cleanId(episodeId)}`) || null;
  }

  async cacheStatus({ serviceId, episodeId } = {}) {
    this.requireService(serviceId);
    const id = cleanId(episodeId);
    if (!id || !this.mediaCache) return { ready: false };
    return this.mediaCache.probe(String(serviceId), id);
  }

  async cachePrefetch({ serviceId, episodeId } = {}) {
    this.requireService(serviceId);
    const id = cleanId(episodeId);
    if (!id || !this.mediaCache) return { ready: false };
    const source = this.getEpisodeSource(serviceId, id);
    if (!source) {
      throw new ServiceError('Abra a novela novamente para preparar o próximo episódio.', { retryable: true });
    }
    return this.mediaCache.prefetch({
      serviceId: String(serviceId),
      episodeId: id,
      urls: source.urls,
      headers: source.headers,
      contentType: source.contentType,
    });
  }

  async cacheInvalidate({ serviceId, episodeId } = {}) {
    this.requireService(serviceId);
    const id = cleanId(episodeId);
    if (!id || !this.mediaCache) return { ready: false };
    return this.mediaCache.invalidate(String(serviceId), id);
  }

  cacheStats() {
    return this.mediaCache ? this.mediaCache.getStats() : null;
  }
}

module.exports = { ServiceManager };
