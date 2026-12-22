'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld('nzreels', {
  services: () => invoke('nz:services'),
  initialCatalog: (payload) => invoke('nz:catalog-initial', payload || {}),
  catalog: (payload) => invoke('nz:catalog', payload || {}),
  search: (payload) => invoke('nz:search', payload || {}),
  collection: (payload) => invoke('nz:collection', payload || {}),
  progressList: () => invoke('nz:progress-list'),
  progressSave: (record) => invoke('nz:progress-save', record || {}),
  cacheStatus: (payload) => invoke('nz:cache-status', payload || {}),
  cachePrefetch: (payload) => invoke('nz:cache-prefetch', payload || {}),
  cacheInvalidate: (payload) => invoke('nz:cache-invalidate', payload || {}),
  cacheStats: () => invoke('nz:cache-stats'),
});
