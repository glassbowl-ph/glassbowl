import { Link } from 'react-router'

import { CONTACT, EVENT_PASS_ENTRIES, EVENT_PASS_PRICE, FREE_ENTRIES, FREE_LIVE_EVENTS, FREE_ROUNDS } from '../../setup/plan'
import { ExternalLink } from '../ExternalLink'
import { SOURCES } from '../sources'
import { LegalPage, Section } from './LegalPage'
import { LAST_UPDATED, OPERATOR } from './operator'

const count = (n: number) => n.toLocaleString('en-US')
const mail = <a href={`mailto:${CONTACT}`}>{CONTACT}</a>

/** The terms of use, for everyone who uses Glassbowl; organisers also agree to the data
 * processing terms. Public, and needs no server. */
export function Terms() {
  return (
    <LegalPage
      eyebrow="Terms"
      updated={LAST_UPDATED.terms}
      title="Terms of use"
      lead="The rules for using Glassbowl. By creating an account or running a draw, you agree to them."
    >
      <Section id="service" title="The service">
        <p>
          Glassbowl (glassbowl.app) is a hosted tool for running prize draws at events, with results anyone can check.
          It is run by {OPERATOR.name}, an individual based in {OPERATOR.city}, {OPERATOR.country}: “we” and “us”
          below. Checking a draw needs no account and is free for everyone.
        </p>
      </Section>

      <Section id="accounts" title="Your account">
        <ul>
          <li>You sign in with a one-time code or link sent to your email, so keep your email account secure.</li>
          <li>You must be at least 16, and old enough to agree to these terms where you live.</li>
          <li>You are responsible for what happens under your account, including what operators you invite do.</li>
          <li>You can delete your account at any time from the app.</li>
        </ul>
      </Section>

      <Section id="organisers" title="If you run a draw">
        <p>You are the organiser of your draw, and Glassbowl is a tool you use. You are responsible for:</p>
        <ul>
          <li>
            <strong>Its legality:</strong> raffles, lotteries and prize draws are regulated in many places. Getting any
            licence, permit or approval your draw needs, following its rules, and any tax on prizes or proceeds are up
            to you.
          </li>
          <li>
            <strong>Its rules and prizes:</strong> who may enter, what they win, and handing prizes over.
          </li>
          <li>
            <strong>Your entry list:</strong> you need a lawful basis to use the personal data in it and must tell your
            entrants how it’s used, including that the entry ID column, a fingerprint of each row and the winners are
            published. Upload only data you are allowed to share with us. We process it on your behalf under our{' '}
            <Link to="/dpa">data processing terms</Link>, which form part of these terms.
          </li>
          <li>
            <strong>What you decide during the draw:</strong> redraws, voids and their reasons are recorded publicly.
          </li>
        </ul>
      </Section>

      <Section id="use" title="Acceptable use">
        <p>Don’t use Glassbowl to:</p>
        <ul>
          <li>run a draw that is illegal where it takes place, or mislead entrants about one;</li>
          <li>upload data you have no right to, or content that is unlawful or infringes others’ rights;</li>
          <li>try to get into other people’s events or accounts, or disrupt or overload the service;</li>
          <li>get around the plans’ limits, for example by splitting one event into several.</li>
        </ul>
      </Section>

      <Section id="plans" title="Plans and payment">
        <ul>
          <li>
            <strong>Free:</strong> up to {count(FREE_ENTRIES)} entries and {FREE_ROUNDS} rounds per event, {FREE_LIVE_EVENTS}{' '}
            live events at a time, with “Powered by Glassbowl” on screen.
          </li>
          <li>
            <strong>Event Pass:</strong> {EVENT_PASS_PRICE} per event, paid once, for up to {count(EVENT_PASS_ENTRIES)}{' '}
            entries. A pass belongs to one event once its list is locked in.
          </li>
          <li>
            Polar (polar.sh) sells the Event Pass as our reseller and merchant of record, under its own terms. It takes
            the payment, adds any VAT or sales tax due where you are, and handles refunds and disputes. A full refund
            before the list is locked in puts the event back on Free.
          </li>
          <li>Checking a draw is never paid for, on any plan.</li>
        </ul>
        <p>If we change prices, the change applies to passes bought afterwards.</p>
      </Section>

      <Section id="record" title="The public record">
        <p>
          Every event has a public record: the event’s name, date and organiser name, the members’ account IDs, its list
          fingerprint, each batch’s commitment, the random numbers, winners, redraws and voids, and payment amounts and
          refunds. It is how anyone can check a draw, so it is permanent: it can’t be edited or deleted, even if you
          delete your event data or your account. The organiser name you give is published permanently, so use an
          organisation’s name where you can.
        </p>
      </Section>

      <Section id="availability" title="Availability">
        <p>
          We run Glassbowl with care, but we don’t promise it will always be available or free of errors: it runs on
          hosting that may take a moment to wake up, and maintenance or outages happen. Check that it works for your
          event before you rely on it.
        </p>
        <p>
          Draws use public random numbers from drand. If one doesn’t arrive in time, the batch is voided on the record
          and drawn again with a later number.
        </p>
      </Section>

      <Section id="code" title="The code">
        <p>
          Glassbowl’s source code is public on <ExternalLink href={SOURCES.repo}>GitHub</ExternalLink>, so anyone can
          read how it works and check a draw with it. The parts for checking draws are open source under the Apache
          License 2.0, so anyone can use them, change them and build their own checker: the algorithm’s specification,
          its test vectors, its Python and TypeScript implementations and the command-line verifier. The rest, the
          service itself, is public to read but not licensed for reuse. The Glassbowl name and logo are ours.
        </p>
      </Section>

      <Section id="liability" title="Our responsibility">
        <p>
          We provide Glassbowl “as is”. As far as the law allows, we aren’t liable for indirect or consequential loss,
          such as lost profits or a draw that had to be rerun, and our total liability to you is limited to what you
          paid us in the 12 months before the claim. Nothing here limits liability that can’t be limited by law, or
          your rights as a consumer where you live.
        </p>
      </Section>

      <Section id="ending" title="Ending">
        <p>
          You can stop using Glassbowl and delete your account at any time. We may suspend or close an account that
          breaks these terms, telling you why unless the law or safety prevents it. The public record stays either way.
        </p>
      </Section>

      <Section id="law" title="Law and disputes">
        <p>
          These terms are governed by the laws of the Philippines, and disputes go to the courts of the Philippines.
          If you are a consumer, you also keep the protection of the mandatory laws of the country where you live, and
          can bring a claim there.
        </p>
      </Section>

      <Section id="changes" title="Changes">
        <p>
          We may update these terms. We change the date at the top, and tell account holders by email before a change
          that matters takes effect. Using Glassbowl after that means you accept the new terms.
        </p>
      </Section>

      <Section id="contact" title="Contact">
        <p>
          Questions about these terms: {mail}. How we handle personal data is in the <Link to="/privacy">privacy
          notice</Link>.
        </p>
      </Section>
    </LegalPage>
  )
}
