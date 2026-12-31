import { CHECK_A_DRAW } from '../components/public/sections'
import { SOURCES } from './sources'

type Question = {
  question: string
  /** The answer as plain text: the page's words and the structured data's. */
  answer: string
  /** A phrase inside ``answer`` the page shows as a link to one of its own pages. */
  inlineLink?: { text: string; to: string }
  link?: { label: string; href: string }
}

/** The FAQ page's questions, in its two groups. ``seo/site.ts`` builds the page's structured data
 * from them too, so the two always match. */
export const FAQ_GROUPS: { title: string; questions: Question[] }[] = [
  {
    title: 'The draw',
    questions: [
      {
        question: 'Is someone at the start, middle or end of the list more likely to win?',
        answer: 'No. Every entry has exactly the same chance. Each pick is one random choice among all the entries still in the bowl, like drawing a ticket from a well-mixed bowl, so where an entry sat in the list makes no difference.',
      },
      {
        question: 'Could the organiser keep drawing until they like the result?',
        answer: 'Not without everyone seeing. Only the event’s owner and its operators can void (cancel) a batch, and they must give a reason; replacing a winner needs a reason too. Every voided batch, its winners and every replacement stay on the public record, and a new draw must use a later random number. A batch waiting for its number can be voided only before that number comes out.',
      },
      {
        question: 'Someone isn’t there. Who gets the prize?',
        answer: 'The next reserve in the locked-in order. Nobody picks the replacement, and every redraw is recorded on the public record with its reason. If the reserves run out, the only way on is to void the batch: it’s set aside on the record and locked in again to a later public random number.',
      },
      {
        question: 'Can someone win more than once?',
        answer: 'Not in the same round: an entry can win once per round. Winners of earlier rounds are left out by default. The organiser can let them back in for a round, and that choice is locked in with the draw, so it’s on the public record too.',
      },
      {
        question: 'What if drand, the random number service, is down?',
        answer: 'If drand stays unreachable for about 2 minutes, the batch is set aside and locked in again to a later public random number. Glassbowl never makes up a random number of its own.',
      },
      {
        question: 'Can anyone know the winners in advance?',
        answer: 'No. Until the public random number comes out, a few seconds after the batch is locked in, the winners can’t be worked out. Once it’s out they’re fixed, and anyone can work them out from the public record, even before they appear on screen.',
      },
    ],
  },
  {
    title: 'Checking a draw',
    questions: [
      {
        question: 'Where does the public random number come from?',
        answer: 'From drand, a public randomness service run by the League of Entropy, a group of independent universities and companies. It publishes a new number every 3 seconds, each one signed so anyone can check it’s genuine. No single member of the League can predict or change it. Nobody can know or pick the winners in advance, and every redraw or set-aside batch is on the public record.',
        link: { label: 'Visit drand', href: SOURCES.drand },
      },
      {
        question: 'How do I check a draw?',
        answer: 'Scan the QR code on the projector, or paste the event’s record link to open its public record, and press “Check every batch on this device”. Your phone re-runs every draw and compares it with the winners that were announced. If anything differs, it says exactly where.',
        inlineLink: { text: 'paste the event’s record link', to: CHECK_A_DRAW },
      },
      {
        question: 'Do I have to trust Glassbowl’s own checker?',
        answer: 'No. Your phone gets each public random number from drand’s servers and checks drand’s signature on it. If drand can’t be reached, it checks the signed copy in the record instead, which we can’t forge. All the code is public, and you can download the event’s full record and check it on your own computer with our command-line checker.',
        link: { label: 'See the code on GitHub', href: SOURCES.repo },
      },
      {
        question: 'Could Glassbowl rewrite the whole record afterwards?',
        answer: 'Not the batches you saw locked in. The projector shows each batch’s commitment as “Locked in” with its first and last four characters. It fixes that batch: the entries in the bowl, how many winners, and which public random number it uses. It includes the commitment before it, so it fixes the batches before it too. If it matches that batch’s row on the public record, none of that changed after it was locked in. It doesn’t cover what was recorded later, such as a redraw, or a record cut short: for the whole record, press “Check every batch on this device”, which also shows the last record’s hash to compare with a copy taken earlier.',
      },
      {
        question: 'Does checking a draw cost anything?',
        answer: 'Never. Anyone can check any draw, on every plan, free.',
      },
    ],
  },
]
