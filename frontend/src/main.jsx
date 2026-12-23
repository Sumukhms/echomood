import { monitor, report } from "./usage";
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './studio.css'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import { startUiLanguage } from './i18n.js'

monitor();
// English shows at once; another menu language loads its words first so the text doesn't flash
startUiLanguage().finally(() => {
  createRoot(document.getElementById('root'), {onUncaughtError: () => report('render')}).render(
    <StrictMode>
      <ErrorBoundary><App /></ErrorBoundary>
    </StrictMode>,
  )
})

import { registerSW } from 'virtual:pwa-register'

// Register Service Worker for PWA
if ('serviceWorker' in navigator) {
  // Keep precaching the secondary bundles off the initial home request path.
  setTimeout(() => registerSW({ immediate: true }), 6000)
}
