import { Link } from 'react-router'

import { CONTACT } from '../../setup/plan'
import { ExternalLink } from '../ExternalLink'
import { LegalPage, Section } from './LegalPage'
import { LAST_UPDATED, OPERATOR } from './operator'
import { SUBPROCESSORS } from './subprocessors'

const mail = <a href={`mailto:${CONTACT}`}>{CONTACT}</a>

/** The privacy notice: what Glassbowl keeps about organisers, operators and entrants, why, for how
 * long, who else sees it, and how to use your rights. Public, and needs no server. */
export function Privacy() {
  return (
    <LegalPage
      eyebrow="Privacy"
      updated={LAST_UPDATED.privacy}
      title="Privacy notice"
      lead="What Glassbowl keeps about you, why, for how long, and what you can do about it."
    >
      <Section id="who" title="Who we are">
        <p>
          Glassbowl is run by {OPERATOR.name}, an individual based in {OPERATOR.city}, {OPERATOR.country}. “We” and
          “us” below mean the operator of Glassbowl. You can reach us at {mail} about anything in this notice.
        </p>
      </Section>

      <Section id="roles" title="Who decides what happens to your data">
        <ul>
          <li>
            <strong>Organisers and operators (people with an account):</strong> we decide how your account data is used,
            so we are its controller.
          </li>
          <li>
            <strong>Entrants (people on an entry list):</strong> the organiser who uploaded the list decides why it is
            used, so the organiser is the controller and we process it on their behalf, under our{' '}
            <Link to="/dpa">data processing terms</Link>. Questions about why you are on a list, or requests to change or
            remove your details, go to the organiser first.
          </li>
          <li>
            <strong>Buyers of an Event Pass:</strong> Polar (polar.sh), our reseller and merchant of record, collects
            your billing and payment details and is their controller under its own privacy policy. To fill in its payment
            page for you, we send Polar the email address you signed in with, which you can change there. When an order is paid,
            Polar sends us its record; we keep only the order’s ID, amount and currency, and whether it was refunded or
            disputed, and discard the rest.
          </li>
        </ul>
      </Section>

      <Section id="what" title="What we keep and why">
        <table>
          <thead>
            <tr>
              <th scope="col">Data</th>
              <th scope="col">Why</th>
              <th scope="col">Legal basis (GDPR)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Your email address, and when you signed up and first signed in</td>
              <td>To sign you in with one-time codes and links and to send invites</td>
              <td>Contract</td>
            </tr>
            <tr>
              <td>
                Sign-in codes, links and sessions, stored only as fingerprints (hashes); a sign-in record keeps your
                email address, and how many times its code was tried, until it’s used or expires
              </td>
              <td>To keep you signed in, for up to 30 days</td>
              <td>Contract</td>
            </tr>
            <tr>
              <td>Your events: name, date, organiser name, rounds, prizes, logo</td>
              <td>To run your draws</td>
              <td>Contract</td>
            </tr>
            <tr>
              <td>Who is an owner or operator of each event</td>
              <td>To decide who may do what</td>
              <td>Contract</td>
            </tr>
            <tr>
              <td>Your IP address, held briefly in memory and never stored by us</td>
              <td>To limit how often sign-in emails can be requested and codes tried, against abuse</td>
              <td>Legitimate interests (security)</td>
            </tr>
            <tr>
              <td>The event’s public record (see below)</td>
              <td>So anyone can check the draw</td>
              <td>Legitimate interests (verifiable draws), and the organiser’s instructions</td>
            </tr>
            <tr>
              <td>Payment records: order ID, amount, currency, refunds</td>
              <td>To apply your Event Pass and keep accounts</td>
              <td>Contract, and legal obligation</td>
            </tr>
          </tbody>
        </table>
        <p>We don’t sell your data, show ads or build profiles, and we have no analytics or tracking.</p>
      </Section>

      <Section id="entrants" title="If you are on an entry list">
        <p>
          An organiser uploads a list of entries, usually a spreadsheet. Glassbowl keeps each row, and publishes only
          what a draw needs to be checked:
        </p>
        <ul>
          <li>
            <strong>Published:</strong> each entry’s ID (the column the organiser picked, or an ID such as GB-0001 that
            Glassbowl assigns), a fingerprint of the row’s other columns, and which IDs won.
          </li>
          <li>
            <strong>Not published:</strong> every other column, names included. They stay private to the event’s owner
            and operators, and the presenter shows the winners’ names on the projector at the event.
          </li>
        </ul>
        <p>
          The fingerprint is a SHA-256 hash of the row’s private columns: it proves the list wasn’t changed, and it
          can’t be turned back into the row directly. But it isn’t salted, so for a row that holds little, such as a
          name or a phone number alone, someone could find the value by trying likely guesses until one matches. That
          is why we treat the fingerprint as personal data (pseudonymous), not as anonymous.
        </p>
        <p>
          If an organiser picks a column such as an email address or a name as the entry ID, that column is published.
          Glassbowl warns organisers when the ID column looks personal.
        </p>
      </Section>

      <Section id="retention" title="How long we keep it">
        <ul>
          <li>
            <strong>Private columns of an entry list:</strong> deleted automatically after the event, 30 days after it by
            default. The owner can choose 0 to 365 days, or delete them at once. Automatic deletion runs while the app is
            in use, within about an hour of the due date; if nobody uses Glassbowl for a while, it happens with the next
            visit.
          </li>
          <li>
            <strong>Sign-in codes, links and sessions:</strong> a code and link work for 15 minutes and a session for 30 days; used and
            expired ones are deleted in the same way, within about an hour while the app is in use.
          </li>
          <li>
            <strong>Your account:</strong> until you delete it. Deleting it removes your email address, sessions and
            memberships, and the private entry data of events you own. Those events stay, with no owner, as public
            records: their name, date, organiser name, logo and draws remain visible, without your email. Their payment
            records stay too.
          </li>
          <li>
            <strong>Payment records:</strong> as long as tax and accounting law requires.
          </li>
          <li>
            <strong>The public record:</strong> kept permanently and never edited, so draws stay checkable. It holds the
            event’s name, date and organiser name, account IDs (never email addresses), entry IDs and their fingerprints
            (never names, unless an organiser chose a personal column as the ID), and payment amounts and refunds. The
            organiser name is published permanently, so organisers should use an organisation’s name where they can.
          </li>
        </ul>
        <p>
          Our database host’s free plan keeps a restore window of 6 hours, so deleted data can remain recoverable there
          for up to 6 hours.
        </p>
      </Section>

      <Section id="sharing" title="Who else sees it">
        <p>We use these services to run Glassbowl. Each handles data only to provide its service to us:</p>
        <table>
          <thead>
            <tr>
              <th scope="col">Service</th>
              <th scope="col">What for</th>
              <th scope="col">Where</th>
            </tr>
          </thead>
          <tbody>
            {SUBPROCESSORS.map((s) => (
              <tr key={s.name}>
                <td>{s.name}</td>
                <td>{s.role}</td>
                <td>{s.where}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Polar handles Event Pass payments as its own controller (see above). When you check a draw, your browser
          fetches the public random numbers straight from drand’s servers (<ExternalLink href="https://drand.love">drand.love</ExternalLink>
          ), which see your IP address as any website would; we send them nothing about you.
        </p>
      </Section>

      <Section id="transfers" title="Where your data goes">
        <p>
          Glassbowl’s data is stored in the EU, in Frankfurt. We operate it from {OPERATOR.country}, and some of the
          services above are based in, or reach your data from, other countries, including the United States. Where
          data leaves the EU, we rely on the safeguards those services offer, such as the European Commission’s
          standard contractual clauses.
        </p>
      </Section>

      <Section id="cookies" title="Cookies and storage">
        <ul>
          <li>
            <strong>One cookie,</strong> <code>glassbowl_session</code>, which keeps you signed in. It is strictly
            necessary, so we don’t ask for consent.
          </li>
          <li>
            If our network provider, Cloudflare, ever turns on bot protection for Glassbowl, it may set a short-lived
            security cookie (<code>__cf_bm</code>) to tell people from bots. It is strictly necessary too, and holds
            nothing that identifies you to us.
          </li>
          <li>
            <strong>Your browser’s storage</strong> remembers your light or dark theme choice, the projector’s theme, and,
            for a moment, a checkout you started. It never leaves your device.
          </li>
          <li>No analytics, advertising or tracking cookies, and our emails have no open or click tracking.</li>
        </ul>
      </Section>

      <Section id="rights" title="Your rights">
        <p>
          Under the EU’s GDPR and the Philippines’ Data Privacy Act of 2012 (Republic Act 10173), you can ask to see the
          data we hold about you, correct it, delete it, object to how we use it, take a copy with you, or limit its
          use.
        </p>
        <ul>
          <li>
            <strong>Delete your account</strong> yourself, from your account in the app.
          </li>
          <li>
            <strong>Organisers</strong> can delete an event’s private entry data at once, from the event, to act on an
            entrant’s request.
          </li>
          <li>
            <strong>Entrants:</strong> contact the organiser first, as they decide about their list. If you write to us,
            we will pass your request to the organiser and help them answer it.
          </li>
          <li>
            For anything else, email {mail}. We answer within one month.
          </li>
        </ul>
        <p>
          You can also complain to a data protection authority: in the EU, the one where you live or work; in the
          Philippines, the National Privacy Commission (privacy.gov.ph).
        </p>
      </Section>

      <Section id="security" title="How we protect it">
        <p>
          Every connection is encrypted. Sign-in uses one-time codes and links instead of passwords, and they and
          sessions are stored only as hashes; a code allows only a few wrong tries. Each organiser sees only their own events. The database grants the app no more than it
          needs, and the public record can only ever be added to. Card details never reach Glassbowl.
        </p>
      </Section>

      <Section id="children" title="Children">
        <p>
          Glassbowl is for organisers of events and isn’t directed at children under 16, who shouldn’t create an
          account. An entry list may include children when an organiser runs a draw for them; the organiser is
          responsible for having a lawful basis for that.
        </p>
      </Section>

      <Section id="changes" title="Changes">
        <p>
          If this notice changes, we update it here and change the date at the top. For changes that matter, we tell
          account holders by email first.
        </p>
      </Section>
    </LegalPage>
  )
}
