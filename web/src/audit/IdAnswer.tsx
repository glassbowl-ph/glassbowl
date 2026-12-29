import { WinnerBall } from '../components/bowl/WinnerBall'
import type { IdAnswerData } from './record'

/** The answer as a pill: a gold ball for a win, an empty ring otherwise, and "See the batch" to the
 * row it was drawn in. Its live region is the caller's, always in the page. */
export function IdAnswer({ answer }: { answer: IdAnswerData | string }) {
  const { won, text, batch } = typeof answer === 'string' ? { won: false, text: answer, batch: undefined } : answer
  return (
    <span className="audit-answer">
      <WinnerBall landed={won} size="medium" />
      <span>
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
