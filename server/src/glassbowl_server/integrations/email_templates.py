"""The app's emails, each rendered to HTML and plain text from the same inputs so the two can't
drift apart. The design is the Penpot file "Glassbowl", page Emails (1.1 to 1.4).

The HTML follows the usual rules for mail clients: one column at most 600 wide, tables and inline
styles, light by default with a dark version for clients that support it, and live text everywhere
but the logo, so it still reads with images blocked. Everything that comes from users (addresses,
event names) is escaped."""

import uuid
from dataclasses import dataclass
from html import escape
from urllib.parse import urlencode

from glassbowl_server.integrations.email import EmailMessage

CONTACT = "hello@glassbowl.app"
TAGLINE = "Raffle draws everyone can check"
"""The site's tagline (web/src/seo/site.ts), so the emails and the site say the same thing."""

# The brand's light tokens; DARK_CSS below swaps in the dark ones. Gold appears only in the logo's
# ball, so it isn't here.
TEXT = "#0b1d2a"
MUTED = "#4a5d6b"
BORDER = "#d5dee5"
SURFACE = "#f4f7f9"
PRIMARY = "#0a6f6a"
WHITE = "#ffffff"

PREVIEW_FILLER = "&#847;&zwnj;&nbsp;" * 60
"""After the preheader, so inbox previews don't run on into the email's first lines."""

# The dark tokens, for clients that honour prefers-color-scheme (Apple Mail, iOS, Outlook for Mac).
# Others keep the light version: the inline styles stay light, and these override them.
DARK_CSS = """@media (prefers-color-scheme: dark) {
  .gb-bg { background: #0b1d2a !important; }
  .card { background: #132a3a !important; border-color: #2a4253 !important; }
  .gb-text { color: #eef3f6 !important; }
  .gb-muted { color: #9db0bd !important; }
  .gb-link { color: #3fd1c4 !important; }
  .gb-border { border-color: #2a4253 !important; }
  .gb-button { background: #3fd1c4 !important; }
  .gb-on-primary { color: #0b1d2a !important; }
  .gb-code { background: #0b1d2a !important; border-color: #2a4253 !important; }
}"""

SANS = "Inter, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
MONO = "'JetBrains Mono', SFMono-Regular, Menlo, Consolas, monospace"


@dataclass(frozen=True)
class SignInLink:
    """The sign-in email: a one-time link and code, either of which signs in."""

    to: str
    link: str
    code: str
    minutes: int


def grouped(code: str) -> str:
    """A code as the email shows it, in two groups of three: ``481 203``."""
    return f"{code[:3]} {code[3:]}"


@dataclass(frozen=True)
class OperatorInvite:
    to: str
    inviter: str
    event_name: str
    event_id: uuid.UUID


def sign_in_link(email: SignInLink, app_url: str) -> EmailMessage:
    """The code first, large, then the link. The code stays out of the subject, the preheader and
    the plain text's opening, so it doesn't show in notifications or on a lock screen."""
    minutes = f"{email.minutes} minutes"
    to = _bold(email.to)
    once = f"The code and the link work once, for {minutes}. Either one signs you in."
    card = "".join(
        [
            _heading("Sign in to Glassbowl"),
            _paragraph(f"Enter this code to sign in as {to}:"),
            _code(grouped(email.code)),
            _note(once, bottom=24),
            _paragraph("Or sign in on this device:"),
            _button("Sign in to Glassbowl", email.link),
            _fallback("Button not working? Paste this link into your browser:", email.link),
            _divider(),
            _note(
                "Didn't ask to sign in? You can ignore this email. Nobody can get in without the"
                f" code or the link, and they stop working in {minutes}."
            ),
        ]
    )
    # Some phones build the lock-screen preview from the plain text's first ~150 characters:
    # the code comes well after them.
    text = _text(
        app_url,
        "Sign in to Glassbowl",
        f"Someone asked to sign in to Glassbowl as {email.to}. Didn't ask? You can ignore this"
        " email: nobody can get in without the code or the link below.",
        once,
        "Enter this code to sign in:",
        grouped(email.code),
        "Or use this link:",
        email.link,
    )
    preheader = f"Sign in as {email.to}. Your code and link work once, for {minutes}."
    return EmailMessage(
        to=email.to,
        subject="Your Glassbowl sign-in code",
        body=text,
        html=_page(preheader, card, app_url),
    )


def operator_invite(email: OperatorInvite, app_url: str) -> EmailMessage:
    """Links to the ordinary sign-in page, not a one-time link, so the invite stands even if this
    email is lost. The link carries only where to go after signing in (the event), never the
    address, which would end up in browser history and request logs."""
    sign_in = f"{app_url}/sign-in?" + urlencode({"next": f"/events/{email.event_id}"})
    site = app_url.removeprefix("https://").removeprefix("http://")
    how = (
        f"Sign in at {site} with this email. We'll email you a code and a link; either one signs"
        " you in."
    )
    note = (
        "Don't know who this is? You can ignore this email, and the event's owner can remove"
        " you. Nobody can sign in as you without a code or link sent to this address."
    )
    card = "".join(
        [
            _heading(f"You're an operator on {escape(email.event_name)}"),
            _paragraph(
                f"{_bold(email.inviter)} added you as an operator of {_bold(email.event_name)}."
                f" Sign in as {_bold(email.to)} to help run its draws."
            ),
            _paragraph(escape(how, quote=False)),
            _button("Sign in to Glassbowl", sign_in),
            _fallback("Button not working? Go to:", sign_in),
            _divider(),
            _note(note),
        ]
    )
    text = _text(
        app_url,
        f"You're an operator on {email.event_name}",
        f"{email.inviter} added you as an operator of {email.event_name}. Sign in as {email.to}"
        " to help run its draws.",
        how,
        sign_in,
        note,
    )
    preheader = f"{email.inviter} added you to {email.event_name}. Sign in to help run its draws."
    return EmailMessage(
        to=email.to,
        # A name may hold line breaks (only its ends are trimmed), which a subject line can't.
        subject=f"You're an operator on {' '.join(email.event_name.split())}",
        body=text,
        html=_page(preheader, card, app_url),
    )


def _text(app_url: str, *paragraphs: str) -> str:
    """The plain-text version: the same words, each link on a line of its own."""
    footer = f"--\nGlassbowl · {TAGLINE}\n{app_url} · {CONTACT}"
    return "\n\n".join([*paragraphs, footer]) + "\n"


def _bold(value: str) -> str:
    return f'<strong style="font-weight:600;">{escape(value)}</strong>'


def _heading(html: str) -> str:
    return (
        f'<h1 class="heading gb-text" style="margin:0 0 16px;font-family:{SANS};font-size:32px;'
        f'line-height:1.2;font-weight:700;color:{TEXT};">{html}</h1>'
    )


def _paragraph(html: str) -> str:
    return (
        f'<p class="gb-text" style="margin:0 0 24px;font-family:{SANS};font-size:16px;'
        f'line-height:1.5;color:{TEXT};">{html}</p>'
    )


def _note(html: str, bottom: int = 0) -> str:
    return (
        f'<p class="gb-muted" style="margin:0 0 {bottom}px;font-family:{SANS};font-size:14px;'
        f"line-height:1.5;"
        f'font-weight:500;color:{MUTED};">{html}</p>'
    )


def _button(label: str, href: str) -> str:
    """A padded link in a table cell: no image and no VML, at least 44 px high."""
    return (
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0"'
        ' style="margin:0 0 16px;border-collapse:separate;">'
        f'<tr><td class="gb-button" bgcolor="{PRIMARY}" style="border-radius:8px;'
        f'background:{PRIMARY};"><a class="gb-on-primary" href="{escape(href)}"'
        ' style="display:inline-block;padding:12px 24px;'
        f"font-family:{SANS};font-size:16px;line-height:24px;font-weight:600;color:{WHITE};"
        f'text-decoration:none;border-radius:8px;">{escape(label)}</a>'
        "</td></tr></table>"
    )


def _code(code: str) -> str:
    """The sign-in code, large and in mono, in a box of its own."""
    return (
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0"'
        ' style="margin:0 0 16px;border-collapse:separate;">'
        f'<tr><td class="gb-code gb-text" bgcolor="{SURFACE}" style="padding:12px 24px;'
        f"border:1px solid {BORDER};border-radius:8px;background:{SURFACE};font-family:{MONO};"
        f'font-size:32px;line-height:40px;font-weight:600;letter-spacing:4px;color:{TEXT};">'
        f"{escape(code)}</td></tr></table>"
    )


def _fallback(lead: str, href: str) -> str:
    link = (
        f'<a class="gb-link" href="{escape(href)}" style="font-family:{MONO};font-size:13px;'
        "font-weight:500;"
        f'color:{PRIMARY};text-decoration:none;word-break:break-all;">{escape(href)}</a>'
    )
    return _note(f"{escape(lead)}<br>{link}", bottom=24)


def _divider() -> str:
    return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"'
        ' style="margin:0 0 24px;"><tr>'
        f'<td class="gb-border" style="border-top:1px solid {BORDER};font-size:0;'
        'line-height:0;">&nbsp;</td>'
        "</tr></table>"
    )


def _lockup(app_url: str) -> str:
    """The symbol (the only image: a 2x PNG served by the web app) and the wordmark as text."""
    return (
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>'
        f'<td style="padding:0 10px 0 0;vertical-align:middle;">'
        f'<img src="{escape(app_url)}/email/logo@2x.png" width="28" height="28" alt="Glassbowl"'
        ' style="display:block;border:0;outline:none;"></td>'
        f'<td class="gb-text" style="vertical-align:middle;font-family:{SANS};font-size:19px;'
        f"font-weight:600;"
        f'color:{TEXT};">glassbowl</td>'
        "</tr></table>"
    )


def _footer(app_url: str) -> str:
    style = f"margin:0;font-family:{SANS};font-size:12px;line-height:1.4;font-weight:500;"
    link = f"color:{MUTED};text-decoration:underline;"
    site = escape(app_url.removeprefix("https://").removeprefix("http://"))
    return (
        f'<p class="gb-muted" style="{style}color:{MUTED};">Glassbowl · {TAGLINE} ·'
        f' <a class="gb-muted" href="{escape(app_url)}" style="{link}">{site}</a></p>'
        f'<p class="gb-muted" style="{style}color:{MUTED};">Questions?'
        f' <a class="gb-muted" href="mailto:{CONTACT}" style="{link}">{CONTACT}</a></p>'
    )


def _page(preheader: str, card: str, app_url: str) -> str:
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>Glassbowl</title>
<style>
:root {{ color-scheme: light dark; supported-color-schemes: light dark; }}
@media (max-width: 480px) {{
  .card {{ padding: 24px !important; }}
  .heading {{ font-size: 24px !important; }}
}}
{DARK_CSS}
</style>
</head>
<body class="gb-bg" style="margin:0;padding:0;background:{SURFACE};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;\
mso-hide:all;">{escape(preheader)}{PREVIEW_FILLER}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
 class="gb-bg" bgcolor="{SURFACE}" style="background:{SURFACE};">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
 style="max-width:600px;">
<tr><td style="padding:0 0 24px;">{_lockup(app_url)}</td></tr>
<tr><td class="card" bgcolor="{WHITE}" style="padding:40px;background:{WHITE};\
border:1px solid {BORDER};border-radius:12px;">{card}</td></tr>
<tr><td style="padding:24px 0 0;">{_footer(app_url)}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
"""
