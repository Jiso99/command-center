import { useEffect, useRef, useState } from 'react'
import type { ChatAction, ChatMessage } from '../../../shared/brain'
import { MODES } from '../../../shared/runs'
import { api } from './common'

export interface ChatOpen {
  /** The project being looked at, so Claude knows what "this" means. */
  projectId?: string
  projectName?: string
  /** Something to send as soon as the panel opens. */
  say?: string
}

/** Talk to Claude: say what you want done, or ask what has happened. */
export function ChatPanel({ open, close, showRun }: { open: ChatOpen; close: () => void; showRun: (runId: string) => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [text, setText] = useState('')
  const [thinking, setThinking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const sentInitial = useRef(false)

  const send = async (said: string) => {
    if (!said.trim() || thinking) return
    setThinking(true)
    setError(null)
    setMessages((m) => [...m, { id: 'pending', at: new Date().toISOString(), from: 'you', text: said.trim(), projectId: open.projectId }])
    setText('')
    try {
      setMessages(await api().sendChat(said, open.projectId))
    } catch (e) {
      setError(cleanError(e))
    } finally {
      setThinking(false)
      input.current?.focus()
    }
  }

  useEffect(() => {
    input.current?.focus()
    void api()
      .chat()
      .then((m) => {
        setMessages(m)
        if (open.say && !sentInitial.current) {
          sentInitial.current = true
          void send(open.say)
        }
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: 'nearest' })
  }, [messages.length, thinking])

  const act = (m: ChatMessage, index: number, start: boolean) => {
    setError(null)
    void api()
      .chatAction(m.id, index, start)
      .then((all) => {
        setMessages(all)
        const a = all.find((x) => x.id === m.id)?.actions?.[index]
        if (start && a?.kind === 'startRun' && a.runId) showRun(a.runId)
      })
      .catch((e) => setError(cleanError(e)))
  }

  return (
    <div className="overlay drawer-overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <aside className="drawer" role="dialog" aria-label="Talk to Claude" onKeyDown={(e) => e.key === 'Escape' && close()}>
        <div className="split" style={{ alignItems: 'center' }}>
          <span className="label accent">TALK TO CLAUDE{open.projectName ? ` · ${open.projectName.toUpperCase()}` : ''}</span>
          <button className="small-btn" onClick={close}>
            Close
          </button>
        </div>
        <ol className="chat" ref={list} aria-label="Conversation">
          {messages.length === 0 && !thinking && (
            <li className="muted small">
              Say what you want done ("add a task to call the printer", "fix the leaderboard"), or ask "what happened this week?"
            </li>
          )}
          {messages.map((m) => (
            <li key={m.id + m.at} className={`msg ${m.from}${m.error ? ' error-msg' : ''}`}>
              <span>{m.text}</span>
              {m.actions?.map((a, i) => <Action key={i} action={a} onAnswer={(start) => act(m, i, start)} showRun={showRun} />)}
            </li>
          ))}
          {thinking && (
            <li className="msg claude thinking" data-testid="chat-thinking">
              <span className="spinner" aria-hidden="true" /> <span className="muted">Thinking…</span>
            </li>
          )}
        </ol>
        {error && <p className="error">{error}</p>}
        <form
          className="chat-input"
          onSubmit={(e) => {
            e.preventDefault()
            void send(text)
          }}
        >
          <textarea
            ref={input}
            className="field grow"
            rows={2}
            aria-label="Message to Claude"
            placeholder={open.projectName ? `What do you want for ${open.projectName}?` : 'What do you want done?'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void send(text)
              }
            }}
          />
          <button className="primary sm" type="submit" disabled={!text.trim() || thinking}>
            Send
          </button>
        </form>
      </aside>
    </div>
  )
}

function Action({ action, onAnswer, showRun }: { action: ChatAction; onAnswer: (start: boolean) => void; showRun: (runId: string) => void }) {
  if (action.kind === 'addTask') {
    return (
      <span className={`chat-action ${action.status === 'done' ? 'green' : 'amber'}`}>
        {action.status === 'done' ? '✓ Added to' : "Couldn't add to"} {action.projectName}: {action.title}
      </span>
    )
  }
  return (
    <div className="chat-action run-offer" role="group" aria-label="Claude offers to work on it">
      <span className="label muted">
        {MODES[action.mode].name.toUpperCase()} · {action.projectName.toUpperCase()}
      </span>
      <span>{action.goal}</span>
      {action.status === 'proposed' && (
        <div className="inline">
          <button className="primary sm" onClick={() => onAnswer(true)}>
            Yes, go
          </button>
          <button className="small-btn" onClick={() => onAnswer(false)}>
            Not now
          </button>
        </div>
      )}
      {action.status === 'started' && action.runId && (
        <button className="link self-start" onClick={() => showRun(action.runId!)}>
          Started · watch it
        </button>
      )}
      {action.status === 'dismissed' && <span className="muted small">Not now.</span>}
    </div>
  )
}

function cleanError(e: unknown): string {
  return String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
