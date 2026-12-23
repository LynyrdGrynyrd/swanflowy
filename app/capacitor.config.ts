import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.swanflowy',
  appName: 'Swanflowy',
  webDir: 'dist',
  plugins: { SystemBars: { initialViewportFitValueHint: 'cover' } },
};

export default config;
