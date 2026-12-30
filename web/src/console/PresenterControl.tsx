import { ProjectorIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { openPresenter, type PresenterStatus } from '../presenter/channel'
import { presenterPath } from '../paths'

/** The name ``openPresenter`` gives the presenter window, so the console can find it again. */
const windowName = (eventId: string) => `glassbowl-presenter-${eventId}`

/** Brings the open presenter window to the front without reloading it: an empty address finds the
 * window by its name and leaves it as it is. If the browser can't find it (it was opened from
 * another tab), it opens a blank one instead, which then loads the presenter. */
function bringPresenterToFront(eventId: string): void {
  const found = window.open('', windowName(eventId), 'popup')
  if (!found) return
  try {
    if (found.location.href === 'about:blank') found.location.replace(presenterPath(eventId))
  } catch {
    // Not readable: it's on another page, so leave it be.
  }
  found.focus()
}

/** The console's presenter control: Open presenter window while none is open; once one answers
 * over the channel, that the projector is connected, and Bring to front. */
export function PresenterControl({ eventId, presenter }: { eventId: string; presenter: PresenterStatus | null }) {
  if (!presenter) {
    return (
      <Button variant="secondary" size="small" onClick={() => openPresenter(eventId)}>
        <ProjectorIcon />
        Open presenter window
      </Button>
    )
  }
  return (
    <span className="console-presenter">
      <span className={presenter.online ? 'console-presenter__state' : 'console-presenter__state console-presenter__state--lost'}>
        <ProjectorIcon />
        {presenter.online ? 'Projector connected' : 'Projector reconnecting…'}
      </span>
      <Button variant="ghost" size="small" onClick={() => bringPresenterToFront(eventId)}>
        Bring to front
      </Button>
    </span>
  )
}
