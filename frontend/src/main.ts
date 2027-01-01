import { createApp } from 'vue'
import './style.css'
import App from './App.vue'
import { router } from './router'
import { i18n, loadInitialTexts } from './i18n'

await loadInitialTexts()
createApp(App).use(i18n).use(router).mount('#app')
