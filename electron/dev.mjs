import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({
  configFile: path.join(rootDir, 'vite.config.ts'),
  server: {
    host: '127.0.0.1',
    port: 3000,
    strictPort: true,
  },
});

let electron;

try {
  await server.listen();
  const rendererUrl = server.resolvedUrls?.local[0] ?? 'http://127.0.0.1:3000/';
  electron = spawn(
    process.execPath,
    [path.join(rootDir, 'node_modules', 'electron', 'cli.js'), '.'],
    {
      cwd: rootDir,
      env: { ...process.env, ELECTRON_RENDERER_URL: rendererUrl },
      stdio: 'inherit',
    }
  );

  const exitCode = await new Promise((resolve, reject) => {
    electron.once('error', reject);
    electron.once('exit', (code, signal) => {
      if (signal) {
        reject(new Error(`Electron exited due to ${signal}`));
      } else {
        resolve(code ?? 0);
      }
    });
  });

  process.exitCode = exitCode;
} finally {
  if (electron && electron.exitCode === null) electron.kill();
  await server.close();
}
