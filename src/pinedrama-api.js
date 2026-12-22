'use strict';

const protodec = require('./protodec');

const BASE_URL = 'https://api.tiktokv.com';
const CENTER_PATH = '/tiktok/md/mini_drama_center/v1/';
const SEARCH_PATH = '/tiktok/md/collection/search/v1/';
const FEED_PATH = '/tiktok/md/collection/video/v1/';

// Parâmetros comuns que o app gratuito do PineDrama envia. Esses endpoints
// públicos de catálogo não exigem login nem assinatura.
const COMMON_PARAMS = Object.freeze({
  aid: '845221',
  device_platform: 'android',
  os: 'android',
  version_code: '2024801050',
  version_name: '48.1.5',
  channel: 'googleplay',
  app_name: 'trill',
  device_id: '7000000000000000000',
  iid: '7000000000000000000',
  device_type: 'SM-S918B',
  ac: 'wifi',
  // Catálogo em português do Brasil. O servidor localiza títulos, categorias
  // e, quando disponível, a mídia do episódio.
  region: 'BR',
  language: 'pt',
  app_language: 'pt',
  locale: 'pt_BR',
  carrier_region: 'BR',
});

const ALLOWED_MEDIA_HOSTS = [
  'tiktokcdn.com',
  'tiktokcdn-us.com',
  'tiktokv.com',
  'tiktokv.us',
  'ttwstatic.com',
  'ibytedtos.com',
];

const ALLOWED_IMAGE_HOSTS = [
  'tiktokcdn.com',
  'tiktokcdn-us.com',
  'tiktokv.com',
  'tiktokv.us',
  'ttwstatic.com',
  'ibytedtos.com',
  'byteimg.com',
];

class PineDramaError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'PineDramaError';
    this.code = options.code || 'PINEDRAMA_ERROR';
    this.retryable = options.retryable !== false;
    this.status = options.status;
    if (options.cause) this.cause = options.cause;
  }
}

function hostAllowed(hostname, suffixes) {
  const host = String(hostname || '').toLowerCase();
  return suffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

function cleanRemoteUrl(raw, kind = 'media') {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 5000 || /[\u0000-\u001f\u007f\s]/.test(value)) return null;
  let url;
  try {
    url = new URL(value);
  } catch (_) {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const suffixes = kind === 'image' ? ALLOWED_IMAGE_HOSTS : ALLOWED_MEDIA_HOSTS;
  if (!hostAllowed(url.hostname, suffixes)) return null;
  return url.toString();
}

function cleanMediaUrls(list) {
  if (!Array.isArray(list)) return [];
  const valid = [];
  for (const raw of list) {
    const url = cleanRemoteUrl(raw, 'media');
    if (url && !valid.includes(url)) valid.push(url);
  }
  // Prefere CDN direta do TikTok; mantém os redirecionadores como reserva.
  const direct = valid.filter((url) => /tiktokcdn/i.test(new URL(url).hostname));
  const rest = valid.filter((url) => !direct.includes(url));
  return [...direct, ...rest].slice(0, 8);
}

function cleanImageUrl(raw) {
  return cleanRemoteUrl(raw, 'image');
}

function decodeHtmlEntities(text) {
  const named = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
  };
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
    const key = entity.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(named, key)) return named[key];
    if (key.startsWith('#x')) {
      const code = Number.parseInt(key.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (key.startsWith('#')) {
      const code = Number.parseInt(key.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return match;
  });
}

function cleanText(value, maxLength = 320) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  // Remove marcação de busca (<em>...</em>) e tags em geral antes de decodificar
  // entidades, para que nada seja interpretado como HTML no renderer.
  text = text.replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
  text = decodeHtmlEntities(text);
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > maxLength) text = `${text.slice(0, maxLength - 1).trimEnd()}…`;
  return text;
}

function toDigits(value) {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.trunc(value));
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return value.trim();
  return '';
}

function toFiniteInt(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : fallback;
}

function normalizeCategoryList(collection) {
  const result = [];
  if (Array.isArray(collection.theme_tag_list)) {
    for (const tag of collection.theme_tag_list) {
      const name = cleanText(tag && tag.name, 60);
      if (name && !result.includes(name)) result.push(name);
    }
  }
  if (result.length === 0 && typeof collection.categories === 'string') {
    for (const part of collection.categories.split(',')) {
      const name = cleanText(part, 60);
      if (name && !result.includes(name)) result.push(name);
    }
  }
  return result.slice(0, 5);
}

function normalizeCover(collection) {
  const cover = collection && collection.cover;
  if (!cover || !Array.isArray(cover.url_list)) return null;
  for (const raw of cover.url_list) {
    const url = cleanImageUrl(raw);
    if (url) return url;
  }
  return null;
}

function normalizeCollection(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = toDigits(raw.collection_id_str || raw.collection_id);
  if (!id || id.length > 30) return null;
  const title = cleanText(raw.title, 220);
  if (!title) return null;
  return {
    id,
    title,
    categories: normalizeCategoryList(raw),
    coverUrl: normalizeCover(raw),
    numVideos: Math.max(0, toFiniteInt(raw.num_videos, 0)),
    watchedCount: Math.max(0, toFiniteInt(raw.num_watched, 0)),
    isLimitedFree: Boolean(raw.is_limited_free),
    labelNew: Boolean(raw.label_new),
    labelHot: Boolean(raw.label_hot),
    badgeType: toFiniteInt(raw.badge_type, 0),
  };
}

function normalizeCollections(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];
  for (const raw of list) {
    const item = normalizeCollection(raw);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

function normalizeScenes(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const scene = toFiniteInt(raw.scene, 0);
    const categoryId = toDigits(raw.category_id) || '0';
    const name = cleanText(raw.name, 80);
    if (scene < 1 || scene > 8 || !name) continue;
    const key = `s${scene}-c${categoryId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ key, scene, categoryId, name });
  }
  return result;
}

function commonQuery(params = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...COMMON_PARAMS, ...params })) {
    if (value === undefined || value === null) continue;
    query.set(key, String(value));
  }
  return query;
}

function apiErrorMessage(data) {
  if (data && typeof data === 'object') {
    const status = data.status_code;
    const message = data.status_msg || data.message;
    if (status !== undefined && status !== 0) {
      return cleanText(message, 160) || `O PineDrama respondeu com o código ${status}.`;
    }
  }
  return '';
}

async function fetchJson(path, params, options = {}) {
  const query = commonQuery(params);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 30000);
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}?${query.toString()}`, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'accept-language': 'pt-BR,pt;q=0.9',
      },
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new PineDramaError('O PineDrama demorou para responder. Tente novamente.', {
        code: 'TIMEOUT',
        cause: error,
      });
    }
    throw new PineDramaError('Não foi possível conectar ao PineDrama. Verifique sua internet e tente novamente.', {
      code: 'NETWORK',
      cause: error,
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new PineDramaError(
      `O PineDrama retornou um erro (HTTP ${response.status}). Tente novamente em instantes.`,
      { code: 'HTTP_ERROR', status: response.status },
    );
  }

  let text;
  try {
    text = await response.text();
  } catch (error) {
    throw new PineDramaError('A conexão foi interrompida ao receber a resposta.', {
      code: 'READ_ERROR',
      cause: error,
    });
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new PineDramaError('O PineDrama enviou uma resposta inesperada.', {
      code: 'INVALID_JSON',
      cause: error,
    });
  }

  if (data && typeof data === 'object' && data.status_code !== undefined && data.status_code !== 0) {
    throw new PineDramaError(apiErrorMessage(data) || 'O PineDrama não aceitou a consulta.', {
      code: 'API_ERROR',
      status: data.status_code,
    });
  }

  return data;
}

async function fetchProtobuf(path, params, options = {}) {
  const query = commonQuery(params);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 45000);
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}?${query.toString()}`, {
      method: 'GET',
      headers: {
        accept: 'application/x-protobuf',
        'accept-language': 'pt-BR,pt;q=0.9',
      },
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new PineDramaError('O PineDrama demorou para responder. Tente novamente.', {
        code: 'TIMEOUT',
        cause: error,
      });
    }
    throw new PineDramaError('Não foi possível conectar ao PineDrama. Verifique sua internet e tente novamente.', {
      code: 'NETWORK',
      cause: error,
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new PineDramaError(
      `O PineDrama retornou um erro (HTTP ${response.status}). Tente novamente em instantes.`,
      { code: 'HTTP_ERROR', status: response.status },
    );
  }

  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length === 0) {
    throw new PineDramaError('O PineDrama não devolveu os episódios desta novela.', {
      code: 'EMPTY_FEED',
    });
  }
  return bytes;
}

function nextCursor(scene, requestedCursor, rawCursor, receivedCount, requestedCount = receivedCount) {
  const requested = requestedCursor === undefined || requestedCursor === null ? '0' : String(requestedCursor);
  const raw = rawCursor === undefined || rawCursor === null ? '' : String(rawCursor);
  const increment = requestedCount > 0 ? requestedCount : receivedCount > 0 ? receivedCount : 20;

  // A aba "Todas" devolve o cursor numérico atual; o próximo é o deslocamento.
  if (scene === 1) {
    const base = /^\d+$/.test(requested) ? Number(requested) : 0;
    return String(base + increment);
  }

  // Populares e categorias usam cursores opacos que precisam ser reutilizados.
  if (raw && raw !== requested) return raw;

  // Fallback para o caso em que o servidor devolve o mesmo cursor numérico.
  if (/^\d+$/.test(requested)) return String(Number(requested) + increment);
  return null;
}

function normalizeEpisode(raw, fallbackSeq) {
  if (!raw || !raw.awemeId) return null;
  const playUrls = cleanMediaUrls(raw.playUrls);
  if (playUrls.length === 0) return null;
  const coverUrl = (raw.coverUrls || []).map(cleanImageUrl).find(Boolean) || null;
  const seq = Number.isFinite(raw.seqId) && raw.seqId > 0 ? raw.seqId : fallbackSeq;
  return {
    seq,
    videoId: toDigits(raw.awemeId) || String(raw.awemeId),
    desc: cleanText(raw.desc, 240),
    playUrls,
    coverUrl,
    width: Math.max(0, toFiniteInt(raw.width, 0)),
    height: Math.max(0, toFiniteInt(raw.height, 0)),
    durationMs: Math.max(0, toFiniteInt(raw.durationMs, 0)),
    isIntro: Boolean(raw.isIntro),
  };
}

function sortAndDedupeEpisodes(episodes) {
  const map = new Map();
  for (const episode of episodes) {
    if (!episode) continue;
    const existing = map.get(episode.seq);
    if (!existing) map.set(episode.seq, episode);
  }
  return [...map.values()].sort((a, b) => a.seq - b.seq);
}

class PineDramaClient {
  constructor(options = {}) {
    this.feedCache = new Map();
    this.feedCacheTtlMs = options.feedCacheTtlMs ?? 5 * 60 * 1000;
  }

  async catalog({ scene = 1, categoryId = '0', cursor = '0', count = 20 } = {}) {
    const safeScene = Math.min(8, Math.max(1, toFiniteInt(scene, 1)));
    const safeCategory = toDigits(categoryId) || '0';
    const safeCount = Math.min(50, Math.max(1, toFiniteInt(count, 20)));
    const safeCursor = String(cursor === undefined || cursor === null ? '0' : cursor);
    const data = await fetchJson(CENTER_PATH, {
      scene: String(safeScene),
      category_id: safeCategory,
      cursor: safeCursor,
      count: String(safeCount),
    });
    const collections = normalizeCollections(data.collections);
    const hasRawMore = data.has_more === true || data.has_more === 1 || data.has_more === '1' || data.has_more === 'true';
    const next = nextCursor(safeScene, safeCursor, data.cursor, collections.length, safeCount);
    return {
      tabs: normalizeScenes(data.scenes),
      currentScene: data.current_scene && {
        scene: toFiniteInt(data.current_scene.scene, safeScene),
        categoryId: toDigits(data.current_scene.category_id) || safeCategory,
        name: cleanText(data.current_scene.name, 80),
      },
      collections,
      cursor: next,
      hasMore: hasRawMore && collections.length > 0 && next !== null,
    };
  }

  async search({ keyword = '', cursor = '0', count = 20 } = {}) {
    const cleanKeyword = cleanText(keyword, 80).slice(0, 80);
    if (!cleanKeyword) {
      return { keyword: '', collections: [], cursor: null, hasMore: false };
    }
    const safeCount = Math.min(50, Math.max(1, toFiniteInt(count, 20)));
    const requestedCursor = String(cursor === undefined || cursor === null ? '0' : cursor);
    const data = await fetchJson(SEARCH_PATH, {
      keyword: cleanKeyword,
      cursor: requestedCursor,
      count: String(safeCount),
    });
    const collections = normalizeCollections(data.collections);
    const hasRawMore = data.has_more === true || data.has_more === 1 || data.has_more === '1' || data.has_more === 'true';
    const next = nextCursor(0, requestedCursor, data.cursor, collections.length, safeCount);
    return {
      keyword: cleanKeyword,
      collections,
      cursor: next,
      hasMore: hasRawMore && collections.length > 0 && next !== null,
    };
  }

  async collectionFeed(collectionId, options = {}) {
    const id = toDigits(collectionId);
    if (!id || id.length > 30) {
      throw new PineDramaError('Identificador de novela inválido.', { code: 'INVALID_ID', retryable: false });
    }

    if (!options.force) {
      const cached = this.feedCache.get(id);
      if (cached && Date.now() - cached.fetchedAt < this.feedCacheTtlMs) {
        return cached.data;
      }
    }

    const all = new Map();
    let totalEpisodes = 0;
    let pages = 0;
    let lastSeq = 0;
    let hadItems = false;

    while (pages < 20) {
      const params = {
        collection_id: id,
        query_type: pages === 0 ? 'continue' : 'seq_id',
        direction: '1',
        count: '100',
        query_scene: 'mini_drama_container',
      };
      if (pages > 0) params.current_seq_id = String(lastSeq);

      const bytes = await fetchProtobuf(FEED_PATH, params);
      let feed;
      try {
        feed = protodec.extractFeed(bytes);
      } catch (error) {
        throw new PineDramaError(
          cleanText(error && error.message, 180) || 'Não foi possível interpretar os episódios desta novela.',
          { code: 'INVALID_FEED', cause: error },
        );
      }

      if (feed.numVideos > 0) totalEpisodes = Math.max(totalEpisodes, feed.numVideos);
      const normalizedItems = [];
      for (let index = 0; index < feed.items.length; index += 1) {
        const episode = normalizeEpisode(feed.items[index], lastSeq + index + 1);
        if (!episode || episode.isIntro) continue;
        normalizedItems.push(episode);
      }

      let added = 0;
      for (const episode of normalizedItems) {
        if (!all.has(episode.seq)) {
          all.set(episode.seq, episode);
          added += 1;
        }
        lastSeq = Math.max(lastSeq, episode.seq);
        hadItems = true;
      }

      pages += 1;
      const target = totalEpisodes > 0 ? totalEpisodes : Infinity;
      if (all.size >= target || added === 0) break;
      // Sem total conhecido só continua se a página veio cheia.
      if (totalEpisodes === 0 && normalizedItems.length < 100) break;
      if (pages >= 20) break;
    }

    if (!hadItems) {
      throw new PineDramaError('Esta novela não tem episódios disponíveis no momento.', {
        code: 'NO_EPISODES',
      });
    }

    const episodes = sortAndDedupeEpisodes([...all.values()]);
    if (episodes.length === 0) {
      throw new PineDramaError('Esta novela não tem episódios disponíveis no momento.', {
        code: 'NO_EPISODES',
      });
    }

    const data = {
      collectionId: id,
      episodes,
      totalEpisodes: totalEpisodes || episodes.length,
      fetchedAt: Date.now(),
    };

    this.feedCache.set(id, { fetchedAt: data.fetchedAt, data });
    if (this.feedCache.size > 12) {
      const oldestKey = this.feedCache.keys().next().value;
      this.feedCache.delete(oldestKey);
    }
    return data;
  }
}

module.exports = {
  PineDramaClient,
  PineDramaError,
  cleanText,
  cleanRemoteUrl,
  cleanMediaUrls,
  cleanImageUrl,
  BASE_URL,
  COMMON_PARAMS,
};
