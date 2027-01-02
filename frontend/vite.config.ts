import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// In dev mode, the path the app is served below, as the backend reads it (see backend/src/utils/basePath.ts)
const devBasePath = (process.env.BASE_PATH ?? '').replace(/^\/?(.*?)\/?$/, (_, path) => (path ? `/${path}` : ''))

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  // The path is chosen when the server starts, not in the build: the files refer to each other by relative paths, which
  // the server completes in index.html
  base: command === 'build' ? './' : `${devBasePath}/`,
  plugins: [vue()],
  // What the pages share with the server: types, settings, rules of the results… (they import nothing of Node.js)
  resolve: { alias: { '@shared': fileURLToPath(new URL('../backend/src/shared', import.meta.url)) } },
  // vue-i18n build flags: Composition API only, no devtools in production
  define: {
    __VUE_I18N_FULL_INSTALL__: true,
    __VUE_I18N_LEGACY_API__: false,
    __INTLIFY_PROD_DEVTOOLS__: false,
  },
  build: {
    // Only the files loaded on demand are larger than the default 500 kB: the formatted editor of the rules
    // (Milkdown, ~710 kB) and the PDF of the finals (jsPDF, ~400 kB). The texts of each language (~70 kB) are loaded on demand too
    chunkSizeWarningLimit: 800,
    // The licenses of the dependencies bundled in the built files, which ask to come with them: served with the pages,
    // and copied in the release packages (scripts/package.mjs)
    license: { fileName: 'third-party-licenses.md' },
  },
  server: {
    // The modules shared with the server are outside of this folder (@shared)
    fs: { allow: ['..'] },
    // In dev mode the backend runs separately; same-origin /api calls are forwarded to it, with the address they come
    // from (xfwd): the backend only gives the live and results pages to the other computers (npm run dev:lan)
    proxy: {
      [`${devBasePath}/api`]: { target: 'http://localhost:3001', xfwd: true },
    },
  },
}))
