'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { cleanText } = require('./pinedrama-api');

const MAX_ENTRIES = 200;

function clampNumber(value, min, max, fallback = 0) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function normalizeCategoryList(list) {
  if (!Array.isArray(list)) return [];
  const result = [];
  for (const raw of list) {
    const name = cleanText(raw, 60);
    if (name && !result.includes(name)) result.push(name);
    if (result.length >= 5) break;
  }
  return result;
}

function cleanCoverUrl(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > 2000 || /[\u0000-\u001f\u007f\s]/.test(text)) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:') return null;
    return url.toString();
  } catch (_) {
    return null;
  }
}

function keyFor(serviceId, id) {
  return `${serviceId}:${id}`;
}

class ProgressStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.backupPath = `${filePath}.bak`;
    // Só vira true quando o arquivo principal é sabidamente válido; evita
    // substituir um backup bom por um arquivo corrompido.
    this.primaryValid = false;
    this.loaded = false;
    this.loadPromise = null;
    this.state = { collections: {} };
    this.saveChain = Promise.resolve();
  }

  async load() {
    if (this.loaded) return this.list();
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = (async () => {
      try {
        this.state = { collections: await this.readCollections(this.filePath) };
        this.primaryValid = true;
      } catch (error) {
        if (error && error.code !== 'ENOENT') {
          // Arquivo corrompido ou ilegível: guarda uma cópia e recupera o backup.
          // Sem backup, começa vazio em vez de impedir o app de abrir.
          await fs.promises.copyFile(this.filePath, `${this.filePath}.corrompido`).catch(() => {});
          const collections = await this.readCollections(this.backupPath).catch(() => ({}));
          this.state = { collections };
        }
      }
      this.loaded = true;
      return this.list();
    })();
    return this.loadPromise;
  }

  async readCollections(filePath) {
    const parsed = JSON.parse(await fs.promises.readFile(filePath, 'utf8'));
    if (!parsed || !parsed.collections || typeof parsed.collections !== 'object') {
      throw new Error('Arquivo de progresso inválido.');
    }
    const collections = {};
    for (const [mapKey, value] of Object.entries(parsed.collections)) {
      const fallback = mapKey.includes(':') ? mapKey.split(':', 2) : ['pinedrama', mapKey];
      const record = this.normalizeRecord({
        ...value,
        serviceId: value && value.serviceId ? value.serviceId : fallback[0],
        id: value && value.id ? value.id : fallback[1],
      }, { preserveTime: true });
      if (record) collections[keyFor(record.serviceId, record.id)] = record;
    }
    return collections;
  }

  list() {
    return Object.values(this.state.collections).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  normalizeRecord(input, options = {}) {
    if (!input || typeof input !== 'object') return null;
    const serviceId = String(input.serviceId || 'pinedrama').trim();
    if (!/^[a-z0-9_-]{1,30}$/.test(serviceId)) return null;
    const id = String(input.id || input.collectionId || '').trim();
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return null;
    const title = cleanText(input.title, 220);
    const lastEpisodeSeq = clampNumber(input.lastEpisodeSeq, 0, 100000, 0);
    const lastTime = clampNumber(input.lastTime, 0, 24 * 60 * 60, 0);
    const lastDuration = clampNumber(input.lastDuration, 0, 24 * 60 * 60, 0);
    const numVideos = clampNumber(input.numVideos, 0, 100000, 0);
    const updatedAt = options.preserveTime
      ? clampNumber(input.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0)
      : Date.now();
    return {
      serviceId,
      id,
      title,
      categories: normalizeCategoryList(input.categories),
      coverUrl: cleanCoverUrl(input.coverUrl),
      numVideos,
      lastEpisodeSeq,
      lastTime,
      lastDuration,
      updatedAt,
    };
  }

  async save(input) {
    await this.load();
    const record = this.normalizeRecord(input, { preserveTime: false });
    if (!record) throw new Error('Progresso inválido.');

    const mapKey = keyFor(record.serviceId, record.id);
    const previous = this.state.collections[mapKey] || null;
    const merged = {
      ...record,
      title: record.title || (previous && previous.title) || '',
      categories: record.categories.length > 0 ? record.categories : (previous && previous.categories) || [],
      coverUrl: record.coverUrl || (previous && previous.coverUrl) || null,
      numVideos: record.numVideos > 0 ? record.numVideos : (previous && previous.numVideos) || 0,
    };

    this.state.collections[mapKey] = merged;
    const entries = Object.values(this.state.collections).sort((a, b) => b.updatedAt - a.updatedAt);
    if (entries.length > MAX_ENTRIES) {
      this.state.collections = Object.fromEntries(
        entries.slice(0, MAX_ENTRIES).map((entry) => [keyFor(entry.serviceId, entry.id), entry]),
      );
    }

    await this.persist();
    return this.list();
  }

  async importRecords(records) {
    await this.load();
    let changed = false;
    for (const raw of Array.isArray(records) ? records : []) {
      if (!raw || typeof raw !== 'object') continue;
      const record = this.normalizeRecord(
        { ...raw, serviceId: raw.serviceId || 'pinedrama' },
        { preserveTime: true },
      );
      if (!record) continue;
      const mapKey = keyFor(record.serviceId, record.id);
      if (!this.state.collections[mapKey]) {
        this.state.collections[mapKey] = record;
        changed = true;
      }
    }
    if (!changed) return this.list();
    const entries = Object.values(this.state.collections).sort((a, b) => b.updatedAt - a.updatedAt);
    if (entries.length > MAX_ENTRIES) {
      this.state.collections = Object.fromEntries(
        entries.slice(0, MAX_ENTRIES).map((entry) => [keyFor(entry.serviceId, entry.id), entry]),
      );
    }
    await this.persist();
    return this.list();
  }

  async persist() {
    const payload = JSON.stringify({ version: 2, collections: this.state.collections }, null, 2);
    this.saveChain = this.saveChain.then(async () => {
      await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
      const tempPath = `${this.filePath}.tmp`;
      await fs.promises.writeFile(tempPath, payload, 'utf8');
      if (this.primaryValid) {
        await fs.promises.copyFile(this.filePath, this.backupPath).catch(() => {});
      }
      this.primaryValid = false;
      try {
        await fs.promises.rename(tempPath, this.filePath);
      } catch (error) {
        // No Windows, renomear por cima de um arquivo existente pode falhar.
        await fs.promises.writeFile(this.filePath, payload, 'utf8');
        await fs.promises.rm(tempPath, { force: true });
      }
      this.primaryValid = true;
    }).catch(() => {
      // Falha de persistência não deve interromper a reprodução.
    });
    await this.saveChain;
  }
}

module.exports = { ProgressStore };
