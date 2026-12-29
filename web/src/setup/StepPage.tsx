import type { FormEvent, ReactNode } from 'react'
import { Link } from 'react-router'

import { ArrowLeftIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { buttonClass } from '../components/ui/buttonClass'

import { Stepper } from './Stepper'
import type { StepPath } from './steps'
import './setup.css'
import { PageMain } from '../components/PageMain'

/** One setup screen: the stepper, the heading, the step's content, then Continue and Back. The
 * whole step is a form, so Enter continues. */
export function StepPage({
  step,
  eventId,
  title,
  intro,
  error,
  busy = false,
  continueLabel = 'Continue',
  continueIcon,
  continueDisabled = false,
  back,
  backLabel = 'Back',
  footnote,
  onContinue,
  children,
}: {
  step: StepPath
  eventId?: string
  title: string
  intro: string
  /** A failure that isn't about one field, shown above the buttons. */
  error?: string | null
  busy?: boolean
  continueLabel?: string
  continueIcon?: ReactNode
  continueDisabled?: boolean
  /** Where Back goes. */
  back: string
  backLabel?: string
  /** A short note after the buttons, such as why Continue is disabled. */
  footnote?: ReactNode
  onContinue: () => void
  children: ReactNode
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!busy && !continueDisabled) onContinue()
  }
  return (
    <PageMain className="page setup">
      <Stepper current={step} eventId={eventId} />
      <form className="setup__form" onSubmit={submit} noValidate>
        <div className="setup__heading">
          <h1 className="heading-1">{title}</h1>
          <p className="muted">{intro}</p>
        </div>
        {children}
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
        <div className="setup__footer">
          <Button type="submit" disabled={continueDisabled} aria-busy={busy || undefined}>
            {continueIcon}
            {continueLabel}
          </Button>
          <Link to={back} className={buttonClass('ghost')}>
            {backLabel === 'Back' && <ArrowLeftIcon />}
            {backLabel}
          </Link>
          {footnote && <p className="small muted">{footnote}</p>}
        </div>
      </form>
    </PageMain>
  )
}
