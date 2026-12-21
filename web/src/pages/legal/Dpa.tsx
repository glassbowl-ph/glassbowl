import { Link } from 'react-router'

import { CONTACT } from '../../setup/plan'
import { LegalPage, Section } from './LegalPage'
import { LAST_UPDATED, OPERATOR } from './operator'
import { SUBPROCESSORS } from './subprocessors'

const mail = <a href={`mailto:${CONTACT}`}>{CONTACT}</a>

/** The data processing terms (Article 28 GDPR) between an organiser, the controller of their entry
 * list, and Glassbowl, its processor. Part of the terms of use. Public, and needs no server. */
export function Dpa() {
  return (
    <LegalPage
      eyebrow="Data processing"
      updated={LAST_UPDATED.dpa}
      title="Data processing terms"
      lead={
        <>
          How we handle the entry lists organisers upload. These terms form part of the{' '}
          <Link to="/terms">terms of use</Link> and apply whenever an entry list holds personal data.
        </>
      }
    >
      <Section id="parties" title="Who is who">
        <p>
          You, the organiser who uploads an entry list, are the <strong>controller</strong> of the personal data in it.
          {` ${OPERATOR.name}`}, who runs Glassbowl ({OPERATOR.city}, {OPERATOR.country}), is your{' '}
          <strong>processor</strong>: “we” below. These terms meet Article 28 of the EU’s GDPR and the Philippines’ Data
          Privacy Act of 2012.
        </p>
      </Section>

      <Section id="scope" title="What we process, and why">
        <ul>
          <li>
            <strong>Purpose and nature:</strong> storing your entry list, drawing winners from it, showing them to you,
            your operators and on your projector, and publishing the parts needed to check the draw.
          </li>
          <li>
            <strong>Data subjects:</strong> the people (or tickets) on your list.
          </li>
          <li>
            <strong>Personal data:</strong> whatever columns your list holds, such as names, email addresses or ticket
            numbers. Don’t upload special categories of data (health, religion and so on) or more than the draw needs.
          </li>
          <li>
            <strong>Published:</strong> the entry ID column, a SHA-256 fingerprint of each row’s other columns, and the
            winners’ IDs, on the event’s permanent public record. The fingerprint isn’t salted, so a row holding little
            (a name or phone number alone) could be found by guessing; treat it as pseudonymous personal data.
          </li>
          <li>
            <strong>Duration:</strong> from upload until the private columns are deleted: after the event, by the
            retention period you set (30 days by default, up to 365), or sooner when you delete them. Automatic deletion
            runs while the app is in use, within about an hour of the due date; after a quiet spell, with the next visit.
          </li>
        </ul>
      </Section>

      <Section id="instructions" title="Your instructions">
        <p>
          We process the list only to provide Glassbowl as described, and on your documented instructions: these terms
          and what you set in the app. The app’s tools are how you give most instructions:
        </p>
        <ul>
          <li>the event’s retention period, which deletes the private columns automatically;</li>
          <li>deleting an event’s private entry data at once;</li>
          <li>choosing the entry ID column, which decides what is published;</li>
          <li>removing operators, and deleting your account.</li>
        </ul>
        <p>
          If an instruction would, in our view, break data protection law, we tell you. If the law requires us to
          process the data otherwise, we tell you first unless the law forbids it.
        </p>
      </Section>

      <Section id="obligations" title="What we commit to">
        <ul>
          <li>
            <strong>Confidentiality:</strong> only the operator of Glassbowl has access to the data, and is bound to keep
            it confidential.
          </li>
          <li>
            <strong>Security:</strong> encrypted connections, data stored in the EU (Frankfurt), each organiser’s events
            visible only to their own owner and operators, a database role with no more rights than it needs, sign-in
            by one-time codes and links stored only as hashes, and an append-only public record.
          </li>
          <li>
            <strong>Rights requests:</strong> we pass on any request from an entrant that reaches us, and help you answer
            it. You can act on most of them in the app yourself.
          </li>
          <li>
            <strong>Assistance:</strong> we give you the information you reasonably need for security, breach
            notification, data protection impact assessments and consultation with an authority.
          </li>
          <li>
            <strong>Breaches:</strong> we tell you without undue delay, and within 48 hours of becoming aware of a
            breach affecting your data, with what we know and what we are doing about it.
          </li>
          <li>
            <strong>Deletion:</strong> at the end of processing, the private columns are deleted; our database host’s
            free-plan restore window keeps them recoverable for up to 6 hours more. The public record stays, as described above.
          </li>
          <li>
            <strong>Audits:</strong> we make available the information needed to show we meet these terms, including
            the public source code, and answer reasonable questions at {mail}.
          </li>
        </ul>
      </Section>

      <Section id="subprocessors" title="Sub-processors">
        <p>
          You authorise us to use these sub-processors. We bind each to data protection terms that protect your data as
          these do, and remain responsible for them. We announce a new one here at least 30 days before it starts, and
          you can object by email; if we can’t resolve it, you can stop using Glassbowl.
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">Sub-processor</th>
              <th scope="col">Service</th>
              <th scope="col">Data</th>
              <th scope="col">Where</th>
            </tr>
          </thead>
          <tbody>
            {SUBPROCESSORS.map((s) => (
              <tr key={s.name}>
                <td>{s.name}</td>
                <td>{s.role}</td>
                <td>{s.data}</td>
                <td>{s.where}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section id="transfers" title="Transfers outside the EU">
        <p>
          Entry lists are stored in the EU. We operate Glassbowl from {OPERATOR.country}, and some sub-processors reach
          data from other countries. Where data leaves the EU, we rely on an adequacy decision or the European
          Commission’s standard contractual clauses.
        </p>
      </Section>

      <Section id="questions" title="Questions">
        <p>
          Email {mail}. How we handle account holders’ own data is in the <Link to="/privacy">privacy notice</Link>.
        </p>
      </Section>
    </LegalPage>
  )
}
