import type { CommandCenterApi } from '../../shared/protocol'

declare global {
  interface Window {
    commandCenter: CommandCenterApi
  }
}

export {}

