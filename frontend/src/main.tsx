import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

const now = new Date()
const isSeasonalBranding =
  now.getMonth() === 11 ||
  (now.getMonth() === 0 && now.getDate() <= 10)
const brandIcon = isSeasonalBranding
  ? '/brand/fashion-connect-seasonal.png'
  : '/brand/fashion-connect.png'
const appManifest = document.querySelector<HTMLLinkElement>('#app-manifest')
const appFavicon = document.querySelector<HTMLLinkElement>('#app-favicon')
const appTouchIcon = document.querySelector<HTMLLinkElement>('#app-touch-icon')

if (appManifest) {
  appManifest.href = isSeasonalBranding
    ? '/site-seasonal.webmanifest'
    : '/site.webmanifest'
}
if (appFavicon) appFavicon.href = brandIcon
if (appTouchIcon) appTouchIcon.href = brandIcon

const root = document.getElementById('root')!
const isStorefrontPage =
  /^\/(?:moments(?:\/[a-z0-9-]+)?|shop\/[a-z0-9-]+)\/?$/i.test(
    window.location.pathname,
  )

async function renderApp() {
  if (isStorefrontPage) {
    const [{ StorefrontApp }] = await Promise.all([
      import('../../storefront/src/StorefrontApp'),
      import('../../storefront/src/storefront.css'),
    ])
    createRoot(root).render(
      <StrictMode>
        <StorefrontApp />
      </StrictMode>,
    )
    return
  }

  const { default: App } = await import('./App.tsx')
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void renderApp()

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').then((registration) => {
      const announceUpdate = () => {
        if (registration.waiting && navigator.serviceWorker.controller) {
          window.dispatchEvent(
            new CustomEvent('qt-app-update-available', {
              detail: registration,
            }),
          )
        }
      }

      announceUpdate()
      registration.addEventListener('updatefound', () => {
        const installingWorker = registration.installing
        if (!installingWorker) return
        installingWorker.addEventListener('statechange', announceUpdate)
      })

      const checkForUpdate = () => {
        if (navigator.onLine) {
          void registration.update().catch((error: unknown) => {
            console.error('Could not check for app updates.', error)
          })
        }
      }
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkForUpdate()
      })
      window.setInterval(checkForUpdate, 60 * 60 * 1000)
    }).catch((error: unknown) => {
      console.error('Could not register offline app support.', error)
    })
  })
}
