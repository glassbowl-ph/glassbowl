import { WinnerBall } from '../components/bowl/WinnerBall'
import type { IdAnswerData } from './record'

/** The answer as a pill: a gold ball for a win, an empty ring otherwise. Its live region is the
 * caller's, always in the page. */
export function IdAnswer({ answer }: { answer: IdAnswerData | string }) {
  const { won, text } = typeof answer === 'string' ? { won: false, text: answer } : answer
  return (
    <span className="audit-answer">
      <WinnerBall landed={won} size="medium" />
      <span>{text}</span>
    </span>
  )
}
