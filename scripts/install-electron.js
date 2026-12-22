'use strict';

// O pacote electron 45+ não traz mais um postinstall próprio. Este script
// garante que o binário do Electron seja baixado durante "npm install".
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const installer = path.join(__dirname, '..', 'node_modules', 'electron', 'install.js');
if (!fs.existsSync(installer)) {
  console.log('[install-electron] Electron não está instalado; nada a baixar.');
  process.exit(0);
}

const result = spawnSync(process.execPath, [installer], { stdio: 'inherit' });
process.exit(result.status ?? 1);
