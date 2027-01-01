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
    // The licenses of the dependencies bundled in the built files, which ask to come with them: served with the pages,
    // and copied in the release packages (scripts/package.mjs)
    license: { fileName: 'third-party-licenses.md' },
  },
  server: {
    // The templates of the columns come from the backend (src/templates.ts)
    fs: { allow: ['..'] },
    // In dev mode the backend runs separately; same-origin /api calls are forwarded to it, with the address they come
    // from (xfwd): the backend only gives the live and results pages to the other computers (npm run dev:lan)
    proxy: {
      '/api': { target: 'http://localhost:3001', xfwd: true },
    },
  },
})
