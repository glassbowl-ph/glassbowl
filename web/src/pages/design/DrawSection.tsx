import { BatchStatusBadge } from '../../components/draw/BatchStatusBadge'
import { WinnerBall } from '../../components/bowl/WinnerBall'
import { BatchWinners } from '../../components/draw/BatchWinners'
import { BowlCount } from '../../components/draw/BowlCount'
import { Countdown } from '../../components/draw/Countdown'
import { DrawStatusLine, IllustrationTag } from '../../components/draw/DrawStatusLine'
import { bowlCaption, nextBatchLine, numberInLine, waitingLine } from '../../components/draw/words'
import { Group } from './Group'

/** The shared draw pieces: countdown, batch status and winners, bowl count and the fixed words. */
export function DrawSection() {
  return (
    <>
      <Group title="Countdown">
        <div className="preview__row">
          <Countdown secondsLeft={7} size="panel" />
          <Countdown secondsLeft={0} size="panel" />
        </div>
      </Group>
      <Group title="Batch status">
        <div className="preview__row">
          <BatchStatusBadge status="drawn" />
          <BatchStatusBadge status="drawn" redraws={1} />
          <BatchStatusBadge status="locked" />
          <BatchStatusBadge status="aside" />
          <BatchStatusBadge status="next" />
          <BatchStatusBadge status="mismatch" />
        </div>
      </Group>
      <Group title="Batch winners · plain, a chain, chips with balls (the third not landed)">
        <BatchWinners
          winners={[
            { id: 'GB-0049', replaced: [] },
            { id: 'GB-0122', replaced: ['GB-0017'] },
            { id: 'GB-0329', replaced: [] },
          ]}
        />
        <BatchWinners winners={[{ id: 'GB-0214', replaced: ['GB-0006', 'GB-0151'] }]} />
        <BatchWinners
          winners={[
            { id: 'GB-0049', replaced: [] },
            { id: 'GB-0122', replaced: ['GB-0017'] },
            { id: 'GB-0329', replaced: [] },
          ]}
          ball={(index) => <WinnerBall landed={index < 2} size="small" />}
          landed={(index) => index < 2}
        />
      </Group>
      <Group title="Bowl count">
        <BowlCount count={{ inBowl: 398, winners: 10, redrawn: 1 }} />
        <BowlCount count={{ inBowl: 408, winners: 1, redrawn: 0 }} />
        <BowlCount count={{ inBowl: 409, winners: 0, redrawn: 0 }} />
      </Group>
      <Group title="Illustration status line · rest, waiting (pulsing), number in, checked; and its tag">
        <div className="preview__row">
          <IllustrationTag />
          <DrawStatusLine state="rest">{nextBatchLine({ batch: 4, winners: 3 })}</DrawStatusLine>
          <DrawStatusLine state="waiting" live>
            {waitingLine(24816120)}
          </DrawStatusLine>
          <DrawStatusLine state="number">{numberInLine(24816120)}</DrawStatusLine>
          <DrawStatusLine state="checked">Re-run on this phone · same winners</DrawStatusLine>
        </div>
      </Group>
      <Group title="Draw words">
        <p className="small">{nextBatchLine({ batch: 4, winners: 3 })}</p>
        <p className="small">{waitingLine(24816120)}</p>
        <p className="small muted">{bowlCaption(null)}</p>
        <p className="small muted">{bowlCaption(24816120)}</p>
      </Group>
    </>
  )
}
