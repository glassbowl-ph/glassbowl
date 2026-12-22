/** The services Glassbowl uses to run, as the privacy notice and the data processing terms list
 * them (docs/operations/deployment.md). */
export const SUBPROCESSORS = [
  { name: 'Neon', role: 'Database hosting', data: 'Everything the service stores', where: 'EU (Frankfurt, Germany)' },
  { name: 'Render', role: 'Server hosting', data: 'Everything the service handles, while it handles it', where: 'EU (Frankfurt, Germany)' },
  { name: 'Cloudflare', role: 'Web hosting, network and security proxy, email forwarding for hello@glassbowl.app', data: 'Traffic to glassbowl.app and api.glassbowl.app, including IP addresses', where: 'Global network' },
  { name: 'Resend', role: 'Sending sign-in and invite emails', data: 'Recipient email address, the email’s content (a sign-in code and link, or an inviter’s email and an event name)', where: 'EU (Ireland)' },
] as const
