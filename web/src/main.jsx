import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/tokens.css'
import './styles/style-lock-provider.css'
import './styles/style-lock-quotas.css'
import './styles/style-lock-combos.css'
import './styles/style-lock-workflow.css'
import './styles/style-lock-skills.css'
import './styles/style-lock-usage.css'
import './styles/style-lock-donate.css'
import './styles/style-lock-settings.css'
import './styles/mobile-nav-drawer.css'
import './styles/mobile-layout-overrides.css'
import App from './App.jsx'
import { initTheme } from './utils/theme'
import { initMotion } from './utils/motion-preference'

try {
  initTheme();
} catch {
  // ignore boot theme error
}
initMotion();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
