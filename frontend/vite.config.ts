import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],
  // vue-i18n build flags: Composition API only, no devtools in production
  define: {
    __VUE_I18N_FULL_INSTALL__: true,
    __VUE_I18N_LEGACY_API__: false,
    __INTLIFY_PROD_DEVTOOLS__: false,
  },
  build: {
    // Only the files loaded on demand are larger than the default 500 kB: the formatted editor of the rules
    // (Milkdown, ~710 kB) and the PDF of the finals (jsPDF, ~400 kB). The main file is about 230 kB
    chunkSizeWarningLimit: 800,
  },
  server: {
    // The templates of the columns come from the backend (src/templates.ts)
    fs: { allow: ['..'] },
    // In dev mode the backend runs separately; same-origin /api calls are forwarded to it
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
})
