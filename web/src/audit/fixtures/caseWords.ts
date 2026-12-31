import type { Difference } from '../verify'

/** What the Verify button says for each bundle case in ``vectors/bundles/cases.json``, word for word,
 * captured from the TypeScript engine before the switch to the Rust core (#107). The WebAssembly
 * Verify must say exactly the same. A passing case added since then has nothing to say. */
export const caseWords: Record<string, { problem: string | null; difference: Difference | null }> = {
  "real": {
    "problem": null,
    "difference": null
  },
  "real, drand down": {
    "problem": null,
    "difference": null
  },
  "real, relays forging": {
    "problem": null,
    "difference": null
  },
  "real, relay serving another round": {
    "problem": null,
    "difference": null
  },
  "real, drand answering once": {
    "problem": null,
    "difference": null
  },
  "real, for another event": {
    "problem": "This record is for a different event from the one at this address.",
    "difference": null
  },
  "entry altered": {
    "problem": "Entry E-0005 doesn’t match its fingerprint.",
    "difference": null
  },
  "entry rehashed": {
    "problem": "The entry list doesn’t match the fingerprint locked in before the draws: an entry was changed, added or removed.",
    "difference": null
  },
  "audit record altered": {
    "problem": "Audit record 12 (draw.redraw) has been changed: its fingerprint doesn’t match what it says.",
    "difference": null
  },
  "draw log altered": {
    "problem": "Draw 1 in the draw log isn’t the one in audit record 8.",
    "difference": null
  },
  "redraw rewritten": {
    "problem": "Round 2 · Batch 1: the published winners are E-0002, E-0044, E-0016; re-running the draw gives E-0054, E-0002, E-0016.",
    "difference": {
      "label": "1st winner of the batch",
      "published": "E-0002",
      "rerun": "E-0054",
      "note": "Same entry list and random number (quicknet #34 874 715), different result, so the published winners don’t follow from the draw."
    }
  },
  "beacon forged": {
    "problem": "Round 2 · Batch 2: the random number used isn’t drand’s round 34874724.",
    "difference": {
      "label": "Random number",
      "published": "abababab…abab",
      "rerun": "ea39ddf5…43b6",
      "note": "drand’s round 34 874 724 is a different number, so this batch wasn’t drawn with the random number it was locked in to."
    }
  },
  "signature forged, drand down": {
    "problem": "Round 1 · Batch 1: drand’s round 34874710 couldn’t be confirmed, and the record’s copy isn’t signed by drand.",
    "difference": null
  },
  "signature forged, drand up": {
    "problem": "Round 1 · Batch 1: the record’s copy of drand’s signature for round 34874710 isn’t drand’s.",
    "difference": null
  },
  "another format": {
    "problem": "This record is in a format this page can’t check (something-else/v9).",
    "difference": null
  },
  "ending at a commit": {
    "problem": null,
    "difference": null
  },
  "extra batch": {
    "problem": "The record lists 5 batches, but its draw log makes 4.",
    "difference": null
  },
  "missing batch": {
    "problem": "The record lists 3 batches, but its draw log makes 4.",
    "difference": null
  },
  "audit cut short": {
    "problem": "The record says it goes up to audit record 17, but it doesn’t.",
    "difference": null
  },
  "frozen twice": {
    "problem": "The audit log locks in the entry list more than once.",
    "difference": null
  },
  "committed late": {
    "problem": "Round 1 · Batch 1 was locked in after drand’s round 34874710 was already out, so its random number was known.",
    "difference": null
  },
  "malformed": {
    "problem": "This record is incomplete or malformed: it can’t be checked.",
    "difference": null
  },
  "real, first relay cut short": {
    "problem": null,
    "difference": null
  },
  "void reason missing": {
    "problem": "This record is incomplete or malformed: it can’t be checked.",
    "difference": null
  },
  "beacon not an object": {
    "problem": "This record is incomplete or malformed: it can’t be checked.",
    "difference": null
  },
  "entries missing": {
    "problem": "This record is incomplete or malformed: it can’t be checked.",
    "difference": null
  },
  "number as boolean": {
    "problem": "Audit record 8 breaks the draw rules (INVALID_EVENT): it couldn’t have happened.",
    "difference": null
  },
  "count as text": {
    "problem": "The entry list isn’t the one the audit log says was locked in.",
    "difference": null
  },
  "time without zone": {
    "problem": "This record is incomplete or malformed: it can’t be checked.",
    "difference": null
  },
  "impossible time": {
    "problem": "This record is incomplete or malformed: it can’t be checked.",
    "difference": null
  },
  "beacon copy missing": {
    "problem": "Round 2 · Batch 1: the random number used isn’t drand’s round 34874715.",
    "difference": {
      "label": "Random number",
      "published": "18d90970…0a8a",
      "rerun": "18d90970…0a8a",
      "note": "drand’s round 34 874 715 is a different number, so this batch wasn’t drawn with the random number it was locked in to."
    }
  },
  "real, drand skipping the first": {
    "problem": null,
    "difference": null
  },
  "number too large": {
    "problem": "This record is incomplete or malformed: it can’t be checked.",
    "difference": null
  },
  "batch relabelled": {
    "problem": "Round 2 · Batch 1: the record lists it as Round 999 · Batch 1.",
    "difference": null
  },
  "batch numbers swapped": {
    "problem": "Round 1 · Batch 1: the record lists it as Round 2 · Batch 1.",
    "difference": null
  },
  "real, private columns deleted": {
    "problem": null,
    "difference": null
  }
}
