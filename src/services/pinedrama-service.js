'use strict';

const { PineDramaClient } = require('../pinedrama-api');
const { ServiceError } = require('../service-error');

class PineDramaService {
  constructor() {
    this.id = 'pinedrama';
    this.client = new PineDramaClient();
    this.tabs = new Map();
  }

  rememberTabs(tabs) {
    this.tabs.clear();
    for (const tab of tabs || []) {
      if (!tab || !tab.key) continue;
      this.tabs.set(tab.key, {
        key: tab.key,
        name: tab.name,
        scene: tab.scene,
        categoryId: tab.categoryId,
      });
    }
  }

  tabSummaries() {
    return [...this.tabs.values()].map((tab) => ({ key: tab.key, name: tab.name }));
  }

  async loadTabMetadata() {
    if (this.tabs.size > 0) return;
    const page = await this.client.catalog({ scene: 1, categoryId: '0', cursor: '0', count: 1 });
    let tabs = page.tabs || [];
    if (tabs.length === 0) {
      tabs = [{ key: 's1-c0', scene: 1, categoryId: '0', name: 'Todas' }];
    }
    this.rememberTabs(tabs);
  }

  async initialCatalog({ cursor = '0', count = 20 } = {}) {
    const page = await this.client.catalog({
      scene: 1,
      categoryId: '0',
      cursor: String(cursor ?? '0'),
      count,
    });
    const tabs = page.tabs && page.tabs.length > 0
      ? page.tabs
      : [{ key: 's1-c0', scene: 1, categoryId: '0', name: 'Todas' }];
    this.rememberTabs(tabs);
    return {
      tabs: this.tabSummaries(),
      collections: page.collections,
      cursor: page.cursor,
      hasMore: page.hasMore,
    };
  }

  async catalog({ tabKey, cursor = '0', count = 20 } = {}) {
    await this.loadTabMetadata();
    const tab = this.tabs.get(tabKey);
    if (!tab) {
      throw new ServiceError('Categoria não encontrada no PineDrama.', { retryable: false });
    }
    const page = await this.client.catalog({
      scene: tab.scene,
      categoryId: tab.categoryId,
      cursor: String(cursor ?? '0'),
      count,
    });
    return {
      tabs: this.tabSummaries(),
      collections: page.collections,
      cursor: page.cursor,
      hasMore: page.hasMore,
    };
  }

  async search({ keyword, cursor = '0', count = 20 } = {}) {
    const page = await this.client.search({
      keyword: String(keyword || ''),
      cursor: String(cursor ?? '0'),
      count,
    });
    return {
      collections: page.collections,
      cursor: page.cursor,
      hasMore: page.hasMore,
    };
  }

  async collectionFeed({ collectionId, force = false } = {}) {
    const data = await this.client.collectionFeed(collectionId, { force });
    return {
      collectionId: data.collectionId,
      totalEpisodes: data.totalEpisodes,
      episodes: data.episodes.map((episode) => ({
        ...episode,
        id: String(episode.videoId || episode.seq),
        mimeType: 'video/mp4',
      })),
    };
  }
}

module.exports = { PineDramaService };
