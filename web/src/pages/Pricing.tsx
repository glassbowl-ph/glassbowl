import { Link } from 'react-router'

import { TickIcon } from '../components/icons'
import { PlanTicket } from '../components/public/PlanTicket'
import { EVENT_PASS_PLAN, FREE_PLAN, LARGER_EVENTS, PLAN_COMPARISON } from '../components/public/plans'
import { PublicFooter, PublicNav } from '../components/public/PublicNav'
import { Receipt, ReceiptRows } from '../components/public/Receipt'
import { buttonClass } from '../components/ui/buttonClass'
import './Pricing.css'

/** What checking a draw costs: nothing, line by line. */
const CHECK_COSTS = [
  ['Re-run every batch', '$0.00'],
  ['Check every random number', '$0.00'],
  ['Compare the winners', '$0.00'],
] as const

/** Screen 7.1: what each plan costs and allows (pricing.html). Public, and needs no server. There's
 * no plan above the Event Pass yet (#74, #50): one quiet line says so, with nothing to click. */
export function Pricing() {
  return (
    <div className="pricing">
      <PublicNav />
      <main id="main">
        <header className="pricing__hero">
          <p className="page-eyebrow">Pricing</p>
          <h1 className="hero pricing__headline">
            Pay per event. <em>Small ones are free.</em>
          </h1>
          <p className="pricing__lead">
            No subscription. Checking a draw is never paywalled: anyone can check any draw, on every plan.
          </p>
        </header>
        <div className="pricing__inner">
          <ul className="pricing__plans" aria-label="Plans">
            <PlanTicket
              as="li"
              plan={FREE_PLAN}
              nameAs="h2"
              action={
                <Link to="/sign-in" className={buttonClass('secondary')}>
                  Start free
                </Link>
              }
            />
            <PlanTicket
              as="li"
              plan={EVENT_PASS_PLAN}
              nameAs="h2"
              action={
                <Link to="/sign-in" className={buttonClass('primary')}>
                  Buy Event Pass · {EVENT_PASS_PLAN.price}
                </Link>
              }
            />
          </ul>
          <p className="pricing__later">
            <strong>{LARGER_EVENTS.question}</strong> {LARGER_EVENTS.answer}
          </p>
          <p className="pricing__footnote">
            Prices in US$. Polar (polar.sh), our reseller and the merchant of record, adds any VAT or sales tax due where
            you are, and handles payments and refunds. A pass belongs to one event once its list is locked in.
          </p>
        </div>

        <section className="pricing__section" aria-labelledby="compare-title">
          <div className="pricing__inner">
            <p className="page-eyebrow">Side by side</p>
            <h2 id="compare-title" className="display pricing__heading">
              What each plan allows
            </h2>
            <div className="pricing-compare" role="region" aria-labelledby="compare-title" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="visually-hidden">What</span>
                    </th>
                    <th scope="col">{FREE_PLAN.name}</th>
                    <th scope="col" className="pricing-compare__pass">
                      {EVENT_PASS_PLAN.name}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {PLAN_COMPARISON.map(({ what, free, pass }) => (
                    <tr key={what}>
                      <th scope="row">{what}</th>
                      <td>{free}</td>
                      <td className="pricing-compare__pass">{pass}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section className="pricing__section pricing__section--band" aria-labelledby="free-title">
          <div className="pricing__inner pricing-free">
            <div>
              <p className="page-eyebrow">Never paywalled</p>
              <h2 id="free-title" className="display pricing__heading">
                Checking a draw costs nothing. Ever.
              </h2>
              <p className="pricing__lead">
                Anyone can check any draw, on every plan, free: scan the QR code on the projector and re-run every draw
                on their own phone.
              </p>
            </div>
            <Receipt
              label="What a check costs"
              head={['Check a draw', 'Any plan']}
              foot={
                <p className="pricing-free__total">
                  <span>Total</span>
                  <strong>
                    <TickIcon size={20} />
                    Free
                  </strong>
                </p>
              }
            >
              <ReceiptRows rows={CHECK_COSTS} />
            </Receipt>
          </div>
        </section>

        <p className="pricing__more">
          More questions? <Link to="/faq">Read the FAQ →</Link>
        </p>
      </main>
      <PublicFooter />
    </div>
  )
}
