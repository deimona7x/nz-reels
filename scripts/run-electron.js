'use strict';

// Inicia o Electron de forma confiável mesmo quando o ambiente define
// ELECTRON_RUN_AS_NODE=1 (nesse caso o binário do Electron viraria um Node
// comum e require('electron') deixaria de ser a API do app).
const path = require('node:path');
const { spawn } = require('node:child_process');

const electronBinary = require('electron');
const appDirectory = path.join(__dirname, '..');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBinary, [appDirectory, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env,
});

child.on('close', (code) => {
  process.exit(code ?? 0);
});
