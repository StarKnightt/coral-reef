// An in-process Vite server for the tools, closed on every exit path, so nothing is ever left listening.
import { createServer, preview } from 'vite';
import { fileURLToPath } from 'node:url';
import { onExit } from './gpu.mjs';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** `root` serves another checkout instead (another worktree, for before-and-after measurements). */
export async function serve({ built = false, port = 5199, root = ROOT } = {}) {
  const options = { root, logLevel: 'warn' };
  const server = built
    ? await preview({ ...options, preview: { port, strictPort: false, open: false } })
    : await createServer({ ...options, server: { port, strictPort: false, open: false, hmr: false, watch: null } });
  if (!built) await server.listen();
  onExit(() => server.close?.() ?? server.httpServer?.close());
  const url = server.resolvedUrls.local[0];
  return { server, url };
}
