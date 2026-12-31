import { type FormEvent, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'

import { type Account, ApiError, completeSignIn, requestSignIn, signInWithCode } from '../api'
import { useAuth } from '../auth/context'
import { ArrowLeftIcon, MailIcon, RedrawIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { buttonClass } from '../components/ui/buttonClass'
import { emptyCode } from '../components/ui/code'
import { CodeField } from '../components/ui/CodeField'
import { TextField } from '../components/ui/TextField'
import { AuthLayout } from '../layouts/AuthLayout'
import { LOOKS_LIKE_EMAIL } from '../lib/email'
import { useRedirect } from '../lib/useRedirect'
import { afterSignInPath } from '../paths'
import { usePageTitle } from '../seo/title'

/** ``/sign-in``: ask for a sign-in email, then enter its code; ``/sign-in?token=…`` (the email's
 * link) completes sign-in directly. ``/sign-in?next=/events/…`` (the operator invite) goes to that
 * event once signed in. */
export function SignIn() {
  usePageTitle('Sign in')
  const { account } = useAuth()
  const [params] = useSearchParams()
  // Signed in here, by any route (the code, the link, or arriving signed in): go to ``next`` if
  // it is an event page, otherwise your events. The screen stays up until that page has loaded
  // (#133).
  useRedirect(account ? afterSignInPath(params.get('next')) : null)
  const token = params.get('token')
  return <AuthLayout>{token ? <CompleteSignIn key={token} token={token} /> : <RequestLink />}</AuthLayout>
}

const TRY_AGAIN = "That didn't work. Try again in a moment."

/** How long until "Send a new code" works again after one is sent. */
const RESEND_COOLDOWN_SECONDS = 60

/** "Try again in 11 minutes", from a 429's ``retry_after``. */
function waitOf(error: ApiError): string {
  const { retry_after: seconds } = (error.details ?? {}) as { retry_after?: number }
  const minutes = Math.max(1, Math.ceil((seconds ?? 60) / 60))
  return `Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`
}

/** Why asking for a sign-in email failed: too many asked for lately (the API says how long to
 * wait), or anything else. */
function failureOf(error: unknown): string {
  if (!(error instanceof ApiError) || error.status !== 429) return TRY_AGAIN
  return `Too many sign-in emails were asked for. ${waitOf(error)}`
}

/** What's wrong with ``email`` as typed into the sign-in form, or ``null`` if it's worth sending. */
function emailProblemOf(email: string): string | null {
  const address = email.trim()
  if (!address) return 'Enter your email address.'
  return LOOKS_LIKE_EMAIL.test(address) ? null : 'Enter an email address like you@example.org.'
}

/** Screen 2.1, then the code screen once the email is on its way. */
function RequestLink() {
  const [email, setEmail] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle')
  const [failure, setFailure] = useState(TRY_AGAIN)
  // Checked here, in words under the field, rather than by the browser's bubble.
  const [emailProblem, setEmailProblem] = useState<string | null>(null)
  const field = useRef<HTMLDivElement>(null)

  const send = async () => {
    setState('sending')
    try {
      await requestSignIn(email)
      setState('sent')
    } catch (error) {
      setFailure(failureOf(error))
      setState('failed')
    }
  }

  if (state === 'sent') {
    return <EnterCode email={email} onChangeEmail={() => setState('idle')} />
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const problem = emailProblemOf(email)
    setEmailProblem(problem)
    if (problem) field.current?.querySelector('input')?.focus()
    else void send()
  }
  return (
    <>
      <div className="auth__heading">
        <h1 className="display">Sign in</h1>
        <p className="lead">We’ll email you a code and a link. No password to remember.</p>
      </div>
      <form className="auth__form" onSubmit={submit} noValidate>
        <div ref={field}>
          <TextField
            label="Email"
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.org"
            value={email}
            error={emailProblem ?? undefined}
            onChange={(event) => {
              setEmail(event.target.value)
              setEmailProblem(null)
            }}
          />
        </div>
        <Button type="submit" className="auth__primary" disabled={state === 'sending'}>
          Email me a sign-in code
        </Button>
        {state === 'failed' && (
          <p role="alert" className="alert">
            {failure}
          </p>
        )}
      </form>
      <p className="small muted">
        New here? Signing in creates your account. Events up to 1,000 entries are free;{' '}
        <Link to="/pricing">see pricing</Link>.
      </p>
    </>
  )
}

type CodeProblem =
  | { kind: 'wrong'; attemptsLeft: number }
  | { kind: 'spent' | 'expired' }
  | { kind: 'other'; message: string }

/** What the API's answer to a code means for the screen. */
function problemOf(error: unknown): CodeProblem {
  if (error instanceof ApiError) {
    if (error.code === 'wrong_sign_in_code') {
      const { attempts_left: attemptsLeft } = (error.details ?? {}) as { attempts_left?: number }
      return { kind: 'wrong', attemptsLeft: attemptsLeft ?? 0 }
    }
    if (error.code === 'sign_in_code_spent') return { kind: 'spent' }
    if (error.code === 'sign_in_code_expired') return { kind: 'expired' }
    if (error.status === 429) return { kind: 'other', message: `Too many codes were tried. ${waitOf(error)}` }
  }
  return { kind: 'other', message: "Signing in didn't work. Try again in a moment." }
}

function messageOf(problem: CodeProblem): string {
  switch (problem.kind) {
    case 'wrong':
      return `That code isn’t right. ${problem.attemptsLeft} ${problem.attemptsLeft === 1 ? 'try' : 'tries'} left.`
    case 'spent':
      return 'Too many wrong codes. Send a new one.'
    case 'expired':
      return 'That code has expired. Send a new one.'
    case 'other':
      return problem.message
  }
}

/** Seconds until ``until`` (a ``Date.now()`` time), counting down each second while above zero. */
const secondsUntil = (until: number) => Math.max(0, Math.ceil((until - Date.now()) / 1000))

function useSecondsLeft(until: number): number {
  const [, setTick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => {
      setTick((tick) => tick + 1) // re-render to read the clock again
      if (secondsUntil(until) === 0) clearInterval(timer)
    }, 1000)
    return () => clearInterval(timer)
  }, [until])
  return secondsUntil(until)
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/** The code screen: the six boxes from the sign-in email, a new code after a cooldown. The link
 * in the same email still signs in on its own. */
function EnterCode({ email, onChangeEmail }: { email: string; onChangeEmail: () => void }) {
  const { setAccount } = useAuth()
  const [code, setCode] = useState(emptyCode)
  const [problem, setProblem] = useState<CodeProblem | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [resend, setResend] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle')
  const [resendFailure, setResendFailure] = useState(TRY_AGAIN)
  const [cooldownUntil, setCooldownUntil] = useState(() => Date.now() + RESEND_COOLDOWN_SECONDS * 1000)
  const cooldown = useSecondsLeft(cooldownUntil)

  // Spent or expired: only a new code helps, so it's offered at once.
  const dead = problem?.kind === 'spent' || problem?.kind === 'expired'
  const complete = code.every((digit) => digit !== '')

  const signIn = async (entered: string) => {
    if (submitting) return
    setSubmitting(true)
    let account: Account | null = null
    try {
      account = await signInWithCode(email, entered)
    } catch (error) {
      const found = problemOf(error)
      setProblem(found)
      // A refused code is cleared, so typing it again signs in once the last box is filled.
      if (found.kind !== 'other') setCode(emptyCode())
    }
    // Signed in, the button stays off while ``SignIn`` takes you to your events.
    if (account) setAccount(account)
    else setSubmitting(false)
  }

  const sendNew = async () => {
    setResend('sending')
    try {
      await requestSignIn(email)
      setResend('sent')
      setProblem(null)
      setCode(emptyCode())
      setCooldownUntil(Date.now() + RESEND_COOLDOWN_SECONDS * 1000)
    } catch (error) {
      setResendFailure(failureOf(error))
      setResend('failed')
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (complete) void signIn(code.join(''))
  }

  const canResend = (dead || cooldown === 0) && resend !== 'sending'
  return (
    <>
      <div className="auth__tile">
        <MailIcon />
      </div>
      <div className="auth__heading">
        <h1 className="display">Check your email</h1>
        <p className="lead">
          We sent a code and a sign-in link to <span className="auth__email"><strong>{email}</strong>.</span> Enter the code here, or open the link.
          Either works once, for 15 minutes.
        </p>
      </div>
      <form className="auth__form" onSubmit={submit}>
        <CodeField
          label="Code"
          value={code}
          onChange={(next) => {
            setCode(next)
            if (!dead) setProblem(null)
          }}
          onComplete={(entered) => void signIn(entered)}
          error={problem ? messageOf(problem) : undefined}
          disabled={dead}
          autoFocus
        />
        <Button type="submit" className="auth__primary" disabled={dead || submitting || !complete}>
          Sign in
        </Button>
      </form>
      <div className="auth__actions auth__actions--links">
        <Button variant="ghost" disabled={!canResend} onClick={() => void sendNew()}>
          <RedrawIcon />
          {canResend || resend === 'sending' ? 'Send a new code' : `Send a new code in ${clock(cooldown)}`}
        </Button>
        <Button variant="ghost" onClick={onChangeEmail}>
          <ArrowLeftIcon />
          Use a different email
        </Button>
      </div>
      <p role="status" className={resend === 'failed' ? 'alert' : 'small muted'}>
        {resend === 'sent' && 'Sent. The newest code is the one to use.'}
        {resend === 'failed' && resendFailure}
      </p>
    </>
  )
}

function CompleteSignIn({ token }: { token: string }) {
  const { setAccount } = useAuth()
  const [error, setError] = useState<string | null>(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return // a link works once: don't spend it twice in StrictMode
    started.current = true
    completeSignIn(token)
      .then(setAccount)
      .catch((caught: unknown) => {
        setError(
          caught instanceof ApiError && caught.code === 'invalid_sign_in_link'
            ? 'This sign-in link has expired or was already used.'
            : "Signing in didn't work. Try again in a moment.",
        )
      })
  }, [token, setAccount])

  if (!error) {
    return (
      <div className="auth__heading" aria-busy="true">
        <h1 className="display">Signing you in…</h1>
      </div>
    )
  }
  return (
    <>
      <div className="auth__heading">
        <h1 className="display">That link didn’t work</h1>
        <p role="alert" className="lead">
          {error}
        </p>
      </div>
      <div className="auth__actions">
        <Link to="/sign-in" replace className={buttonClass()}>
          Get a new link
        </Link>
      </div>
    </>
  )
}
