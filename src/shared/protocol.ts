import type { Briefing } from './briefing'

/** Requests the window can make of the engine. */
export type EngineRequest =
  | { type: 'briefing' }
  | { type: 'markDone'; projectId: string; commitmentId: string }
  | { type: 'pushBack'; projectId: string; commitmentId: string }
  | { type: 'resolveNeed'; projectId: string; itemId: string }

export interface EngineInit {
  type: 'init'
  dataDir: string
  /** ISO time the app was last opened on this computer. */
  lastSeenAt?: string
  name?: string
}

/** Messages from the main process to the engine. */
export type ToEngine = EngineInit | { type: 'request'; id: number; request: EngineRequest }

/** Messages from the engine to the main process. */
export type FromEngine =
  | { type: 'ready'; seeded: boolean }
  | { type: 'response'; id: number; ok: true; result: unknown }
  | { type: 'response'; id: number; ok: false; error: string }
  | { type: 'changed' }

/** What the preload script exposes to the interface as `window.commandCenter`. */
export interface CommandCenterApi {
  getBriefing(): Promise<Briefing>
  markDone(projectId: string, commitmentId: string): Promise<boolean>
  pushBack(projectId: string, commitmentId: string): Promise<boolean>
  resolveNeed(projectId: string, itemId: string): Promise<boolean>
  openDataFolder(): Promise<void>
  onChanged(listener: () => void): () => void
}
