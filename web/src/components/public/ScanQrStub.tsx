import { QrIcon } from '../icons'
import { TicketStub } from '../ui/TicketStub'
import './ScanQrStub.css'

/** The other way to a public record: at the event, the phone's own camera reads the projector's
 * QR code. There's no scanner in the app (the site allows no camera: public/_headers). */
export function ScanQrStub() {
  return (
    <TicketStub className="scan-qr" stub={<QrIcon size={26} />} decorativeStub>
      <p className="scan-qr__title">At the event?</p>
      <p className="muted">Scan the QR code on the projector with your phone’s camera. It opens the same public record.</p>
    </TicketStub>
  )
}
