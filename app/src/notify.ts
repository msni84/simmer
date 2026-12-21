import { getSettings } from './settings'

/* Browser (system) notifications. Only on secure origins: localhost and https, not a plain http name. */

export type NotifyState = 'unsupported' | 'insecure' | 'default' | 'granted' | 'denied'

export function notifyState(): NotifyState {
  const secure = globalThis.isSecureContext
  if (!secure) return 'insecure'
  if (typeof Notification === 'undefined') return 'unsupported'
  return Notification.permission as NotifyState
}

export async function askPermission(): Promise<NotifyState> {
  if (notifyState() === 'insecure' || typeof Notification === 'undefined') return notifyState()
  return (await Notification.requestPermission()) as NotifyState
}

/** Shows a system notification while the tab is in the background; the page's own notices cover the foreground. */
export function notify(title: string, body: string, tag: string, onClick?: () => void) {
  if (!getSettings().browserNotify || notifyState() !== 'granted' || document.visibilityState === 'visible') return
  try {
    const n = new Notification(title, { body, tag, icon: '/favicon.svg', silent: false })
    n.onclick = () => { window.focus(); onClick?.(); n.close() }
  } catch { /* some browsers only allow notifications from a service worker */ }
}
