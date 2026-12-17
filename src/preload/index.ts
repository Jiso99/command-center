import { contextBridge, ipcRenderer } from 'electron'
import type { Briefing } from '../shared/briefing'
import type { CommandCenterApi, EngineRequest } from '../shared/protocol'

const request = (r: EngineRequest) => ipcRenderer.invoke('cc:request', r)

const api: CommandCenterApi = {
  getBriefing: () => request({ type: 'briefing' }) as Promise<Briefing>,
  markDone: (projectId, commitmentId) => request({ type: 'markDone', projectId, commitmentId }) as Promise<boolean>,
  pushBack: (projectId, commitmentId) => request({ type: 'pushBack', projectId, commitmentId }) as Promise<boolean>,
  resolveNeed: (projectId, itemId) => request({ type: 'resolveNeed', projectId, itemId }) as Promise<boolean>,
  openDataFolder: () => ipcRenderer.invoke('cc:openDataFolder'),
  onChanged: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('cc:changed', handler)
    return () => ipcRenderer.removeListener('cc:changed', handler)
  }
}

contextBridge.exposeInMainWorld('commandCenter', api)
