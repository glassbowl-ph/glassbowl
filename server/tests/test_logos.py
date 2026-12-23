"""The organiser's logo on the presenter: what's accepted, who may set it, how it's served."""

import struct
import zlib

import pytest
from fakes import FakeGateway, SignIn
from fastapi.testclient import TestClient
from httpx2 import Response
from paid import event_with, paid_event, set_plan

from glassbowl_server.errors import InvalidInputError
from glassbowl_server.models import Plan
from glassbowl_server.rules import logos


def png(width: int = 2, height: int = 1) -> bytes:
    """A real, tiny PNG: signature, IHDR, one IDAT of black pixels, IEND."""

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    header = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    pixels = zlib.compress(b"".join(b"\x00" + b"\x00" * width for _ in range(height)))
    return (
        b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", pixels) + chunk(b"IEND", b"")
    )


SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"'
    ' viewBox="0 0 10 10"><defs><linearGradient id="g"/></defs>'
    '<rect width="10" height="10" style="fill:url(#g)"/><use xlink:href="#g"/></svg>'
)


def svg(inner: str, attrs: str = "") -> bytes:
    return f'<svg xmlns="http://www.w3.org/2000/svg" {attrs}>{inner}</svg>'.encode()


# What's accepted.


EXPORTED = """<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xml:space="preserve" viewBox="0 0 300 64">
  <defs>
    <style><![CDATA[.cls-1{fill:url(#grad);} .cls-2{fill:rgb(23, 42, 58);}]]></style>
    <linearGradient id="grad" gradientTransform="rotate(90)">
      <stop offset="0" stop-color="#f5b83d"/><stop offset="1" stop-color="hsl(40, 90%, 50%)"/>
    </linearGradient>
    <filter id="shadow"><feDropShadow dx="0" dy="1" stdDeviation="1"/></filter>
  </defs>
  <title>Oakfield PTA (white)</title>
  <g data-name="Layer 1 (copy)" transform="translate(4 4) scale(1.5)" filter="url(#shadow)">
    <circle class="cls-1" cx="28" cy="28" r="28"/>
    <text class="cls-2" x="70" y="40" font-family="Inter, sans-serif">OAKFIELD PTA</text>
  </g>
</svg>"""
"""What a design tool's plain SVG export looks like: all of it has to pass."""


def test_pngs_and_plain_svgs_are_accepted() -> None:
    assert logos.check(png()).content_type == logos.PNG
    assert logos.check(SVG.encode()).content_type == logos.SVG
    assert logos.check(b"\xef\xbb\xbf" + SVG.encode()).content_type == logos.SVG
    assert logos.check(EXPORTED.encode()).content_type == logos.SVG


@pytest.mark.parametrize(
    ("data", "says"),
    [
        (b"", "empty"),
        (b"x" * (logos.MAX_BYTES + 1), "256 KB"),
        (png(logos.MAX_PIXELS + 1, 1), "4096 pixels"),
        (b"\x89PNG\r\n\x1a\nshort", "damaged"),
        (b"GIF89a....", "PNG or an SVG"),
        (b"<html><body/></html>", "PNG or an SVG"),
        (b"<svg", "PNG or an SVG"),
        (b'<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaa">]><svg/>', "document type"),
        (svg("<script>alert(1)</script>"), "<script>"),
        (svg("<foreignObject><div/></foreignObject>"), "<foreignObject>"),
        (svg("", 'onload="alert(1)"'), "scripts"),
        (svg('<a href="https://example.com"><rect/></a>'), "<a>"),
        (svg('<image href="javascript:alert(1)"/>'), "<image>"),
        (svg('<feImage href="https://example.com/x.png"/>'), "<feImage>"),
        (svg('<set attributeName="href" to="https://example.com/"/>'), "<set>"),
        (svg('<animate attributeName="href" values="javascript:alert(1)"/>'), "<animate>"),
        (
            svg('<use xlink:href="https://example.com/a.svg#x"/>').replace(
                b"<svg ", b'<svg xmlns:xlink="http://www.w3.org/1999/xlink" '
            ),
            "elsewhere",
        ),
        (svg('<use href="#x"/><h:meta xmlns:h="http://www.w3.org/1999/xhtml"/>'), "<meta>"),
        (svg("", 'xmlns:i="urn:x" i:label="Layer"'), "editor data"),
        (svg("<style>@import url(https://example.com/a.css);</style>"), "elsewhere"),
        (svg("<style><g/>@import url(https://example.com/a.css);</style>"), "only hold CSS"),
        (svg("<style>@font-face{src:local(x)}</style>"), "elsewhere"),
        (svg(r"<style>@\69mport 'https://example.com/a.css';</style>"), "elsewhere"),
        (svg(r'<rect style="fill:\75rl(https://example.com/a.svg#x)"/>'), "elsewhere"),
        (svg('<rect style="fill:url(https://example.com/a.svg#x)"/>'), "elsewhere"),
        (svg("<rect style=\"fill:image-set('https://example.com/a.png' 1x)\"/>"), "elsewhere"),
        (svg('<rect fill="url(https://example.com/a.svg#x)"/>'), "elsewhere"),
        (svg("<rect filter=\"url( 'https://example.com/f.svg#f')\"/>"), "elsewhere"),
        (svg('<rect cursor="url(https://example.com/c.cur), auto"/>'), "elsewhere"),
        (
            b'<?xml-stylesheet href="https://example.com/a.css"?>' + svg("<rect/>"),
            "processing instructions",
        ),
        (b'<?xml version="1.0"?>' + svg("<?xml-stylesheet type='text/xsl'?>"), "processing"),
        (b'<?xml version="1.0" encoding="UTF-7"?>' + svg("<rect/>"), "UTF-8"),
    ],
    ids=lambda value: value if isinstance(value, str) else None,
)
def test_anything_else_is_refused_saying_why(data: bytes, says: str) -> None:
    with pytest.raises(InvalidInputError) as refused:
        logos.check(data)
    assert says in refused.value.message


# Setting it.


def _upload(client: TestClient, event_id: str, data: bytes, name: str = "logo.png") -> Response:
    return client.put(f"/events/{event_id}/logo", files={"file": (name, data)})


@pytest.mark.db
def test_a_free_event_shows_the_badge_and_cant_have_a_logo(
    sign_in: SignIn, client: TestClient
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Gala"}).json()["id"]
    refused = ada.put(f"/events/{event_id}/logo", files={"file": ("logo.png", png())})
    assert refused.status_code == 402
    assert refused.json()["error"]["details"] == {
        "limit": "logo",
        "plan": "FREE",
        "lift": "event_pass",
    }
    about = client.get(f"/public/events/{event_id}").json()
    assert (about["logo"], about["badge"]) == (None, True)


@pytest.mark.db
def test_a_paid_event_shows_its_logo_instead_of_the_badge(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    about = client.get(f"/public/events/{event_id}").json()
    assert (about["logo"], about["badge"]) == (None, False)  # no badge, even before a logo

    uploaded = ada.put(f"/events/{event_id}/logo", files={"file": ("logo.png", png())})
    assert uploaded.status_code == 200, uploaded.text
    url = uploaded.json()["url"]
    assert ada.get(f"/events/{event_id}").json()["logo"] == url
    assert client.get(f"/public/events/{event_id}").json()["logo"] == url

    served = client.get(url)
    assert served.content == png()
    assert served.headers["content-type"] == "image/png"
    assert served.headers["cache-control"] == "public, max-age=31536000, immutable"
    assert served.headers["x-content-type-options"] == "nosniff"
    assert served.headers["content-security-policy"] == (
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox"
    )
    assert served.headers["content-disposition"] == 'attachment; filename="logo.png"'
    head = client.head(url)  # what link checkers and caches ask first
    assert head.status_code == 200
    assert {k: v for k, v in head.headers.items() if k != "date"} == {
        k: v for k, v in served.headers.items() if k != "date"
    }

    # A new logo is a new URL; the old one is gone.
    replaced = ada.put(f"/events/{event_id}/logo", files={"file": ("logo.svg", SVG.encode())})
    new_url = replaced.json()["url"]
    assert new_url != url
    assert client.get(url).status_code == 404
    served = client.get(new_url)
    assert served.headers["content-type"] == "image/svg+xml; charset=utf-8"
    assert served.headers["content-disposition"] == 'attachment; filename="logo.svg"'

    assert ada.delete(f"/events/{event_id}/logo").status_code == 204
    assert ada.get(f"/events/{event_id}").json()["logo"] is None
    assert client.get(f"/public/events/{event_id}").json()["logo"] is None
    assert client.get(new_url).status_code == 404
    assert client.head(new_url).status_code == 404


@pytest.mark.db
def test_an_event_back_on_free_shows_the_badge_again(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    assert _upload(ada, event_id, png()).status_code == 200
    set_plan(database_url, event_id, Plan.FREE)  # as a refund does

    about = client.get(f"/public/events/{event_id}").json()
    assert (about["logo"], about["badge"]) == (None, True)
    assert ada.get(f"/events/{event_id}").json()["logo"] is None


@pytest.mark.db
def test_only_the_owner_sets_the_logo_and_bad_files_are_refused(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    assert ada.post(f"/events/{event_id}/operators", json={"email": "bob@example.com"}).is_success
    bob = sign_in("bob@example.com")
    assert bob.put(f"/events/{event_id}/logo", files={"file": ("a.png", png())}).status_code == 403
    assert bob.delete(f"/events/{event_id}/logo").status_code == 403
    eve = sign_in("eve@example.com")
    assert eve.put(f"/events/{event_id}/logo", files={"file": ("a.png", png())}).status_code == 404

    script = ada.put(f"/events/{event_id}/logo", files={"file": ("a.svg", svg("<script/>"))})
    assert script.status_code == 422
    big = b"x" * (logos.MAX_BYTES + 10)
    assert ada.put(f"/events/{event_id}/logo", files={"file": ("a.png", big)}).status_code == 422
    assert ada.get(f"/events/{event_id}").json()["logo"] is None


@pytest.mark.db
def test_checkout_sends_the_organiser_back_to_the_step_they_bought_from(
    sign_in: SignIn, payment_gateway: FakeGateway
) -> None:
    ada = sign_in("ada@example.com")
    first = event_with(ada, 3)
    assert ada.post(f"/events/{first}/checkout").is_success
    second = event_with(ada, 3, "Autumn fair")
    assert ada.post(f"/events/{second}/checkout", json={"step": "rounds"}).is_success
    assert ada.post(f"/events/{second}/checkout", json={"step": "entries"}).status_code == 422
    third = event_with(ada, 3, "Winter fair")
    assert ada.post(f"/events/{third}/checkout", json={"step": "lock"}).is_success
    urls = [r.success_url for r in payment_gateway.requests]
    assert urls[0].endswith(f"/events/{first}/setup/check?checkout=done")
    assert urls[1].endswith(f"/events/{second}/setup/rounds?checkout=done")
    assert urls[2].endswith(f"/events/{third}/setup/lock?checkout=done")
