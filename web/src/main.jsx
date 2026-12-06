import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/tokens.css'
import './styles/style-lock-provider.css'
import './styles/style-lock-quotas.css'
import './styles/style-lock-combos.css'
import './styles/style-lock-skills.css'
import './styles/style-lock-tasks.css'
import './styles/style-lock-usage.css'
import App from './App.jsx'

try {
  const savedTheme = localStorage.getItem('ai_router_theme') || 'dark';
  document.documentElement.setAttribute('data-theme', savedTheme);
} catch (_) {}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
