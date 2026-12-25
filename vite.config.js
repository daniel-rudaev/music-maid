import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { readWarnAt } from './src/components/storage/recoveryBox';

// A build without a valid warning number stops here and names the setting.
const recoveryBoxSetting = {
  name: 'recovery-box-setting',
  apply: 'build',
  configResolved: ({ env }) => { readWarnAt(env.VITE_RECOVERY_BOX_WARN_AT); }
};

// The built page runs the app's own files and the platform's player: its script, and the frame that script opens.
const PLAYER = 'https://sdk.scdn.co';
const pagePolicy = {
  name: 'page-policy',
  apply: 'build',
  transformIndexHtml: () => [{
    tag: 'meta',
    attrs: { 'http-equiv': 'Content-Security-Policy', content: `script-src 'self' ${PLAYER}; frame-src ${PLAYER}; object-src 'none'` },
    injectTo: 'head-prepend'
  }]
};

export default defineConfig({
  base: '/music-maid/',
  plugins: [react(), recoveryBoxSetting, pagePolicy],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
