const path = require('node:path');

const backend = __dirname;
const frontend = path.resolve(process.env.GAMENIX_FRONTEND_DIR || path.join(backend, '../gamenix365-next'));
const env = { NODE_ENV: 'production' };

module.exports = {
  apps: [
    {
      name: 'gamenix-api',
      cwd: backend,
      script: 'dist/apps/gamenix-api/main.js',
      instances: 1,
      exec_mode: 'fork',
      restart_delay: 1500,
      env,
    },
    {
      name: 'gamenix-batch',
      cwd: backend,
      script: 'dist/apps/gamenix-batch/main.js',
      instances: 1,
      exec_mode: 'fork',
      restart_delay: 1500,
      env,
    },
    {
      name: 'gamenix-web',
      cwd: frontend,
      script: 'node_modules/next/dist/bin/next',
      args: ['start', '--hostname', '127.0.0.1', '--port', process.env.FRONTEND_PORT || '3000'],
      instances: 1,
      exec_mode: 'fork',
      restart_delay: 1500,
      env,
    },
  ],
};
