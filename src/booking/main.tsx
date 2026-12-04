import { createRoot } from 'react-dom/client'
import { LinePortal, WebsitePortal } from './bootstrap'
import { lineRoute } from './line-route'
import { applyTheme, getInitialTheme, getStoredTheme } from '../theme/theme'
import '@hallelujahhomechurch/ui/styles.css'
import './portal.css'

const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
function syncTheme() {
  const cookie = document.cookie
  // The shared default is light. Booking follows the device until a preference is saved.
  const followSystem = !getStoredTheme(cookie) && systemTheme.matches
  applyTheme(followSystem ? 'dark' : getInitialTheme(cookie, systemTheme.matches))
}
syncTheme()
systemTheme.addEventListener('change', syncTheme)
window.addEventListener('pageshow', syncTheme)
window.addEventListener('focus', syncTheme)

const profile = lineRoute(location.pathname)
createRoot(document.getElementById('root')!).render(
  profile ? <LinePortal profile={profile} /> : <WebsitePortal />,
)
