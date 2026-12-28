import { QrIcon } from '../icons'
import './ScanQrStub.css'

/** The other way to a public record: at the event, the phone's own camera reads the projector's
 * QR code. There's no scanner in the app (the site allows no camera: public/_headers). */
export function ScanQrStub() {
  // TODO(#124): use TicketStub
  return (
    <div className="scan-qr">
      <div className="scan-qr__body">
        <p className="scan-qr__title">At the event?</p>
        <p className="muted">Scan the QR code on the projector with your phone’s camera. It opens the same public record.</p>
      </div>
      <div className="scan-qr__stub" aria-hidden="true">
        <QrIcon size={26} />
      </div>
    </div>
  )
}
