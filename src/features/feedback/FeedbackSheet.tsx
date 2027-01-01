import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Button } from '@/components/Button'
import { Sheet } from '@/components/Sheet'
import { TextAreaField } from '@/components/TextField'
import { clsx } from '@/lib/clsx'
import type { FeedbackKind } from '@/lib/database.types'
import { useSubmitFeedback } from '@/lib/queries/feedback'
import { showToast } from '@/lib/toast'
import { feedbackPage } from './feedbackPage'

const KINDS: { id: FeedbackKind; label: string }[] = [
  { id: 'bug', label: 'Bug' },
  { id: 'idea', label: 'Idea' },
  { id: 'other', label: 'Other' },
]

/** Kept mounted by Layout while closed, so closing it to check something doesn't lose the text. */
export function FeedbackSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const location = useLocation()
  const submit = useSubmitFeedback()
  const [kind, setKind] = useState<FeedbackKind>('bug')
  const [message, setMessage] = useState('')

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    submit.mutate(
      { kind, message, page: feedbackPage(location) },
      {
        onSuccess: () => {
          setMessage('')
          onClose()
          showToast('Thanks! Your feedback was sent.')
        },
      },
    )
  }

  return (
    <Sheet open={open} onClose={onClose} title="Send feedback">
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-2">
          {KINDS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setKind(option.id)}
              aria-pressed={kind === option.id}
              className={clsx(
                'min-h-11 rounded-xl border p-2.5 text-center text-sm font-medium transition-colors',
                kind === option.id ? 'border-gold bg-gold/10 text-paper' : 'border-veil-strong text-paper/70 hover:bg-veil',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
        <TextAreaField
          label={kind === 'bug' ? 'What went wrong?' : kind === 'idea' ? 'What would make the app better?' : "What's on your mind?"}
          rows={5}
          maxLength={4000}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <p className="text-xs text-paper/50">
          The page you're on and your app version are sent along. Feedback is read by the developer
          and an AI assistant that helps fix things, so leave out anything private.{' '}
          <Link to="/privacy" onClick={onClose} className="underline">
            Privacy
          </Link>
        </p>
        {submit.isError && (
          <p role="alert" className="text-sm text-danger">
            Couldn't send that{submit.error.message ? `: ${submit.error.message}` : ''}. Your text is still here.
          </p>
        )}
        <Button type="submit" disabled={submit.isPending || !message.trim()}>
          {submit.isPending ? 'Sending…' : 'Send'}
        </Button>
      </form>
    </Sheet>
  )
}
