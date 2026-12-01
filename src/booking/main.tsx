import { createRoot } from 'react-dom/client'
import { LinePortal, WebsitePortal } from './bootstrap'
import { lineRoute } from './line-route'
import '@hallelujahhomechurch/ui/styles.css'
import './portal.css'

const profile = lineRoute(location.pathname)
createRoot(document.getElementById('root')!).render(
  profile ? <LinePortal profile={profile} /> : <WebsitePortal />,
)
