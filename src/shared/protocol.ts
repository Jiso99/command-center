import type { Briefing } from './briefing'
import type { Idea, ProjectColor } from './model'
import type { ProjectDetail, ProjectSummary } from './projects'
import type { RunRecord, StartRun } from './runs'
import type { ChatMessage, ProjectBrief } from './brain'

/** A project found during setup (GitHub repository, Claude Code folder and/or Claude Project). */
export interface Candidate {
  key: string
  name: string
  github?: string
  folder?: string
  description?: string
  lastActive: string
  sources: ('github' | 'claude-code' | 'claude-project')[]
  suggested: boolean
  /** The claude.ai Project's id, for projects from Claude's data export. */
  claudeProject?: string
  about?: string
  /** An existing project with the same name: importing links to it instead of adding a copy. */
  existingId?: string
  existingName?: string
}

export interface DiscoverResult {
  candidates: Candidate[]
  githubLogin?: string
  githubError?: string
  /** Projects already in the app whose Claude Project details were refreshed from the export. */
  refreshed?: number
}

/** Result of picking Claude's data export. */
export type ExportPick = { canceled: true } | ({ canceled: false } & DiscoverResult)

export interface IdeaRow extends Idea {
  projectName?: string
}

export interface ProjectPatch {
  name?: string
  progress?: number
  nextStep?: string
  status?: 'active' | 'shelved' | 'done'
  color?: ProjectColor
}

/** Requests the window can make of the engine. */
export type EngineRequest =
  | { type: 'briefing' }
  | { type: 'markDone'; projectId: string; commitmentId: string }
  | { type: 'pushBack'; projectId: string; commitmentId: string }
  | { type: 'resolveNeed'; projectId: string; itemId: string }
  | { type: 'projects' }
  | { type: 'project'; projectId: string }
  | { type: 'updateProject'; projectId: string; patch: ProjectPatch }
  | { type: 'createProject'; name: string; color?: ProjectColor }
  | { type: 'addCommitment'; projectId: string; title: string; due?: string; estimateMinutes?: number }
  | { type: 'setProgress'; projectId: string; commitmentId: string; progress: number }
  | { type: 'capture'; text: string; projectId?: string }
  | { type: 'ideas' }
  | { type: 'setIdeaStatus'; ideaId: string; status: Idea['status'] }
  | { type: 'promoteIdea'; ideaId: string; projectId: string }
  | { type: 'setupState' }
  | { type: 'discover'; token?: string }
  | { type: 'import'; token?: string; picks: Candidate[]; archiveSamples: boolean }
  | { type: 'claudeExport'; path: string }
  | { type: 'removeProject'; projectId: string }
  | { type: 'archiveSamples' }
  | { type: 'seedSample' }
  | { type: 'syncGithub'; token?: string }
  | { type: 'githubUser'; token: string }
  | { type: 'runs'; projectId?: string }
  | { type: 'startRun'; run: StartRun; claudePath?: string; apiKey?: string }
  | { type: 'answerRun'; runId: string; approvalId: string; allow: boolean }
  | { type: 'stopRun'; runId: string }
  | { type: 'brief'; projectId: string; force?: boolean; claudePath?: string; apiKey?: string }
  | { type: 'chat' }
  | { type: 'sendChat'; text: string; projectId?: string; claudePath?: string; apiKey?: string }
  | { type: 'chatAction'; messageId: string; index: number; start: boolean; claudePath?: string; apiKey?: string }

export interface SetupState {
  isSample: boolean
  projectCount: number
}

export interface EngineInit {
  type: 'init'
  dataDir: string
  /** ISO time the app was last opened on this computer. */
  lastSeenAt?: string
  name?: string
  homeDir: string
  /** Where run folders go on this computer. */
  workRoot: string
  /** 'fake' runs a scripted stand-in instead of Claude (tests only). */
  agent?: 'fake'
}

/** Messages from the main process to the engine. */
export type ToEngine = EngineInit | { type: 'request'; id: number; request: EngineRequest }

/** Messages from the engine to the main process. */
export type FromEngine =
  | { type: 'ready'; seeded: boolean }
  | { type: 'response'; id: number; ok: true; result: unknown }
  | { type: 'response'; id: number; ok: false; error: string }
  | { type: 'changed' }
  | { type: 'run'; run: RunRecord }

export interface GithubStatus {
  connected: boolean
  login?: string
}

/** What the preload script exposes to the interface as `window.commandCenter`. */
export interface CommandCenterApi {
  getBriefing(): Promise<Briefing>
  markDone(projectId: string, commitmentId: string): Promise<boolean>
  pushBack(projectId: string, commitmentId: string): Promise<boolean>
  resolveNeed(projectId: string, itemId: string): Promise<boolean>
  projects(): Promise<ProjectSummary[]>
  project(projectId: string): Promise<ProjectDetail | null>
  updateProject(projectId: string, patch: ProjectPatch): Promise<void>
  createProject(name: string, color?: ProjectColor): Promise<string>
  addCommitment(projectId: string, title: string, due?: string, estimateMinutes?: number): Promise<string>
  setProgress(projectId: string, commitmentId: string, progress: number): Promise<boolean>
  capture(text: string, projectId?: string): Promise<Idea>
  ideas(): Promise<IdeaRow[]>
  setIdeaStatus(ideaId: string, status: Idea['status']): Promise<boolean>
  promoteIdea(ideaId: string, projectId: string): Promise<boolean>
  setupState(): Promise<SetupState>
  discover(): Promise<DiscoverResult>
  importProjects(picks: Candidate[], archiveSamples: boolean): Promise<number>
  archiveSamples(): Promise<number>
  /** Opens a file picker for Claude's data export and lists the Claude Projects in it. */
  importClaudeExport(): Promise<ExportPick>
  /** Opens claude.ai's export page in the browser. */
  openClaudeExportPage(): Promise<void>
  /** Takes a project off the list (kept in the data folder's .archive, not deleted). */
  removeProject(projectId: string): Promise<boolean>
  seedSample(): Promise<boolean>
  githubStatus(): Promise<GithubStatus>
  connectGithub(token: string): Promise<GithubStatus>
  disconnectGithub(): Promise<void>
  openGithubTokenPage(): Promise<void>
  openDataFolder(): Promise<void>
  voiceConfig(): Promise<{ fake: boolean; testMic: boolean }>
  testMic(): Promise<Uint8Array | null>
  askMic(): Promise<boolean>
  onChanged(listener: () => void): () => void
  /** The tray's "Capture a thought". */
  onCaptureRequest(listener: () => void): () => void
  runs(projectId?: string): Promise<RunRecord[]>
  startRun(run: StartRun): Promise<RunRecord>
  answerRun(runId: string, approvalId: string, allow: boolean): Promise<boolean>
  stopRun(runId: string): Promise<boolean>
  onRun(listener: (run: RunRecord) => void): () => void
  /** Claude's recommended next steps for a project (made fresh when the project changed). */
  brief(projectId: string, force?: boolean): Promise<ProjectBrief>
  chat(): Promise<ChatMessage[]>
  sendChat(text: string, projectId?: string): Promise<ChatMessage[]>
  /** Starts (or turns down) a run Claude offered in the chat. */
  chatAction(messageId: string, index: number, start: boolean): Promise<ChatMessage[]>
  claudeStatus(): Promise<ClaudeStatus>
  /** Whether this computer can animate the background without a processor cost (hardware drawing). */
  smoothMotion(): Promise<boolean>
  setApiKey(key: string): Promise<ClaudeStatus>
  clearApiKey(): Promise<ClaudeStatus>
  onClaudeProgress(listener: (percent: number) => void): () => void
  updateStatus(): Promise<UpdateStatus>
  checkForUpdate(): Promise<UpdateStatus>
  installUpdate(): Promise<void>
  onUpdate(listener: (s: UpdateStatus) => void): () => void
}

export interface UpdateStatus {
  state: 'idle' | 'no-token' | 'checking' | 'up-to-date' | 'downloading' | 'ready' | 'error'
  current: string
  latest?: string
  percent?: number
  message?: string
}

export interface ClaudeStatus {
  /** Claude Code is downloaded and ready on this computer. */
  installed: boolean
  /** An API key is saved (otherwise this computer's Claude sign-in is used). */
  hasApiKey: boolean
  /** Runs use a scripted stand-in (tests only). */
  fake: boolean
}
