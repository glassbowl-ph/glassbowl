import { Link } from 'react-router'

/** "More questions? Read the FAQ →", at the end of a public page. ``className`` places it. */
export function MoreQuestions({ className }: { className?: string }) {
  return (
    <p className={className ? `more-questions ${className}` : 'more-questions'}>
      More questions? <Link to="/faq">Read the FAQ →</Link>
    </p>
  )
}
