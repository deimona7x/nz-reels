'use strict';

const { PineDramaClient } = require('../src/pinedrama-api');

async function main() {
  const client = new PineDramaClient({ feedCacheTtlMs: 0 });

  const catalog = await client.catalog({ scene: 1, categoryId: '0', cursor: '0', count: 20 });
  console.log('catálogo:', catalog.collections.length, 'novelas,', catalog.tabs.length, 'categorias, próxima página:', catalog.hasMore);
  if (catalog.collections.length === 0) throw new Error('O catálogo veio vazio.');
  console.log('  primeira novela:', catalog.collections[0].title, `(${catalog.collections[0].numVideos} ep.)`);

  const search = await client.search({ keyword: 'amor', cursor: '0', count: 5 });
  console.log('busca "amor":', search.collections.length, 'resultados, próxima página:', search.hasMore);
  if (search.collections.length === 0) throw new Error('A busca não retornou resultados.');
  if (search.hasMore && search.cursor) {
    const nextSearch = await client.search({ keyword: 'amor', cursor: search.cursor, count: 5 });
    console.log('  segunda página da busca:', nextSearch.collections.length, 'resultados');
    if (nextSearch.collections.length === 0) throw new Error('A segunda página da busca veio vazia.');
  }

  for (const [label, scene, categoryId] of [
    ['Populares', 2, '101'],
    ['Família e ética', 3, '7628991193808163841'],
  ]) {
    const tab = await client.catalog({ scene, categoryId, cursor: '0', count: 20 });
    console.log(`aba "${label}":`, tab.collections.length, 'novelas, próxima página:', tab.hasMore);
    if (tab.collections.length === 0) throw new Error(`A aba ${label} veio vazia.`);
    if (tab.hasMore && tab.cursor) {
      const nextTab = await client.catalog({ scene, categoryId, cursor: tab.cursor, count: 20 });
      console.log(`  segunda página de "${label}":`, nextTab.collections.length, 'novelas');
      if (nextTab.collections.length === 0) throw new Error(`A segunda página da aba ${label} veio vazia.`);
    }
  }

  const collection = catalog.collections[0];
  const feed = await client.collectionFeed(collection.id, { force: true });
  console.log('episódios:', feed.episodes.length, '/', feed.totalEpisodes);
  if (feed.episodes.length === 0) throw new Error('A novela veio sem episódios.');

  const first = feed.episodes[0];
  console.log('  episódio 1:', first.videoId, `${first.width}x${first.height}`, `${Math.round(first.durationMs / 1000)}s`, first.playUrls.length, 'fontes');
  if (first.playUrls.length === 0) throw new Error('Episódio sem URL de vídeo.');
  if (first.width <= 0 || first.height <= 0) throw new Error('Episódio sem dimensões.');

  const response = await fetch(first.playUrls[0], {
    headers: { Range: 'bytes=0-4095' },
  });
  const contentType = response.headers.get('content-type') || '';
  const bytes = Buffer.from(await response.arrayBuffer());
  console.log('  vídeo:', response.status, contentType, bytes.length, 'bytes, magic', bytes.subarray(4, 12).toString('latin1'));
  if (response.status !== 206 && response.status !== 200) throw new Error(`URL de vídeo respondeu HTTP ${response.status}.`);
  if (!/^video\//i.test(contentType)) throw new Error(`Tipo de conteúdo inesperado para o vídeo: ${contentType}`);
  if (bytes.length === 0) throw new Error('O vídeo veio vazio.');

  if (first.coverUrl) {
    const cover = await fetch(first.coverUrl);
    console.log('  capa do episódio:', cover.status, cover.headers.get('content-type') || '');
  }

  console.log('OK');
}

main().catch((error) => {
  console.error('FALHA:', error && error.stack ? error.stack : error);
  process.exit(1);
});
