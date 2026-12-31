import { type FormEvent, Fragment, useCallback, useEffect, useState } from 'react'

import {
  ApiError,
  type EventSummary,
  inviteOperator,
  listMembers,
  type Member,
  removeOperator,
  resendInvite,
} from '../api'
import { useAuth } from '../auth/context'
import { Skeleton } from '../components/PageStatus'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { TextField } from '../components/ui/TextField'
import { LOOKS_LIKE_EMAIL } from '../lib/email'
import { fieldError, messageOf } from '../lib/errorMessages'

import { countLine, initials } from './people'

/** Avatar tones (``people__avatar--0`` to ``--3`` in ``EventPage.css``), one per place in the list. */
const AVATAR_TONES = 4

/** How long a toast stays before it goes by itself. */
const TOAST_MS = 6000

export type Toast = { title: string; detail: string }

/** Screens 10.1–10.11: who's on the event. The owner invites operators (up to the plan's
 * limit, invited ones included) and removes them; an operator sees the list only. */
export function PeopleSection({ event }: { event: EventSummary }) {
  const { account } = useAuth()
  const [members, setMembers] = useState<Member[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [removing, setRemoving] = useState<Member | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const owner = event.role === 'owner'

  useEffect(() => {
    let current = true
    listMembers(event.id)
      .then((found) => current && setMembers(found))
      .catch(() => current && setFailed(true))
    return () => {
      current = false
    }
  }, [event.id, attempt])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), TOAST_MS)
    return () => window.clearTimeout(timer)
  }, [toast])

  const retry = useCallback(() => {
    setFailed(false)
    setAttempt((n) => n + 1)
  }, [])

  const replace = (member: Member) =>
    setMembers((was) => was && was.map((m) => (m.account_id === member.account_id ? member : m)))

  const operators = members?.filter((m) => m.role === 'operator').length ?? 0
  const ownerMember = members?.find((m) => m.role === 'owner')

  return (
    <section className="people-page" aria-labelledby="people-heading">
      <div className="people-card surface-card">
        <div className="people-card__head">
          <h2 id="people-heading" className="heading-3">
            People on this event
          </h2>
          {members && <p className="small muted">{countLine(members)}</p>}
        </div>
        {failed && <LoadFailed onRetry={retry} />}
        {!failed && !members && <PeopleSkeleton />}
        {members && (
          <PeopleList
            members={members}
            you={account?.id}
            owner={owner}
            onRemove={setRemoving}
            onResent={(member) => {
              replace(member)
              setToast(inviteToast(member))
            }}
            onFailed={(member, error) => {
              // Removed in another tab: drop the row. Sent meanwhile: show the list as it is.
              // Anything else (offline, say) didn't reach the server, so nothing changed.
              if (error instanceof ApiError && error.status === 404) {
                setMembers((was) => was && was.filter((m) => m.account_id !== member.account_id))
              } else if (error instanceof ApiError && error.status === 409) {
                retry()
              } else {
                setToast({ title: 'That didn’t go through', detail: messageOf(error) })
              }
            }}
            eventId={event.id}
          />
        )}
      </div>

      <aside className="people-side">
        {owner && !failed && !members && <InviteSkeleton />}
        {owner && members && (
          <InviteCard
            eventId={event.id}
            operators={operators}
            limit={event.limits.max_operators}
            onAdded={(member) => {
              setMembers((was) => was && [...was, member])
              setToast(inviteToast(member))
            }}
          />
        )}
        {!owner && members && (
          <div className="people-note surface-card">
            <p className="people-note__title">Only the owner can invite or remove people.</p>
            {ownerMember && (
              <p className="small muted">Ask {ownerMember.email} if someone else should help run the draw.</p>
            )}
          </div>
        )}
      </aside>

      {removing && members && (
        <RemoveDialog
          eventId={event.id}
          member={removing}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            setMembers(members.filter((m) => m.account_id !== removing.account_id))
            setToast({ title: `${removing.email} is removed`, detail: 'They can’t open this event any more.' })
            setRemoving(null)
          }}
        />
      )}

      <div className="toast-region" role="status" aria-live="polite">
        {toast && (
          <div className="toast">
            <p className="toast__title">{toast.title}</p>
            <p className="small">{toast.detail}</p>
          </div>
        )}
      </div>
    </section>
  )
}


/** The toast after an invite goes out, or doesn't. */
function inviteToast(member: Member): Toast {
  if (member.invite_email_failed) {
    return {
      title: `${member.email} is added, but the email didn’t send`,
      detail: 'Send again in a minute, or ask them to sign in at glassbowl.app with this address.',
    }
  }
  return { title: `Invite sent to ${member.email}`, detail: 'They sign in at glassbowl.app with this address.' }
}


/** The line under a person's address: their role, and where their invite stands when its email
 * failed (an invite not yet used says so once, as its Invited badge). */
function roleLine(member: Member, you: boolean): string {
  if (member.role === 'owner') return you ? 'Owner (you)' : 'Owner'
  if (you) return 'Operator (you)'
  if (member.invite_email_failed) return 'Operator · added, but we couldn’t email the invite'
  return 'Operator'
}

function PeopleList({
  members,
  you,
  owner,
  eventId,
  onRemove,
  onResent,
  onFailed,
}: {
  members: Member[]
  you: string | undefined
  owner: boolean
  eventId: string
  onRemove: (member: Member) => void
  onResent: (member: Member) => void
  onFailed: (member: Member, error: unknown) => void
}) {
  return (
    <>
      <ul className="people" aria-label="People on this event">
        {members.map((member, index) => (
          <li key={member.account_id} className="people__row">
            <span className={`people__avatar people__avatar--${index % AVATAR_TONES}`} aria-hidden="true">
              {initials(member.email)}
            </span>
            <span className="people__who">
              <span className="people__email">
                {member.email}
                {member.role === 'operator' && member.invite_email_failed && (
                  <Badge kind="void" size="small">
                    Email didn’t send
                  </Badge>
                )}
                {member.role === 'operator' && !member.invite_email_failed && !member.signed_in && (
                  <Badge kind="neutral" size="small">
                    Invited
                  </Badge>
                )}
              </span>
              <span className="small muted">{roleLine(member, member.account_id === you)}</span>
            </span>
            {owner && member.role === 'operator' && (
              <span className="people__actions">
                {(member.invite_email_failed || !member.signed_in) && (
                  <SendAgain eventId={eventId} member={member} onResent={onResent} onFailed={onFailed} />
                )}
                <Button variant="danger-outline" aria-label={`Remove ${member.email}`} onClick={() => onRemove(member)}>
                  Remove
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {members.length === 1 && (
        <div className="people__empty">
          <p className="people-note__title">No operators yet</p>
          <p className="small muted">
            Operators help run the event: they can add and edit rounds that haven’t started, upload and lock in the
            list, draw, redraw no-shows and void. The event’s details, its people, the Event Pass, the logo and
            deleting private data stay yours.
          </p>
        </div>
      )}
    </>
  )
}

function SendAgain({
  eventId,
  member,
  onResent,
  onFailed,
}: {
  eventId: string
  member: Member
  onResent: (member: Member) => void
  onFailed: (member: Member, error: unknown) => void
}) {
  const [busy, setBusy] = useState(false)

  async function send() {
    setBusy(true)
    try {
      onResent(await resendInvite(eventId, member.account_id))
    } catch (error) {
      onFailed(member, error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Button
      variant="secondary"
      aria-busy={busy || undefined}
      aria-label={`${member.invite_email_failed ? 'Send again' : 'Resend invite'} to ${member.email}`}
      disabled={busy}
      onClick={send}
    >
      {busy ? 'Sending…' : member.invite_email_failed ? 'Send again' : 'Resend invite'}
    </Button>
  )
}

const FOOTNOTE =
  'You can remove an operator at any time. Adding and removing people goes on the public record, without their email.'

function InviteCard({
  eventId,
  operators,
  limit,
  onAdded,
}: {
  eventId: string
  operators: number
  limit: number
  onAdded: (member: Member) => void
}) {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<{ field?: string; other?: string }>({})

  if (operators >= limit) {
    return (
      <div className="people-invite surface-card">
        <h2 className="heading-3">
          {operators} of {limit} operators
        </h2>
        <p className="small muted">
          That’s the most an Event Pass event can have, invited ones included. Remove an operator to invite someone else.
        </p>
      </div>
    )
  }

  async function onSubmit(submit: FormEvent) {
    submit.preventDefault()
    const address = email.trim()
    if (!LOOKS_LIKE_EMAIL.test(address)) return setFailure({ field: 'Enter a full address, like name@example.org.' })
    setBusy(true)
    setFailure({})
    try {
      onAdded(await inviteOperator(eventId, address))
      setEmail('')
    } catch (error) {
      const field = fieldError(error, 'email')
      setFailure(field ? { field } : { other: messageOf(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="people-invite surface-card" noValidate onSubmit={onSubmit} aria-labelledby="invite-heading">
      <div className="people-invite__head">
        <h2 id="invite-heading" className="heading-3">
          Invite an operator
        </h2>
        <p className="small muted">
          We email them an invite. They sign in with that address: no password, and no account to set up. Up to{' '}
          {limit} operators per event.
        </p>
      </div>
      <TextField
        label="Email address"
        type="email"
        autoComplete="off"
        value={email}
        placeholder="name@example.org"
        error={failure.field}
        readOnly={busy}
        onChange={(change) => setEmail(change.target.value)}
      />
      {failure.other && (
        <p role="alert" className="alert">
          {failure.other}
        </p>
      )}
      <div>
        <Button type="submit" aria-busy={busy || undefined} disabled={busy}>
          {busy ? 'Sending…' : 'Send invite'}
        </Button>
      </div>
      <p className="caption muted">{FOOTNOTE}</p>
    </form>
  )
}

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="people__failed" role="alert">
      <p className="people-note__title">The people on this event didn’t load.</p>
      <p className="small muted">Check your connection and try again. Nothing has changed on the event.</p>
      <div>
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </div>
  )
}

/** Screen 10.9: three person rows, so nothing jumps when the list arrives. */
function PeopleSkeleton() {
  return (
    <ul className="people" aria-busy="true" aria-label="Loading the people on this event">
      {[0, 1, 2].map((row) => (
        <li key={row} className="people__row">
          <Skeleton width={40} height={40} round />
          <span className="people__who">
            <Skeleton width="60%" height={16} />
            <Skeleton width="35%" height={14} />
          </span>
        </li>
      ))}
    </ul>
  )
}

function InviteSkeleton() {
  return (
    <div className="people-invite surface-card" aria-hidden="true">
      <Skeleton width="55%" height={24} />
      <Skeleton width="100%" height={44} />
      <Skeleton width={127} height={44} />
    </div>
  )
}

function RemoveDialog({
  eventId,
  member,
  onClose,
  onRemoved,
}: {
  eventId: string
  member: Member
  onClose: () => void
  onRemoved: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  async function remove() {
    setBusy(true)
    setFailure(null)
    try {
      await removeOperator(eventId, member.account_id)
      onRemoved()
    } catch (error) {
      // Removed already, from another tab: the list catches up.
      if (error instanceof ApiError && error.status === 404) return onRemoved()
      setFailure(messageOf(error))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={
        <>
          Remove <Address email={member.email} />?
        </>
      }
      tone="danger"
      onClose={onClose}
    >
      <div className="dialog__form">
        <p>They lose access to this event at once. If they have the console open, it disconnects.</p>
        <p className="small muted">
          The public record shows that an operator was removed, without their email. We don’t email them. You can
          invite them again later.
        </p>
        {failure && (
          <p role="alert" className="alert">
            {failure}
          </p>
        )}
        <div className="dialog__actions">
          <Button variant="danger" aria-busy={busy || undefined} disabled={busy} onClick={remove}>
            Remove operator
          </Button>
          <Button variant="ghost" onClick={onClose} data-autofocus>
            Cancel
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

/** An address that may wrap, but only where an address reads naturally broken: after the ``@``
 * and before each dot, never mid-word (``overflow-wrap`` stays as a last resort for a part longer
 * than the line). ``<wbr>`` has no text, so the accessible name is the address as written. */
function Address({ email }: { email: string }) {
  const parts = email.split(/(?<=@)|(?=\.)/)
  return (
    <span className="people__address">
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          {part}
        </Fragment>
      ))}
    </span>
  )
}
