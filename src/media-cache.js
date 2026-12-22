'use strict';

// Caches upcoming episode videos on disk and serves them back to the renderer
// through a loopback HTTP server with byte-range support. The next episode is
// fully downloaded while the current one plays, so switching episodes does not
// have to wait for the network.

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const INDEX_VERSION = 1;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function extensionFor(contentType) {
  const type = String(contentType || '').toLowerCase();
  if (type.includes('webm')) return '.webm';
  if (type.includes('matroska')) return '.mkv';
  if (type.includes('quicktime')) return '.mov';
  if (type.includes('mp4')) return '.mp4';
  return '.mp4';
}

class MediaCache {
  constructor(options = {}) {
    if (!options.directory) throw new Error('MediaCache precisa de um diretório.');
    this.directory = options.directory;
    this.filesDirectory = path.join(this.directory, 'files');
    this.indexPath = path.join(this.directory, 'index.json');
    this.maxBytes = options.maxBytes || 3 * 1024 * 1024 * 1024;
    this.maxFileBytes = options.maxFileBytes || 512 * 1024 * 1024;
    this.logger = typeof options.logger === 'function' ? options.logger : () => {};

    this.entries = new Map();
    this.inFlight = new Map();
    this.activeKeys = new Map();
    this.totalBytes = 0;

    this.started = false;
    this.startPromise = null;
    this.server = null;
    this.baseUrl = null;
    this.saveTimer = null;
    this.saveChain = Promise.resolve();
  }

  keyFor(serviceId, episodeId) {
    return sha256(`${String(serviceId)}\u0000${String(episodeId)}`);
  }

  localUrlFor(key) {
    if (!this.baseUrl) return null;
    return `${this.baseUrl}/media/${key}`;
  }

  async start() {
    if (this.started) return this;
    if (this.startPromise) {
      await this.startPromise;
      return this;
    }
    this.startPromise = (async () => {
      await fsp.mkdir(this.filesDirectory, { recursive: true });
      await this.loadIndex();
      await this.startServer();
      this.started = true;
    })();
    try {
      await this.startPromise;
    } finally {
      this.startPromise = null;
    }
    return this;
  }

  async loadIndex() {
    let parsed = null;
    try {
      parsed = JSON.parse(await fsp.readFile(this.indexPath, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.logger('media-cache: índice inválido, começando vazio', error.message);
      }
    }
    const entries = parsed && parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {};
    for (const [key, entry] of Object.entries(entries)) {
      if (!/^[a-f0-9]{64}$/.test(key) || !entry || !entry.fileName) continue;
      const filePath = path.join(this.filesDirectory, path.basename(entry.fileName));
      try {
        const stat = await fsp.stat(filePath);
        if (!stat.isFile() || stat.size <= 0) continue;
        this.entries.set(key, {
          key,
          serviceId: String(entry.serviceId || ''),
          episodeId: String(entry.episodeId || ''),
          fileName: path.basename(entry.fileName),
          size: stat.size,
          contentType: String(entry.contentType || 'video/mp4'),
          createdAt: Number(entry.createdAt) || Date.now(),
          lastAccess: Number(entry.lastAccess) || Date.now(),
        });
        this.totalBytes += stat.size;
      } catch (_) {
        // Arquivo sumiu; a entrada será descartada.
      }
    }
    await this.removeOrphanFiles();
  }

  async removeOrphanFiles() {
    let names = [];
    try {
      names = await fsp.readdir(this.filesDirectory);
    } catch (_) {
      return;
    }
    const referenced = new Set([...this.entries.values()].map((entry) => entry.fileName));
    for (const name of names) {
      if (referenced.has(name)) continue;
      if (!/^[a-f0-9]{64}\.(mp4|webm|mkv|mov)$/.test(name) && !/\.part$/.test(name)) continue;
      try {
        await fsp.rm(path.join(this.filesDirectory, name), { force: true });
      } catch (_) {
        // ignore
      }
    }
  }

  async startServer() {
    if (this.server) return;
    this.server = http.createServer((request, response) => {
      this.handleHttpRequest(request, response).catch((error) => {
        this.logger('media-cache: erro HTTP', error && error.message ? error.message : String(error));
        try {
          if (!response.headersSent) {
            response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            response.end('Erro interno de cache.');
          } else {
            response.destroy();
          }
        } catch (_) {
          // ignore
        }
      });
    });
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = this.server.address();
    this.baseUrl = `http://127.0.0.1:${address.port}`;
  }

  async handleHttpRequest(request, response) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' });
      response.end();
      return;
    }
    let parsed;
    try {
      parsed = new URL(request.url, 'http://127.0.0.1');
    } catch (_) {
      response.writeHead(400);
      response.end();
      return;
    }
    const match = /^\/media\/([a-f0-9]{64})$/.exec(parsed.pathname);
    if (!match) {
      response.writeHead(404);
      response.end();
      return;
    }
    const key = match[1];
    const entry = this.entries.get(key);
    if (!entry) {
      response.writeHead(404);
      response.end();
      return;
    }
    const filePath = path.join(this.filesDirectory, entry.fileName);
    let stat;
    try {
      stat = await fsp.stat(filePath);
    } catch (_) {
      this.removeEntry(key);
      response.writeHead(404);
      response.end();
      return;
    }
    if (!stat.isFile() || stat.size <= 0) {
      response.writeHead(404);
      response.end();
      return;
    }

    let start = 0;
    let end = stat.size - 1;
    let status = 200;
    const rangeHeader = request.headers.range;
    if (rangeHeader) {
      const rangeMatch = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
      if (!rangeMatch || (rangeMatch[1] === '' && rangeMatch[2] === '')) {
        response.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        response.end();
        return;
      }
      if (rangeMatch[1] === '') {
        const suffix = Number(rangeMatch[2]);
        if (!Number.isFinite(suffix) || suffix <= 0) {
          response.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
          response.end();
          return;
        }
        start = Math.max(0, stat.size - suffix);
      } else {
        start = Number(rangeMatch[1]);
        if (rangeMatch[2] !== '') end = Number(rangeMatch[2]);
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
        response.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        response.end();
        return;
      }
      if (end >= stat.size) end = stat.size - 1;
      status = 206;
    }

    const headers = {
      'Content-Type': entry.contentType || 'video/mp4',
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Content-Disposition': 'inline',
    };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    response.writeHead(status, headers);
    if (request.method === 'HEAD') {
      response.end();
      return;
    }

    entry.lastAccess = Date.now();
    this.scheduleSaveIndex();

    const active = (this.activeKeys.get(key) || 0) + 1;
    this.activeKeys.set(key, active);
    const release = () => {
      const count = (this.activeKeys.get(key) || 1) - 1;
      if (count <= 0) this.activeKeys.delete(key);
      else this.activeKeys.set(key, count);
    };

    const stream = fs.createReadStream(filePath, { start, end });
    try {
      await pipeline(stream, response);
    } catch (_) {
      // O cliente pode ter cancelado a busca (seek) ou fechado o player.
    } finally {
      release();
    }
  }

  removeEntry(key) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - entry.size);
    this.scheduleSaveIndex();
  }

  entryStatus(entry) {
    if (!entry || !this.baseUrl) return null;
    return {
      ready: true,
      localUrl: this.localUrlFor(entry.key),
      size: entry.size,
      contentType: entry.contentType,
      serviceId: entry.serviceId,
      episodeId: entry.episodeId,
    };
  }

  async probe(serviceId, episodeId) {
    if (!this.started || !this.baseUrl) return { ready: false };
    const key = this.keyFor(serviceId, episodeId);
    const entry = this.entries.get(key);
    if (!entry) return { ready: false };
    const filePath = path.join(this.filesDirectory, entry.fileName);
    try {
      const stat = await fsp.stat(filePath);
      if (!stat.isFile() || stat.size <= 0) {
        this.removeEntryByFile(key);
        return { ready: false };
      }
      entry.lastAccess = Date.now();
      this.scheduleSaveIndex();
      return this.entryStatus(entry);
    } catch (_) {
      this.removeEntryByFile(key);
      return { ready: false };
    }
  }

  removeEntryByFile(key) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - entry.size);
    this.scheduleSaveIndex();
  }

  async prefetch({ serviceId, episodeId, urls, headers, contentType } = {}) {
    if (!this.started || !this.baseUrl) {
      throw new Error('O cache local de vídeo não está disponível.');
    }
    if (!serviceId || !episodeId) throw new Error('Identificação de episódio inválida para o cache.');
    const sourceUrls = Array.isArray(urls) ? urls.filter((item) => typeof item === 'string' && item) : [];
    if (sourceUrls.length === 0) throw new Error('Episódio sem URL para pré-carregar.');
    const key = this.keyFor(serviceId, episodeId);
    const existing = this.entries.get(key);
    if (existing) {
      try {
        const stat = await fsp.stat(path.join(this.filesDirectory, existing.fileName));
        if (stat.isFile() && stat.size > 0) {
          existing.lastAccess = Date.now();
          this.scheduleSaveIndex();
          return this.entryStatus(existing);
        }
      } catch (_) {
        this.removeEntryByFile(key);
      }
    }
    if (this.inFlight.has(key)) return this.inFlight.get(key);

    const promise = (async () => {
      let lastError = null;
      for (const url of sourceUrls) {
        let tempPath = null;
        try {
          const result = await this.downloadOne({
            key,
            serviceId,
            episodeId,
            url,
            headers: headers || {},
            contentTypeHint: contentType || null,
          });
          tempPath = null;
          // Garante que o índice em disco liste o arquivo antes de avisar o player.
          await this.saveIndex();
          return result;
        } catch (error) {
          lastError = error;
          if (tempPath) {
            try { await fsp.rm(tempPath, { force: true }); } catch (_) { /* ignore */ }
          }
        }
      }
      throw lastError || new Error('Não foi possível pré-carregar o episódio.');
    })();
    this.inFlight.set(key, promise);
    try {
      return await promise;
    } finally {
      this.inFlight.delete(key);
    }
  }

  async downloadOne({ key, serviceId, episodeId, url, headers, contentTypeHint }) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      throw new Error('URL de mídia inválida.');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Protocolo de mídia não suportado.');
    }
    const tempPath = path.join(this.filesDirectory, `${key}.part`);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15 * 60 * 1000);
    let response;
    try {
      response = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          accept: '*/*',
          'accept-encoding': 'identity',
          ...headers,
        },
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timeout);
      throw new Error(`Falha ao baixar a mídia: ${error.message}`);
    }
    try {
      if (!response.ok || !response.body) {
        throw new Error(`O servidor de mídia respondeu HTTP ${response.status}.`);
      }
      const responseType = String(response.headers.get('content-type') || '').toLowerCase();
      if (responseType.includes('text/html') || responseType.includes('application/json')) {
        throw new Error('O servidor de mídia não retornou um vídeo.');
      }
      const contentType = contentTypeHint || responseType || 'video/mp4';
      const knownLength = Number(response.headers.get('content-length') || 0);
      if (knownLength && knownLength > this.maxFileBytes) {
        throw new Error('O arquivo de vídeo é maior que o limite do cache.');
      }
      let bytes = 0;
      // Dentro do transform, "this" é o próprio stream, não o MediaCache.
      const { maxFileBytes } = this;
      const limiter = new Transform({
        transform(chunk, _encoding, callback) {
          bytes += chunk.length;
          if (bytes > maxFileBytes) {
            callback(new Error('O arquivo de vídeo é maior que o limite do cache.'));
            return;
          }
          callback(null, chunk);
        },
      });
      await pipeline(
        Readable.fromWeb(response.body),
        limiter,
        fs.createWriteStream(tempPath, { flags: 'w' }),
      );
      if (knownLength && bytes !== knownLength) {
        throw new Error('O download do vídeo ficou incompleto.');
      }
      if (bytes <= 0) throw new Error('O arquivo de vídeo veio vazio.');
      const fileName = `${key}${extensionFor(contentType)}`;
      const finalPath = path.join(this.filesDirectory, fileName);
      await fsp.rename(tempPath, finalPath);
      const old = this.entries.get(key);
      if (old && old.fileName !== fileName) {
        try { await fsp.rm(path.join(this.filesDirectory, old.fileName), { force: true }); } catch (_) { /* ignore */ }
      }
      const now = Date.now();
      const entry = {
        key,
        serviceId: String(serviceId),
        episodeId: String(episodeId),
        fileName,
        size: bytes,
        contentType,
        createdAt: now,
        lastAccess: now,
      };
      if (old) this.totalBytes = Math.max(0, this.totalBytes - old.size);
      this.entries.set(key, entry);
      this.totalBytes += bytes;
      await this.evictIfNeeded();
      return this.entryStatus(entry);
    } finally {
      clearTimeout(timeout);
      try { await fsp.rm(tempPath, { force: true }); } catch (_) { /* ignore */ }
    }
  }

  async evictIfNeeded() {
    if (this.totalBytes <= this.maxBytes) return;
    const candidates = [...this.entries.values()]
      .filter((entry) => !this.activeKeys.has(entry.key) && !this.inFlight.has(entry.key))
      .sort((a, b) => a.lastAccess - b.lastAccess);
    for (const entry of candidates) {
      if (this.totalBytes <= this.maxBytes) break;
      try {
        await fsp.rm(path.join(this.filesDirectory, entry.fileName), { force: true });
        this.entries.delete(entry.key);
        this.totalBytes = Math.max(0, this.totalBytes - entry.size);
      } catch (_) {
        // Mantém a entrada; tenta novamente na próxima limpeza.
      }
    }
  }

  async invalidate(serviceId, episodeId) {
    const key = this.keyFor(serviceId, episodeId);
    const entry = this.entries.get(key);
    if (entry) {
      try { await fsp.rm(path.join(this.filesDirectory, entry.fileName), { force: true }); } catch (_) { /* ignore */ }
      this.entries.delete(key);
      this.totalBytes = Math.max(0, this.totalBytes - entry.size);
      this.scheduleSaveIndex(true);
    }
    return { ready: false };
  }

  scheduleSaveIndex(immediate = false) {
    if (this.saveTimer) {
      if (!immediate) return;
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const delay = immediate ? 20 : 800;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveIndex().catch((error) => this.logger('media-cache: falha ao salvar índice', error.message));
    }, delay);
  }

  async saveIndex() {
    const payload = {
      version: INDEX_VERSION,
      entries: Object.fromEntries([...this.entries.entries()].map(([key, entry]) => [key, {
        serviceId: entry.serviceId,
        episodeId: entry.episodeId,
        fileName: entry.fileName,
        size: entry.size,
        contentType: entry.contentType,
        createdAt: entry.createdAt,
        lastAccess: entry.lastAccess,
      }])),
    };
    this.saveChain = this.saveChain.then(async () => {
      await fsp.mkdir(this.directory, { recursive: true });
      const tempPath = `${this.indexPath}.tmp`;
      await fsp.writeFile(tempPath, JSON.stringify(payload, null, 2), 'utf8');
      try {
        await fsp.rename(tempPath, this.indexPath);
      } catch (_) {
        await fsp.writeFile(this.indexPath, JSON.stringify(payload, null, 2), 'utf8');
        await fsp.rm(tempPath, { force: true });
      }
    }).catch((error) => {
      this.logger('media-cache: falha ao salvar índice', error.message);
    });
    await this.saveChain;
  }

  getStats() {
    return {
      totalBytes: this.totalBytes,
      maxBytes: this.maxBytes,
      entries: this.entries.size,
      inFlight: this.inFlight.size,
      baseUrl: this.baseUrl,
    };
  }

  async close() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.saveIndex().catch(() => {});
    if (this.server) {
      await new Promise((resolve) => this.server.close(() => resolve()));
      this.server = null;
    }
    this.baseUrl = null;
    this.started = false;
  }
}

module.exports = { MediaCache };
