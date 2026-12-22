'use strict';

const { PineDramaService } = require('./pinedrama-service');

const SERVICE_DEFINITIONS = [
  {
    id: 'pinedrama',
    name: 'PineDrama',
    icon: 'pinedrama.png',
    accent: '#5ee7b9',
    tagline: 'Novelas curtas',
    create: (options) => new PineDramaService(options),
  },
];

function createServiceAdapters(logger, options = {}) {
  const adapters = new Map();
  for (const definition of SERVICE_DEFINITIONS) {
    try {
      const adapter = definition.create(options);
      if (typeof logger === 'function') adapter.logger = logger;
      adapters.set(definition.id, adapter);
    } catch (error) {
      if (typeof logger === 'function') logger(`Falha ao iniciar o serviço ${definition.name}`, error.message);
    }
  }
  return adapters;
}

module.exports = { SERVICE_DEFINITIONS, createServiceAdapters };
