import { type FormEvent, type ReactNode, useContext, useEffect } from 'react'
import { Link } from 'react-router'

import { ArrowLeftIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { buttonClass } from '../components/ui/buttonClass'

import { PageMain } from '../components/PageMain'
import { useCrumbSub } from '../layouts/crumb'
import { usePageTitle } from '../seo/title'

import { SetupContext } from './context'
import { Stepper } from './Stepper'
import { CheckoutNote } from './UpgradeCallout'
import { STEPS, type StepPath, stepNumber } from './steps'
import { YourBowl } from './YourBowl'
import './setup.css'

/** One setup screen: the stepper, the heading with which step it is, where an Event Pass payment
 * stands (in an event's setup), the step's content, then
 * Continue and Back, with the "Your bowl" card beside them (above them on narrow screens). The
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
  const at = stepNumber(step)
  // Outside an event's setup (a new event) there is nothing done yet.
  const setup = useContext(SetupContext)
  const reach = setup?.reach
  useEffect(() => reach?.(step), [reach, step])
  const whereInSetup = `Setting up · step ${at} of ${STEPS.length}`
  useCrumbSub(whereInSetup)
  usePageTitle(whereInSetup, setup?.event.name)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!busy && !continueDisabled) onContinue()
  }
  return (
    <PageMain className="page setup">
      <div className="setup__layout">
        <div className="setup__main">
          <Stepper current={step} eventId={eventId} doneThrough={setup?.doneThrough} />
          <form className="setup__form" onSubmit={submit} noValidate>
            <div className="setup__heading">
              <p className="page-eyebrow">
                Step {at} of {STEPS.length} · {STEPS[at - 1].name}
              </p>
              <h1 className="setup__title">{title}</h1>
              <p className="setup__intro">{intro}</p>
            </div>
            {setup && (
              <CheckoutNote status={setup.checkoutNote} event={setup.event} onDismiss={setup.dismissCheckoutNote} />
            )}
            {children}
            {error && (
              <p role="alert" className="alert">
                {error}
              </p>
            )}
            <div className="setup__footer">
              <Button type="submit" size="large" disabled={continueDisabled} aria-busy={busy || undefined}>
                {continueIcon}
                {continueLabel}
              </Button>
              <Link to={back} className={buttonClass('ghost', 'large')}>
                {backLabel === 'Back' && <ArrowLeftIcon />}
                {backLabel}
              </Link>
              {footnote && <p className="small muted setup__footnote">{footnote}</p>}
            </div>
          </form>
        </div>
        <YourBowl step={step} />
      </div>
    </PageMain>
  )
}
