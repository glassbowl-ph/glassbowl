"""drand quicknet: fetch a beacon round from public relays and verify it against the pinned key.

quicknet uses the ``bls-unchained-g1-rfc9380`` scheme: signatures on G1, the public key on G2, and
each round signed independently (no chain to walk). A beacon is genuine when
``e(signature, g2) == e(H(SHA-256(u64be(round))), publicKey)`` and its randomness is
``SHA-256(signature)``. The public key is pinned here and never taken from a relay, so a relay can
withhold a beacon but can't forge one.

This module is the draw engine's only I/O. The HTTP call goes through a ``Transport`` so tests and
the server can supply their own.
"""

import hashlib
import json
import time
import urllib.request
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from glassbowl_draw import _engine

CHAIN_HASH = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971"
PUBLIC_KEY = bytes.fromhex(
    "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c"
    "8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb"
    "5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a"
)
GENESIS_TIME = 1692803367
PERIOD_SECONDS = 3
DST = b"BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_"
MAX_ROUND = 2**64
"""Rounds are signed as a u64: anything at or past this isn't a round."""
RELAYS = ("api.drand.sh", "api2.drand.sh", "api3.drand.sh", "drand.cloudflare.com")

type Transport = Callable[[str, float], bytes]
"""Fetches a URL within ``timeout`` seconds and returns the body. Raises ``OSError`` on failure,
including HTTP errors and timeouts."""


class DrandError(Exception):
    """Base class for drand failures."""


class BeaconUnavailableError(DrandError):
    """No relay served the round before the client gave up. The batch should be voided."""


class BeaconSignatureInvalidError(DrandError):
    """A relay served a beacon that doesn't verify against the pinned key: treat as tampering."""


@dataclass(frozen=True)
class Beacon:
    round: int
    randomness: bytes
    signature: bytes


def round_at(unix_time: float) -> int:
    """The latest round published at ``unix_time``: ``floor((t - genesis) / period) + 1``."""
    if unix_time < GENESIS_TIME:
        raise ValueError("quicknet had not started at that time")
    return int((unix_time - GENESIS_TIME) // PERIOD_SECONDS) + 1


def round_time(round_: int) -> int:
    """Unix time at which ``round_`` is published."""
    return GENESIS_TIME + (round_ - 1) * PERIOD_SECONDS


def signature_is_valid(round_: int, signature: bytes) -> bool:
    """Check a round's BLS signature against the pinned quicknet public key (the Rust core's
    check: compressed, on the curve and in the subgroup, 48 bytes exactly)."""
    if not 1 <= round_ < MAX_ROUND:
        return False
    return _engine.signature_is_valid(round_, signature)


def verify_beacon(round_: int, signature: bytes, randomness: bytes) -> Beacon:
    """Return the beacon if it's genuine, else raise :class:`BeaconSignatureInvalidError`."""
    if hashlib.sha256(signature).digest() != randomness:
        raise BeaconSignatureInvalidError(f"round {round_}: randomness is not SHA-256(signature)")
    if not signature_is_valid(round_, signature):
        raise BeaconSignatureInvalidError(f"round {round_}: signature does not verify")
    return Beacon(round_, randomness, signature)


def parse_beacon(body: bytes, expected_round: int | None) -> Beacon:
    """Parse a relay's JSON response and verify it. ``expected_round`` is ``None`` for the latest
    round, whichever it is.

    Raises ``ValueError`` when the response is malformed or for another round (a relay problem,
    worth trying the next relay) and :class:`BeaconSignatureInvalidError` when it's well formed
    but not genuine.
    """
    try:
        data = json.loads(body)
        round_ = data["round"]
        signature = bytes.fromhex(data["signature"])
        randomness = bytes.fromhex(data["randomness"])
    except (json.JSONDecodeError, KeyError, TypeError, ValueError) as error:
        raise ValueError(f"malformed beacon response: {error}") from error
    # A JSON integer that fits the u64 the signed message holds: not "1000", 1000.5 or true, and
    # nothing that would wrap around to another round's message.
    if not isinstance(round_, int) or isinstance(round_, bool) or not 1 <= round_ < MAX_ROUND:
        raise ValueError(f"malformed beacon response: round {round_!r}")
    if expected_round is not None and round_ != expected_round:
        raise ValueError(f"asked for round {expected_round}, got round {round_}")
    return verify_beacon(round_, signature, randomness)


def urllib_transport(url: str, timeout: float) -> bytes:
    """Default transport: a plain HTTPS GET with the standard library."""
    request = urllib.request.Request(url, headers={"User-Agent": "glassbowl-draw"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        body: bytes = response.read()
        return body


class DrandClient:
    """Fetches verified quicknet beacons, failing over across relays and retrying until a deadline.

    A round that isn't published yet (HTTP 425) or a relay that's down, slow or returns junk is
    retried: each pass tries every relay in order, then pauses briefly. After ``give_up_after``
    seconds the client raises :class:`BeaconUnavailableError`. A beacon that fails verification
    raises :class:`BeaconSignatureInvalidError` at once instead of being retried, so tampering is
    never papered over by another relay's answer.
    """

    def __init__(  # noqa: PLR0913 - every argument is an injectable dependency or a tunable
        self,
        relays: Sequence[str] = RELAYS,
        transport: Transport = urllib_transport,
        *,
        request_timeout: float = 5.0,
        give_up_after: float = 120.0,
        retry_pause: float = 1.0,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        if not relays:
            raise ValueError("at least one relay is needed")
        self.relays = tuple(relays)
        self.transport = transport
        self.request_timeout = request_timeout
        self.give_up_after = give_up_after
        self.retry_pause = retry_pause
        self.clock = clock
        self.sleep = sleep

    def fetch(self, round_: int) -> Beacon:
        if round_ < 1:
            raise ValueError(f"rounds start at 1, got {round_}")
        return self._get(str(round_), round_)

    def latest(self) -> Beacon:
        """The newest published round, verified like any other. Its round number is the lower
        bound for a commitment: a batch must name a round after it."""
        return self._get("latest", None)

    def _get(self, path: str, round_: int | None) -> Beacon:
        what = "the latest round" if round_ is None else f"round {round_}"
        deadline = self.clock() + self.give_up_after
        failures: list[str] = []
        while True:
            for relay in self.relays:
                remaining = deadline - self.clock()
                if remaining <= 0:
                    raise BeaconUnavailableError(
                        f"{what} unavailable after {self.give_up_after:g}s; "
                        f"last failures: {failures[-len(self.relays) :]}"
                    )
                url = f"https://{relay}/{CHAIN_HASH}/public/{path}"
                try:
                    return parse_beacon(
                        self.transport(url, min(self.request_timeout, remaining)), round_
                    )
                except (OSError, ValueError) as error:
                    failures.append(f"{relay}: {error}")
            self.sleep(max(0.0, min(self.retry_pause, deadline - self.clock())))
