import { Link } from 'react-router'

import { TickIcon, TicketIcon } from '../components/icons'
import { PoolBand } from '../components/PoolMotif'
import { PublicFooter, PublicNav } from '../components/public/PublicNav'
import { buttonClass } from '../components/ui/buttonClass'
import { EVENT_PASS_ENTRIES, EVENT_PASS_PRICE, FREE_ENTRIES, FREE_LIVE_EVENTS, FREE_ROUNDS } from '../setup/plan'
import './Pricing.css'

const count = (n: number) => n.toLocaleString('en-US')

type Plan = {
  name: string
  ticket?: boolean
  price: string
  per?: string
  features: string[]
  /** No ``to``: not available yet, so a muted price and a disabled button. */
  action: { label: string; to?: string; primary?: boolean }
  featured?: boolean
}

const PLANS: Plan[] = [
  {
    name: 'Free',
    price: '$0',
    per: `up to ${count(FREE_ENTRIES)} entries`,
    features: [
      `Up to ${count(FREE_ENTRIES)} entries`,
      `Up to ${FREE_ROUNDS} rounds`,
      `${FREE_LIVE_EVENTS} live events at a time`,
      'Anyone can check every draw',
      '“Powered by Glassbowl” on screen',
    ],
    action: { label: 'Start free', to: '/sign-in' },
  },
  {
    name: 'Event Pass',
    ticket: true,
    price: EVENT_PASS_PRICE,
    per: 'per event',
    features: [
      `Up to ${count(EVENT_PASS_ENTRIES)} entries`,
      'Unlimited rounds',
      'Invite helpers to run the draw',
      'Your logo on the projector',
      'Everything in Free',
    ],
    action: { label: `Buy Event Pass · ${EVENT_PASS_PRICE}`, to: '/sign-in', primary: true },
    featured: true,
  },
  {
    // Custom plans come back once designed (#50): shown, but nothing to click.
    name: 'Larger events',
    ticket: true,
    price: 'Coming soon',
    features: [
      `More than ${count(EVENT_PASS_ENTRIES)} entries`,
      'Unlimited rounds',
      'Invite helpers to run the draw',
      'Your logo on the projector',
      'Everything in Free',
    ],
    action: { label: 'Not available yet' },
  },
]

/** Screen 7.1: what each plan costs and allows. Public, and needs no server. */
export function Pricing() {
  return (
    <div className="pricing">
      <PublicNav />
      <main id="main">
        <header className="pricing__hero">
          <p className="pricing__eyebrow">Pricing</p>
          <h1 className="pricing__headline">Pay per event. Small ones are free.</h1>
          <p className="pricing__lead">
            No subscription. Checking a draw is never paywalled: anyone can check any draw, on every plan.
          </p>
        </header>
        <ul className="pricing__plans">
          {PLANS.map((plan) => (
            <li key={plan.name} className={plan.featured ? 'plan plan--featured' : 'plan'}>
              <h2 className="plan__name">
                {plan.ticket && <TicketIcon size={20} />}
                {plan.name}
              </h2>
              <p className="plan__price">
                <span className={plan.action.to ? 'plan__amount' : 'plan__amount plan__amount--soon'}>{plan.price}</span>
                {plan.per && <span className="plan__per"> {plan.per}</span>}
              </p>
              <ul className="plan__features">
                {plan.features.map((feature) => (
                  <li key={feature}>
                    <TickIcon size={20} />
                    {feature}
                  </li>
                ))}
              </ul>
              {plan.action.to ? (
                <Link to={plan.action.to} className={buttonClass(plan.action.primary ? undefined : 'secondary')}>
                  {plan.action.label}
                </Link>
              ) : (
                <button type="button" className={buttonClass('secondary')} disabled>
                  {plan.action.label}
                </button>
              )}
            </li>
          ))}
        </ul>
        <p className="pricing__footnote">
          Prices in US$. Polar (polar.sh), our reseller and the merchant of record, adds any VAT or sales tax due where
          you are, and handles payments and refunds. A pass belongs to one event once its list is locked in.
        </p>
      </main>
      <PoolBand className="pricing__pool" />
      <PublicFooter />
    </div>
  )
}
