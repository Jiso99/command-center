import { contextBridge, ipcRenderer } from 'electron'
import type { CommandCenterApi, EngineRequest } from '../shared/protocol'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const request = (r: EngineRequest): Promise<any> => ipcRenderer.invoke('cc:request', r)

const api: CommandCenterApi = {
  getBriefing: () => request({ type: 'briefing' }),
  markDone: (projectId, commitmentId) => request({ type: 'markDone', projectId, commitmentId }),
  pushBack: (projectId, commitmentId) => request({ type: 'pushBack', projectId, commitmentId }),
  resolveNeed: (projectId, itemId) => request({ type: 'resolveNeed', projectId, itemId }),
  projects: () => request({ type: 'projects' }),
  project: (projectId) => request({ type: 'project', projectId }),
  updateProject: (projectId, patch) => request({ type: 'updateProject', projectId, patch }),
  createProject: (name, color) => request({ type: 'createProject', name, color }),
  addCommitment: (projectId, title, due, estimateMinutes) => request({ type: 'addCommitment', projectId, title, due, estimateMinutes }),
  setProgress: (projectId, commitmentId, progress) => request({ type: 'setProgress', projectId, commitmentId, progress }),
  capture: (text, projectId) => request({ type: 'capture', text, projectId }),
  ideas: () => request({ type: 'ideas' }),
  setIdeaStatus: (ideaId, status) => request({ type: 'setIdeaStatus', ideaId, status }),
  promoteIdea: (ideaId, projectId) => request({ type: 'promoteIdea', ideaId, projectId }),
  setupState: () => request({ type: 'setupState' }),
  discover: () => request({ type: 'discover' }),
  importProjects: (picks, archiveSamples) => request({ type: 'import', picks, archiveSamples }),
  archiveSamples: () => request({ type: 'archiveSamples' }),
  importClaudeExport: () => ipcRenderer.invoke('cc:claude:importExport'),
  openClaudeExportPage: () => ipcRenderer.invoke('cc:claude:exportPage'),
  removeProject: (projectId) => request({ type: 'removeProject', projectId }),
  seedSample: () => request({ type: 'seedSample' }),
  githubStatus: () => ipcRenderer.invoke('cc:github:status'),
  connectGithub: (token) => ipcRenderer.invoke('cc:github:connect', token),
  disconnectGithub: () => ipcRenderer.invoke('cc:github:disconnect'),
  openGithubTokenPage: () => ipcRenderer.invoke('cc:github:tokenPage'),
  openDataFolder: () => ipcRenderer.invoke('cc:openDataFolder'),
  voiceConfig: () => ipcRenderer.invoke('cc:voice:config'),
  testMic: () => ipcRenderer.invoke('cc:voice:testMic'),
  askMic: () => ipcRenderer.invoke('cc:voice:askMic'),
  onChanged: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('cc:changed', handler)
    return () => ipcRenderer.removeListener('cc:changed', handler)
  },
  onCaptureRequest: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('cc:capture', handler)
    return () => ipcRenderer.removeListener('cc:capture', handler)
  },
  runs: (projectId) => request({ type: 'runs', projectId }),
  startRun: (run) => ipcRenderer.invoke('cc:run:start', run),
  answerRun: (runId, approvalId, allow) => request({ type: 'answerRun', runId, approvalId, allow }),
  stopRun: (runId) => request({ type: 'stopRun', runId }),
  brief: (projectId, force) => ipcRenderer.invoke('cc:brief', projectId, force),
  chat: () => request({ type: 'chat' }),
  sendChat: (text, projectId) => ipcRenderer.invoke('cc:chat:send', text, projectId),
  chatAction: (messageId, index, start) => ipcRenderer.invoke('cc:chat:action', messageId, index, start),
  onRun: (listener) => {
    const handler = (_e: unknown, run: Parameters<typeof listener>[0]) => listener(run)
    ipcRenderer.on('cc:run', handler)
    return () => ipcRenderer.removeListener('cc:run', handler)
  },
  claudeStatus: () => ipcRenderer.invoke('cc:claude:status'),
  smoothMotion: () => ipcRenderer.invoke('cc:display:smoothMotion'),
  setApiKey: (key) => ipcRenderer.invoke('cc:claude:setKey', key),
  clearApiKey: () => ipcRenderer.invoke('cc:claude:clearKey'),
  updateStatus: () => ipcRenderer.invoke('cc:update:status'),
  checkForUpdate: () => ipcRenderer.invoke('cc:update:check'),
  installUpdate: () => ipcRenderer.invoke('cc:update:install'),
  onUpdate: (listener) => {
    const handler = (_e: unknown, s: Parameters<typeof listener>[0]) => listener(s)
    ipcRenderer.on('cc:update', handler)
    return () => ipcRenderer.removeListener('cc:update', handler)
  },
  onClaudeProgress: (listener) => {
    const handler = (_e: unknown, percent: number) => listener(percent)
    ipcRenderer.on('cc:claude:progress', handler)
    return () => ipcRenderer.removeListener('cc:claude:progress', handler)
  }
}

contextBridge.exposeInMainWorld('commandCenter', api)
