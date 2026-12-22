'use strict';

// Minimal protobuf wire decoder for the PineDrama/TikTok "collection/video"
// feed endpoint (application/x-protobuf). Only the fields needed by the player
// are interpreted; everything else is skipped.

const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_LENGTH_DELIMITED = 2;
const WIRE_FIXED32 = 5;

function readVarint(buffer, offset) {
  let value = 0n;
  let shift = 0n;
  let position = offset;
  while (position < buffer.length) {
    const byte = buffer[position++];
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value, offset: position };
    }
    shift += 7n;
    if (shift > 70n) {
      throw new Error('Varint inválido no protobuf.');
    }
  }
  throw new Error('Protobuf truncado.');
}

function toSafeNumber(value, fallback = 0) {
  if (typeof value === 'bigint') {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
      return fallback;
    }
    return Number(value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return fallback;
}

function decodeUtf8(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return '';
  try {
    return buffer.toString('utf8');
  } catch (_) {
    return '';
  }
}

function parseFields(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new TypeError('Buffer protobuf esperado.');
  }
  const fields = [];
  let offset = 0;
  while (offset < buffer.length) {
    const key = readVarint(buffer, offset);
    offset = key.offset;
    const fieldNumber = Number(key.value >> 3n);
    const wireType = Number(key.value & 7n);
    if (!Number.isSafeInteger(fieldNumber) || fieldNumber <= 0) {
      throw new Error('Campo protobuf inválido.');
    }
    if (wireType === WIRE_VARINT) {
      const result = readVarint(buffer, offset);
      offset = result.offset;
      fields.push({ field: fieldNumber, wire: wireType, value: result.value });
    } else if (wireType === WIRE_FIXED64) {
      if (offset + 8 > buffer.length) throw new Error('Protobuf truncado.');
      fields.push({ field: fieldNumber, wire: wireType, value: buffer.subarray(offset, offset + 8) });
      offset += 8;
    } else if (wireType === WIRE_LENGTH_DELIMITED) {
      const lengthResult = readVarint(buffer, offset);
      offset = lengthResult.offset;
      const length = toSafeNumber(lengthResult.value, -1);
      if (length < 0 || offset + length > buffer.length) {
        throw new Error('Bloco protobuf truncado.');
      }
      fields.push({ field: fieldNumber, wire: wireType, value: buffer.subarray(offset, offset + length) });
      offset += length;
    } else if (wireType === WIRE_FIXED32) {
      if (offset + 4 > buffer.length) throw new Error('Protobuf truncado.');
      fields.push({ field: fieldNumber, wire: wireType, value: buffer.subarray(offset, offset + 4) });
      offset += 4;
    } else {
      // Group wire types (3/4) never occur in this feed.
      throw new Error(`Tipo de campo protobuf não suportado: ${wireType}.`);
    }
  }
  return fields;
}

function first(fields, fieldNumber, wireType) {
  for (const item of fields) {
    if (item.field === fieldNumber && (wireType === undefined || item.wire === wireType)) {
      return item.value;
    }
  }
  return undefined;
}

function all(fields, fieldNumber, wireType) {
  const result = [];
  for (const item of fields) {
    if (item.field === fieldNumber && (wireType === undefined || item.wire === wireType)) {
      result.push(item.value);
    }
  }
  return result;
}

function messageFields(buffer) {
  try {
    return parseFields(buffer);
  } catch (_) {
    return null;
  }
}

function maybeMessage(fields, fieldNumber) {
  const value = first(fields, fieldNumber, WIRE_LENGTH_DELIMITED);
  return value ? messageFields(value) : null;
}

function extractUrls(urlFields) {
  if (!urlFields) return [];
  return all(urlFields, 2, WIRE_LENGTH_DELIMITED)
    .map(decodeUtf8)
    .filter((url) => typeof url === 'string' && url.length > 0);
}

function parsePaidVideoItem(buffer) {
  const item = messageFields(buffer);
  if (!item) return null;

  const awemeBuffer = first(item, 4, WIRE_LENGTH_DELIMITED);
  const aweme = awemeBuffer ? messageFields(awemeBuffer) : null;
  if (!aweme) return null;

  const awemeId = decodeUtf8(first(aweme, 1, WIRE_LENGTH_DELIMITED));
  const awemeDesc = decodeUtf8(first(aweme, 2, WIRE_LENGTH_DELIMITED));
  const video = maybeMessage(aweme, 7);
  if (!video) return null;

  const playAddr = maybeMessage(video, 1);
  const coverAddr = maybeMessage(video, 2);

  const seqId = toSafeNumber(first(item, 12, WIRE_VARINT), 0);
  const videoDurationMs = toSafeNumber(first(item, 11, WIRE_VARINT), 0)
    || toSafeNumber(first(video, 13, WIRE_VARINT), 0);
  const itemField1 = first(item, 1, WIRE_VARINT);
  const fallbackId = typeof itemField1 === 'bigint' ? itemField1.toString() : '';

  return {
    awemeId: awemeId || fallbackId,
    seqId,
    desc: awemeDesc,
    playUrls: extractUrls(playAddr),
    coverUrls: extractUrls(coverAddr),
    width: toSafeNumber(first(video, 4, WIRE_VARINT), 0),
    height: toSafeNumber(first(video, 3, WIRE_VARINT), 0),
    durationMs: videoDurationMs,
    isIntro: Boolean(toSafeNumber(first(item, 5, WIRE_VARINT), 0)),
    isCompleted: Boolean(toSafeNumber(first(item, 8, WIRE_VARINT), 0)),
  };
}

function extractFeed(buffer) {
  const root = parseFields(buffer);
  const statusCode = toSafeNumber(first(root, 1, WIRE_VARINT), 0);
  const statusMessage = decodeUtf8(first(root, 26, WIRE_LENGTH_DELIMITED));
  const numVideos = toSafeNumber(first(root, 6, WIRE_VARINT), 0);

  if (statusCode !== 0) {
    const error = new Error(statusMessage || 'O PineDrama não retornou o catálogo de episódios.');
    error.apiStatus = statusCode;
    throw error;
  }

  const items = [];
  for (const itemBuffer of all(root, 2, WIRE_LENGTH_DELIMITED)) {
    const item = parsePaidVideoItem(itemBuffer);
    if (item) items.push(item);
  }

  const pageInfoBuffer = first(root, 3, WIRE_LENGTH_DELIMITED);
  let hasMore = false;
  if (pageInfoBuffer) {
    const pageInfo = messageFields(pageInfoBuffer);
    if (pageInfo) hasMore = Boolean(toSafeNumber(first(pageInfo, 1, WIRE_VARINT), 0));
  }

  return {
    statusCode,
    numVideos,
    items,
    hasMore,
  };
}

module.exports = {
  parseFields,
  extractFeed,
  // exported for tests / other protobuf messages
  first,
  all,
  toSafeNumber,
  decodeUtf8,
  readVarint,
};
