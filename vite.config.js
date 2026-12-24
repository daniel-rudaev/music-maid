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

export default defineConfig({
  base: '/music-maid/',
  plugins: [react(), recoveryBoxSetting],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
