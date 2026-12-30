import { useState } from 'react'

import { apiUrl, type EventSummary, removeLogo, uploadLogo } from '../api'
import { DropZone } from '../components/ui/controls'
import { Button } from '../components/ui/Button'
import { messageOf } from '../lib/errorMessages'

import { CheckoutNote, UpgradeCallout } from './UpgradeCallout'
import { type CheckoutReturn, paying } from './useCheckoutReturn'

const ACCEPT = '.png,.svg,image/png,image/svg+xml'

/** The presenter's logo: on a paid plan, upload, replace or remove it; on Free, the projector
 * shows "Powered by Glassbowl" and the Event Pass is offered, unless a ``checkout`` is paying. */
export function LogoSection({
  event,
  onChange,
  checkout,
}: {
  event: EventSummary
  onChange: (event: EventSummary) => void
  checkout: CheckoutReturn
}) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true)
    setFailure(null)
    try {
      onChange({ ...event, logo: await action() })
    } catch (error) {
      setFailure(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="logo-section" aria-labelledby="logo-heading">
      <h2 id="logo-heading" className="heading-3 logo-section__title">
        On the projector
      </h2>
      <CheckoutNote status={checkout} event={event} />
      {!event.limits.logo ? (
        <UpgradeCallout event={event} limit={{ kind: 'logo' }} step="details" pending={paying(checkout)} />
      ) : (
        <>
          {event.logo && (
            <div className="logo-section__preview">
              <img src={apiUrl(event.logo)} alt="Your logo, as the projector shows it" />
              <Button variant="ghost" size="small" disabled={busy} onClick={() => void run(async () => {
                await removeLogo(event.id)
                return null
              })}>
                Remove
              </Button>
            </div>
          )}
          {event.logo && (
            <p className="small muted">
              A new or removed logo reaches the projector within a minute. Copies of an old one can stay in browser and
              network caches, so check the file before you upload it.
            </p>
          )}
          <DropZone
            accept={ACCEPT}
            note="Your logo instead of “Powered by Glassbowl” · PNG or SVG, up to 256 KB"
            disabled={busy}
            onFile={(file) => void run(async () => (await uploadLogo(event.id, file)).url)}
          />
          {failure && (
            <p role="alert" className="alert">
              {failure}
            </p>
          )}
        </>
      )}
    </section>
  )
}
