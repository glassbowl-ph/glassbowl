import { Link } from 'react-router'

import { PublicPage } from '../components/public/PublicPage'
import { RecordLinkForm } from '../components/public/RecordLinkForm'
import { ScanQrStub } from '../components/public/ScanQrStub'
import { HOW_IT_WORKS } from '../components/public/sections'
import './Check.css'

/** "Check a draw" (check.html): one task, finding an event's public record. A pasted link opens
 * ``/v/<id>`` with no lookup first (an ID with no event lands on the record's own "no record here"
 * state), and at the event the phone's own camera reads the projector's QR code. Public and static:
 * it never calls the API, so it never wakes it. */
export function Check() {
  return (
    <PublicPage className="public-inner check">
      <div className="check__column">
        <p className="page-eyebrow">Check a draw</p>
        <h1 className="hero check__title">Find an event’s public record</h1>
        <p className="lead check__lead">
          Every Glassbowl draw has a public record: the winners, the locked-in list and the public random numbers.
          Paste its link to open it and re-run every draw on your own device.
        </p>
        <div className="record-link-card check__card">
          <RecordLinkForm />
        </div>
        <div className="check__scan">
          <ScanQrStub />
        </div>
        <p className="check__more">
          <Link to={HOW_IT_WORKS}>How checking a draw works →</Link>
        </p>
        <p className="check__free small muted">Checking is free for anyone, on every plan.</p>
      </div>
    </PublicPage>
  )
}
