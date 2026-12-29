import { useRef, useState } from 'react'

import { NumberBall } from '../../components/public/NumberBall'
import { PublicFooter, PublicNav } from '../../components/public/PublicNav'
import { RecordLinkForm } from '../../components/public/RecordLinkForm'
import { ScanQrStub } from '../../components/public/ScanQrStub'
import { Button } from '../../components/ui/Button'
import { Group } from './Group'
import './frames.css'

/** Links to paste into the record link field, one for each thing it can say. */
const TRY_LINKS = [
  { label: 'Nothing', link: '' },
  { label: 'An event name', link: 'spring-fair' },
  { label: 'A cut-short link', link: 'https://glassbowl.app/v/3f2b8c1e-9a4d' },
  { label: 'A record link', link: 'https://glassbowl.app/v/3f2b8c1e-9a4d-4e7f-b6c2-1d5e8f9a0b3c' },
] as const

/** The public pages' shared pieces: the header wide and on a phone, the footer, and the way to a
 * public record. */
export function PublicSection() {
  return (
    <>
      <Group title="Public header · 1,200 px">
        <div className="design-frame__scroll">
          <div className="design-frame design-frame--wide">
            <PublicNav />
          </div>
        </div>
      </Group>
      <Group title="Public header · on the sign-in page, without its own way in">
        <div className="design-frame__scroll">
          <div className="design-frame design-frame--wide">
            <PublicNav wayIn={false} />
          </div>
        </div>
      </Group>
      <Group title="Public header · 390 px phone (open the menu)">
        <div className="design-frame design-frame--phone">
          <PublicNav />
        </div>
      </Group>
      <Group title="Public footer">
        <div className="design-frame">
          <PublicFooter />
        </div>
      </Group>
      <Group title="Record link field">
        <TryRecordLink />
      </Group>
      <Group title="Scan the QR code">
        <ScanQrStub />
      </Group>
      <Group title="Number balls · small, medium, large, current">
        <div className="preview__row">
          <NumberBall n={1} size="small" />
          <NumberBall n={2} />
          <NumberBall n={3} size="large" />
          <NumberBall n={4} size="large" current />
        </div>
      </Group>
    </>
  )
}

/** The field, filled and submitted by a click, so each message shows as a visitor would see it. */
function TryRecordLink() {
  const box = useRef<HTMLDivElement>(null)
  const [opened, setOpened] = useState<string | null>(null)
  const paste = (link: string) => {
    const form = box.current?.querySelector('form')
    const input = form?.querySelector('input')
    if (!form || !input) return
    input.value = link
    setOpened(null)
    form.requestSubmit()
  }
  return (
    <>
      <div className="preview__row">
        <span className="small muted">Paste:</span>
        {TRY_LINKS.map(({ label, link }) => (
          <Button key={label} variant="secondary" size="small" onClick={() => paste(link)}>
            {label}
          </Button>
        ))}
      </div>
      <div ref={box}>
        <RecordLinkForm onOpen={setOpened} />
      </div>
      {opened && <p className="small muted">Opens the record for event {opened}.</p>}
    </>
  )
}
