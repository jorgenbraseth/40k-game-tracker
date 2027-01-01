import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Button } from '@/components/Button'
import { ConfirmSheet } from '@/components/ConfirmSheet'
import { EmptyState, ErrorBanner, Spinner } from '@/components/Feedback'
import { PlayerNameLink } from '@/components/PlayerNameLink'
import { Select } from '@/components/Select'
import { useAuth } from '@/features/auth/AuthProvider'
import type { FeedbackStatus } from '@/lib/database.types'
import {
  useCreateFeedbackKey,
  useFeedbackKeyInfo,
  useFeedbackList,
  useIsAppAdmin,
  useRevokeFeedbackKey,
  useTriageFeedback,
  type FeedbackItem,
} from '@/lib/queries/feedback'

const KIND_LABELS = { bug: 'Bug', idea: 'Idea', other: 'Other' }
const STATUS_LABELS: Record<FeedbackStatus, string> = {
  new: 'New',
  planned: 'Planned',
  done: 'Done',
  dismissed: 'Dismissed',
}
const STATUSES = Object.keys(STATUS_LABELS) as FeedbackStatus[]
const isStatus = (value: string | null): value is FeedbackStatus => STATUSES.includes(value as FeedbackStatus)

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** Everything people have sent in. App admins only -- RLS returns nothing to anyone else. */
export function FeedbackPage() {
  const { user } = useAuth()
  const admin = useIsAppAdmin(user?.id)
  const isAdmin = admin.data === true
  const list = useFeedbackList(isAdmin)
  const [searchParams, setSearchParams] = useSearchParams()
  const param = searchParams.get('status')
  const filter = isStatus(param) ? param : 'all'

  if (admin.isLoading) return <Spinner />
  if (admin.isError) return <ErrorBanner message="Couldn't load feedback." onRetry={() => admin.refetch()} />
  if (!isAdmin) return <EmptyState title="This page is private" description="Only the app's developer can see feedback." />

  const items = (list.data ?? []).filter((item) => filter === 'all' || item.status === filter)

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold text-paper">Feedback</h1>

      <Select
        label="Show"
        value={filter}
        onChange={(e) =>
          setSearchParams(
            (prev) => {
              const next = new URLSearchParams(prev)
              if (e.target.value === 'all') next.delete('status')
              else next.set('status', e.target.value)
              return next
            },
            { replace: true },
          )
        }
      >
        <option value="all">All</option>
        {STATUSES.map((status) => (
          <option key={status} value={status}>
            {STATUS_LABELS[status]}
          </option>
        ))}
      </Select>

      {list.isLoading && <Spinner label="Loading feedback…" />}
      {list.isError && <ErrorBanner message="Couldn't load feedback." onRetry={() => list.refetch()} />}
      {list.data && items.length === 0 && (
        <EmptyState title={filter === 'all' ? 'No feedback yet' : `Nothing marked ${STATUS_LABELS[filter].toLowerCase()}`} />
      )}
      {items.length > 0 && (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <FeedbackCard key={item.id} item={item} />
          ))}
        </ul>
      )}

      <AccessKeySection />
    </div>
  )
}

function FeedbackCard({ item }: { item: FeedbackItem }) {
  const triage = useTriageFeedback()
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-veil-strong bg-veil p-4">
      <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-semibold text-gold">{KIND_LABELS[item.kind]}</span>
        <PlayerNameLink userId={item.senderId} name={item.senderName} className="text-paper" />
        <span className="text-xs text-paper/50">{formatDateTime(item.createdAt)}</span>
      </div>
      <p className="text-sm break-words whitespace-pre-wrap text-paper/90">{item.message}</p>
      {/* Plain text, not a link: the page is supplied by the sender's client. */}
      <p className="text-xs break-all text-paper/50">
        {[item.page, item.platform === 'app' ? 'Android app' : item.platform, item.appVersion].filter(Boolean).join(' · ')}
      </p>
      {item.note && (
        <p className="border-l-2 border-gold pl-3 text-sm whitespace-pre-wrap text-paper/70">{item.note}</p>
      )}
      <Select
        label="Status"
        value={triage.isPending ? triage.variables.status : item.status}
        disabled={triage.isPending}
        onChange={(e) => triage.mutate({ id: item.id, status: e.target.value as FeedbackStatus })}
      >
        {STATUSES.map((status) => (
          <option key={status} value={status}>
            {STATUS_LABELS[status]}
          </option>
        ))}
      </Select>
    </li>
  )
}

function AccessKeySection() {
  const info = useFeedbackKeyInfo(true)
  const createKey = useCreateFeedbackKey()
  const revokeKey = useRevokeFeedbackKey()
  const [confirming, setConfirming] = useState<'replace' | 'remove' | null>(null)
  const [copied, setCopied] = useState(false)
  const newKey = createKey.data

  const create = () => {
    setCopied(false)
    createKey.mutate(undefined, { onSettled: () => setConfirming(null) })
  }

  return (
    <section className="flex flex-col gap-3 border-t border-veil-strong pt-6">
      <div>
        <h2 className="text-sm font-semibold text-paper">Access key for Claude</h2>
        <p className="text-xs text-paper/50">
          Lets Claude read feedback and change its status. It can't see who sent it, or anything
          else in the app.
        </p>
      </div>

      {info.isError && <ErrorBanner message="Couldn't check the key." onRetry={() => info.refetch()} />}
      {info.data && (
        <p className="text-sm text-paper/70">
          Created {formatDateTime(info.data.created_at)}.{' '}
          {info.data.last_used_at ? `Last used ${formatDateTime(info.data.last_used_at)}.` : 'Not used yet.'}
        </p>
      )}

      {newKey && info.data && (
        <div className="flex flex-col gap-2 rounded-xl border border-gold bg-gold/10 p-4">
          <p className="text-sm text-paper">Copy it now. It won't be shown again.</p>
          <code className="text-xs break-all text-paper select-all">{newKey}</code>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void navigator.clipboard.writeText(newKey).then(() => setCopied(true))}
          >
            {copied ? 'Copied ✓' : 'Copy key'}
          </Button>
        </div>
      )}

      {info.isSuccess && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={createKey.isPending}
            onClick={() => (info.data ? setConfirming('replace') : create())}
          >
            {info.data ? 'Replace key' : 'Create key'}
          </Button>
          {info.data && (
            <Button type="button" variant="ghost" onClick={() => setConfirming('remove')}>
              Remove key
            </Button>
          )}
        </div>
      )}

      <ConfirmSheet
        open={confirming === 'replace'}
        onClose={() => setConfirming(null)}
        onConfirm={create}
        pending={createKey.isPending}
        title="Replace the key?"
        message="The current key stops working straight away."
        confirmLabel="Replace"
      />
      <ConfirmSheet
        open={confirming === 'remove'}
        onClose={() => setConfirming(null)}
        onConfirm={() => revokeKey.mutate(undefined, { onSettled: () => setConfirming(null) })}
        pending={revokeKey.isPending}
        title="Remove the key?"
        message="Claude won't be able to read feedback until you create a new one."
        confirmLabel="Remove"
      />
    </section>
  )
}
