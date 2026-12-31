import { WinnerBall } from '../components/bowl/WinnerBall'
import type { IdAnswerData } from './record'

/** The live region an ID's answer appears in, always in the page so its first answer is announced. */
export function IdAnswerStatus({ answer }: { answer: IdAnswerData | null }) {
  return (
    <p className="audit-id-answer" role="status">
      {answer && <IdAnswer answer={answer} />}
    </p>
  )
}

/** The answer as a pill: a gold ball for a win, an empty ring otherwise, and "See the batch" to the
 * row it was drawn in. A win leads with its headline in bold, on its own line (the answer sits in a
 * status paragraph, so not a heading). */
function IdAnswer({ answer: { won, text, batch, headline } }: { answer: IdAnswerData }) {
  return (
    <span className="surface-card audit-answer">
      <WinnerBall landed={won} size="medium" />
      <span>
        {headline && <strong className="audit-answer__headline">{headline}</strong>}
        <span>{text}</span>
        {batch && (
          <>
            {' '}
            <a href={`#${batch}`} className="audit-answer__link">
              See the batch
            </a>
          </>
        )}
      </span>
    </span>
  )
}
