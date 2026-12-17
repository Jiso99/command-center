import { buildBriefing } from '../shared/briefing'
import type { EngineRequest } from '../shared/protocol'
import { Store } from './store'

/** The engine's work, kept free of Electron so it can be tested directly. */
export class EngineService {
  readonly store: Store
  private readonly lastSeenAt?: Date
  private readonly name?: string
  private readonly clock: () => Date

  constructor(opts: { dataDir: string; lastSeenAt?: Date; name?: string; clock?: () => Date }) {
    this.store = new Store(opts.dataDir)
    this.lastSeenAt = opts.lastSeenAt
    this.name = opts.name
    this.clock = opts.clock ?? (() => new Date())
  }

  async handle(request: EngineRequest): Promise<unknown> {
    const now = this.clock()
    switch (request.type) {
      case 'briefing':
        return buildBriefing(await this.store.load(), { now, lastSeenAt: this.lastSeenAt, name: this.name })
      case 'markDone':
        return this.store.markDone(request.projectId, request.commitmentId, now)
      case 'pushBack':
        return this.store.pushBack(request.projectId, request.commitmentId)
      case 'resolveNeed':
        return this.store.resolveNeed(request.projectId, request.itemId, now)
    }
  }
}
