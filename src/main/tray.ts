/**
 * Command Center lives in the menu bar (Mac) or the taskbar corner (Windows),
 * so it keeps working, and Claude's runs keep going, when the window is closed.
 */
import { app, Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron'
import { COLOR, MAC_TEMPLATE } from './tray-icons'

export interface TrayActions {
  open: () => void
  capture: () => void
  quit: () => void
  /** "2 runs going · 1 needs your OK", or undefined when nothing is running. */
  runLine: () => string | undefined
  startsWithComputer: () => boolean
  setStartsWithComputer: (on: boolean) => void
  /** A version ready to install, if any. */
  updateReady: () => string | undefined
  installUpdate: () => void
}

let tray: Tray | undefined

function icon(): Electron.NativeImage {
  const set = process.platform === 'darwin' ? MAC_TEMPLATE : COLOR
  const image = nativeImage.createFromBuffer(Buffer.from(set.x1, 'base64'))
  image.addRepresentation({ scaleFactor: 2, buffer: Buffer.from(set.x2, 'base64') })
  // On a Mac, a template image follows the menu bar's light or dark look.
  if (process.platform === 'darwin') image.setTemplateImage(true)
  return image
}

export function createTray(actions: TrayActions): Tray {
  tray = new Tray(icon())
  tray.setToolTip('Command Center')
  // Windows: a click opens the window; the menu is on right-click.
  tray.on('click', () => {
    if (process.platform !== 'darwin') actions.open()
  })
  const refresh = () => {
    if (!tray || tray.isDestroyed()) return
    const template = menuTemplate(actions)
    ;(globalThis as Record<string, unknown>).__commandCenterTrayMenu = template.map((i) => i.label ?? '-')
    tray.setContextMenu(Menu.buildFromTemplate(template))
  }
  refresh()
  return Object.assign(tray, { refreshMenu: refresh })
}

export function refreshTray(): void {
  ;(tray as (Tray & { refreshMenu?: () => void }) | undefined)?.refreshMenu?.()
}

function menuTemplate(a: TrayActions): MenuItemConstructorOptions[] {
  const runs = a.runLine()
  return [
    ...(a.updateReady() ? [{ label: `Restart to update to ${a.updateReady()}`, click: a.installUpdate }, { type: 'separator' as const }] : []),
    { label: 'Open Command Center', click: a.open },
    { label: 'Capture a thought…', click: a.capture },
    { type: 'separator' },
    { label: runs ?? 'Claude: nothing running', enabled: Boolean(runs), click: a.open },
    { type: 'separator' },
    {
      label: 'Start with the computer',
      type: 'checkbox',
      checked: a.startsWithComputer(),
      click: (item) => a.setStartsWithComputer(item.checked)
    },
    { type: 'separator' },
    { label: 'Quit Command Center', click: a.quit }
  ]
}

/** Start-with-the-computer, the same way on Mac and Windows. Opens hidden, in the tray. */
export function startsWithComputer(): boolean {
  return app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin
}

export function setStartsWithComputer(on: boolean): void {
  app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] })
}

/** True when this launch came from start-with-the-computer, so the window should stay hidden. */
export function openedAtLogin(): boolean {
  return process.argv.includes('--hidden') || (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin === true)
}
