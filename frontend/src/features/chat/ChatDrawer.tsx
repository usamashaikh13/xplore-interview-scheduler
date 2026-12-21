import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../components/Toast'

interface ChatMsg {
  id: string
  sender: 'user' | 'assistant'
  content: string
  sources?: Array<{ label: string; detail: string }>
  proposal?: {
    id: string
    actionType: string
    summary: string
    status: string
    params: Record<string, unknown>
  } | null
}

interface Props {
  onMutated?: () => void
}

const HR_PROMPTS = [
  'Book technical interview for Maya',
  'Which candidates are on the waitlist?',
  'Find screening slots for Alex',
]

const INTERVIEWER_PROMPTS = [
  'What interviews do I have upcoming?',
  'Help me prepare questions',
  'Publish a slot for tomorrow',
]

export function ChatDrawer({ onMutated }: Props) {
  const { user } = useAuth()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [conversationId, setConversationId] = useState<string | undefined>()
  const [messages, setMessages] = useState<ChatMsg[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [resolvingId, setResolvingId] = useState<string | null>(null)
  const listEndRef = useRef<HTMLDivElement>(null)

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const prompts = user?.role === 'INTERVIEWER' ? INTERVIEWER_PROMPTS : HR_PROMPTS

  useEffect(() => {
    if (!open || messages.length > 0) return
    api
      .chatListConversations()
      .then(async (convs) => {
        if (!convs.length) return
        const latest = await api.chatGetConversation(convs[0].id)
        setConversationId(latest.conversation.id)
        const propById = new Map(latest.proposals.map((p) => [p.id, p]))
        setMessages(
          latest.messages.map((m) => ({
            id: m.id,
            sender: m.sender,
            content: m.content,
            proposal: undefined,
          })),
        )
        // Attach latest pending proposal if any
        const pending = latest.proposals.find((p) => p.status === 'PENDING')
        if (pending && propById.has(pending.id)) {
          setMessages((prev) => [
            ...prev,
            {
              id: `prop-${pending.id}`,
              sender: 'assistant',
              content: 'Pending action awaiting your confirmation:',
              proposal: {
                id: pending.id,
                actionType: pending.action_type,
                summary: pending.summary,
                status: pending.status,
                params: pending.params_json,
              },
            },
          ])
        }
      })
      .catch(() => {
        /* start fresh cleanly */
      })
  }, [open, messages.length])

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, busy])

  const send = async (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || busy) return
    setBusy(true)
    setInput('')
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, sender: 'user', content: trimmed }])
    try {
      const res = await api.chatSendMessage(trimmed, conversationId, tz)
      setConversationId(res.conversationId)
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          sender: 'assistant',
          content: res.reply,
          sources: res.sources,
          proposal: res.proposal,
        },
      ])
    } catch (err) {
      toast.error('Assistant error', (err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const resolve = async (proposalId: string, decision: 'confirm' | 'cancel') => {
    setResolvingId(proposalId)
    try {
      const res = await api.chatResolveProposal(proposalId, decision)
      setMessages((prev) =>
        prev.map((m) =>
          m.proposal?.id === proposalId
            ? { ...m, proposal: { ...m.proposal, status: res.status } }
            : m,
        ),
      )
      if (decision === 'confirm') {
        toast.success('Action confirmed', res.summary)
        onMutated?.()
      } else {
        toast.info('Proposal cancelled')
      }
    } catch (err) {
      const msg = (err as Error).message
      setMessages((prev) =>
        prev.map((m) =>
          m.proposal?.id === proposalId
            ? { ...m, proposal: { ...m.proposal, status: 'CONFLICT' } }
            : m,
        ),
      )
      toast.error('Could not complete proposal', msg)
    } finally {
      setResolvingId(null)
    }
  }

  const resetChat = () => {
    setConversationId(undefined)
    setMessages([])
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    void send(input)
  }

  return (
    <>
      <button
        type="button"
        className="od-chat-fab"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? 'Close AI assistant' : 'Open AI assistant'}
        title="Xplore AI Assistant"
      >
        {open ? '×' : (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>

      {open && (
        <aside className="od-chat-drawer" role="dialog" aria-label="Xplore AI Assistant">
          <div className="od-chat-head">
            <div>
              <strong>Xplore Assistant</strong>
              <span>{user?.role === 'INTERVIEWER' ? 'Interviewer scope' : 'HR scope'} · {tz}</span>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="od-chat-mini-btn" onClick={resetChat} title="New conversation">
                New
              </button>
              <button type="button" className="od-chat-mini-btn" onClick={() => setOpen(false)} aria-label="Close">
                ×
              </button>
            </div>
          </div>

          <div className="od-chat-body">
            {messages.length === 0 && (
              <div className="od-chat-welcome">
                <p>Ask me about schedules, matching slots, prep questions, or booking proposals. Every mutation asks for confirmation first.</p>
                <div className="od-chat-prompts">
                  {prompts.map((p) => (
                    <button key={p} type="button" onClick={() => void send(p)}>
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div key={m.id} className={`od-chat-msg is-${m.sender}`}>
                <div className="od-chat-bubble">{m.content.replace(/\*\*/g, '')}</div>
                {m.sources && m.sources.length > 0 && (
                  <div className="od-chat-sources">
                    {m.sources.map((s) => (
                      <span key={s.label + s.detail}>{s.label} · {s.detail}</span>
                    ))}
                  </div>
                )}
                {m.proposal && (
                  <div className={`od-chat-proposal is-${m.proposal.status.toLowerCase()}`}>
                    <span className="od-prop-tag">{m.proposal.actionType.replace(/_/g, ' ')}</span>
                    <p>{m.proposal.summary}</p>
                    {m.proposal.status === 'PENDING' ? (
                      <div className="od-prop-actions">
                        <button
                          type="button"
                          className="btn-primary btn-sm-pad"
                          disabled={resolvingId === m.proposal.id}
                          onClick={() => void resolve(m.proposal!.id, 'confirm')}
                        >
                          {resolvingId === m.proposal.id ? 'Confirming…' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-sm-pad"
                          disabled={resolvingId === m.proposal.id}
                          onClick={() => void resolve(m.proposal!.id, 'cancel')}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <span className="od-prop-status">Status: {m.proposal.status}</span>
                    )}
                  </div>
                )}
              </div>
            ))}
            {busy && <div className="od-chat-typing">Thinking…</div>}
            <div ref={listEndRef} />
          </div>

          <form className="od-chat-foot" onSubmit={onSubmit}>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Xplore Assistant…"
              maxLength={1500}
              disabled={busy}
            />
            <button type="submit" className="btn-primary btn-sm-pad" disabled={busy || !input.trim()}>
              Send
            </button>
          </form>
        </aside>
      )}
    </>
  )
}
