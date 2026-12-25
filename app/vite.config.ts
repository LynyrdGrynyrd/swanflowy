import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Writes the service worker, with the list of files that make the app start offline. */
function serviceWorker(): Plugin {
  return {
    name: 'swanflowy-service-worker',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && !f.includes('latin-ext')).map((f) => `/${f}`).sort();
      const list = ['/', '/icon.svg', '/icon-192.png', '/manifest.webmanifest', ...files.filter((f) => f !== '/index.html')];
      const source = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8');
      const version = createHash('sha256').update(source);
      for (const [name, file] of Object.entries(bundle)) version.update(name).update(file.type === 'chunk' ? file.code : file.source);
      this.emitFile({
        type: 'asset', fileName: 'sw.js',
        source: source.replace('__VERSION__', version.digest('hex').slice(0, 12)).replace("['__FILES__']", JSON.stringify(list)),
      });
    },
  };
}

/** Vite writes down the licenses of what comes from npm. What else is shipped is added from a file that is written by hand. */
function otherLicenses(): Plugin {
  return {
    name: 'swanflowy-other-licenses',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const all = bundle['licenses.txt'];
        if (all?.type !== 'asset') this.error('There are no licenses to add to');
        all.source += `\n${readFileSync(new URL('./other-licenses.txt', import.meta.url), 'utf8')}`;
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker(), otherLicenses()],
  build: { target: 'es2023', chunkSizeWarningLimit: 900, license: { fileName: 'licenses.txt' } },
  server: { proxy: Object.fromEntries(['/api', '/mcp', '/oauth', '/.well-known'].map((p) => [p, 'http://localhost:8420'])) },
});
