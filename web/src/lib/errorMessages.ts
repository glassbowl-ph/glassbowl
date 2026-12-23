import { ApiError } from '../api'

/** What to tell the organiser when a call fails: the API's own message, or a network note. */
export function messageOf(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'http_error') return 'Something went wrong on our side. Try again in a moment.'
    const text = error.message.trim()
    // An address starting the message stays as it is: "Cy@example.org" isn't how it's written.
    const startsWithEmail = /^\S+@/.test(text)
    const sentence = startsWithEmail ? text : text.charAt(0).toUpperCase() + text.slice(1)
    return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`
  }
  return 'The server couldn’t be reached. Check your connection and try again.'
}

/** The error for one form field, when the API named it. */
export const fieldError = (error: unknown, field: string) =>
  error instanceof ApiError ? error.field(field) : undefined
