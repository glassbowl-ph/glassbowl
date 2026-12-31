"""The emails' HTML and plain-text versions (Penpot, page Emails)."""

import re
import uuid

import pytest

from glassbowl_server.integrations.email import EmailMessage
from glassbowl_server.integrations.email_templates import (
    OperatorInvite,
    SignInLink,
    operator_invite,
    sign_in_link,
)

APP = "https://glassbowl.app"
LINK = f"{APP}/sign-in?token=pQ7x-Vb2c"
CODE = "481203"
EVENT_ID = uuid.UUID("0b7e1c4a-2f1d-4a8e-9c3b-5d6e7f8a9b0c")


def _sign_in(to: str = "you@example.org") -> EmailMessage:
    return sign_in_link(SignInLink(to, LINK, CODE, 15), APP)


def _invite(inviter: str = "maria@example.org", event: str = "Spring Fair Raffle") -> EmailMessage:
    return operator_invite(OperatorInvite("you@example.org", inviter, event, EVENT_ID), APP)


def _html(message: EmailMessage) -> str:
    assert message.html is not None
    return message.html


def test_both_versions_of_the_sign_in_email_carry_the_code_the_link_and_their_lifetime() -> None:
    message = _sign_in()
    assert message.subject == "Your Glassbowl sign-in code"
    for version in (message.body, _html(message)):
        assert LINK in version
        assert "481 203" in version
        assert "The code and the link work once, for 15 minutes." in version
        assert "you@example.org" in version
    assert f"\n\n{LINK}\n\n" in message.body  # on a line of its own, to click or copy whole
    assert "\n\n481 203\n\n" in message.body
    assert message.body.index("481 203") < message.body.index(LINK)  # the code first
    html = _html(message)
    assert html.count(f'href="{LINK}"') == 2  # the button and the written-out link
    assert html.index("481 203") < html.index(LINK)
    assert 'class="gb-code gb-text"' in html


def test_both_versions_of_the_sign_in_email_sign_off_with_the_site_s_tagline() -> None:
    message = _sign_in()
    for version in (message.body, _html(message)):
        assert "Glassbowl · Raffle draws everyone can check" in version


def test_the_code_stays_out_of_the_subject_and_the_preview_line() -> None:
    message = _sign_in()
    assert CODE not in message.subject and "481 203" not in message.subject
    preheader = re.search(r'<div style="display:none;[^"]*">(.*?)(?:&#847;|</div>)', _html(message))
    assert preheader is not None
    assert "481" not in preheader.group(1)
    assert preheader.group(1).startswith("Sign in as you@example.org.")
    # A lock-screen preview built from the plain text shows about its first 150 characters.
    for to in ("a@b.co", "you@example.org"):
        opening = _sign_in(to).body[:150]
        assert CODE not in opening.replace(" ", "")
        assert "481" not in opening


def test_both_versions_of_the_invite_say_who_added_you_to_what_and_link_to_the_event() -> None:
    message = _invite()
    assert message.subject == "You're an operator on Spring Fair Raffle"
    link = f"{APP}/sign-in?next=%2Fevents%2F{EVENT_ID}"
    for version in (message.body, _html(message)):
        assert "maria@example.org" in version
        assert "Spring Fair Raffle" in version
        assert "Sign in as" in version and "to help run its draws." in version
        assert "(you@example.org)" not in version  # the address isn't bracketed on
        assert link in version
        assert "email=" not in version  # the link never carries the address
        assert "the event's owner can remove you" in version
        assert "We'll email you a code and a link; either one signs you in." in version
        assert "Sign in at glassbowl.app with this email." in version
    assert "token" not in message.body  # the ordinary sign-in page, not a one-time link


def test_the_invite_subject_keeps_an_event_name_with_line_breaks_on_one_line() -> None:
    message = _invite(event="Spring Fair\r\n  Raffle")
    assert message.subject == "You're an operator on Spring Fair Raffle"


@pytest.mark.parametrize(
    "message",
    [
        _invite(event='<script>alert("x")</script> & co'),
        _invite(inviter='"><img src=x onerror=alert(1)>@example.org'),
        _sign_in(to="<b>you</b>@example.org"),
    ],
    ids=["event name", "inviter", "address"],
)
def test_user_supplied_values_are_escaped_in_the_html(message: EmailMessage) -> None:
    html = _html(message)
    assert "<script>" not in html
    assert "<img src=x" not in html
    assert "<b>you</b>" not in html
    assert re.search(r"&lt;(script|b)&gt;|&quot;&gt;&lt;img", html)


def test_the_html_has_a_dark_version_over_light_inline_styles() -> None:
    html = _html(_invite())
    dark = html[html.index("@media (prefers-color-scheme: dark)") :]
    assert ".card { background: #132a3a !important;" in dark
    assert ".gb-button { background: #3fd1c4 !important; }" in dark
    assert 'class="card" bgcolor="#ffffff"' in html  # light inline, for clients without it


def test_the_html_follows_the_build_rules() -> None:
    html = _html(_invite())
    assert 'name="color-scheme" content="light dark"' in html
    assert "max-width:600px" in html
    assert re.findall(r"<img [^>]*>", html) == [
        f'<img src="{APP}/email/logo@2x.png" width="28" height="28" alt="Glassbowl"'
        ' style="display:block;border:0;outline:none;">'
    ]
    assert "#f2b33d" not in html.lower()  # gold only in the logo's ball
    preheader = re.search(r'<div style="display:none;[^"]*">(.*?)(?:&#847;|</div>)', html, re.S)
    assert preheader is not None
    assert preheader.group(1) == (
        "maria@example.org added you to Spring Fair Raffle. Sign in to help run its draws."
    )
