"""Domain errors and the one place they become HTTP responses.

Services raise these; routes never build error responses themselves. Every response has the body
``{"error": {"code": ..., "message": ...}}``, plus ``"details"`` when the error carries some.
"""

import logging
import secrets
from collections.abc import Awaitable, Callable
from typing import Any, ClassVar

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

logger = logging.getLogger(__name__)


class DomainError(Exception):
    """Base for errors a client can act on. ``code`` is stable; the message is for people."""

    code: ClassVar[str] = "domain_error"

    def __init__(self, message: str, details: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.details = details

    def __reduce__(self) -> tuple[type["DomainError"], tuple[str, dict[str, Any] | None]]:
        # Raised in the CPU worker process and pickled back: keep the details too.
        return type(self), (self.message, self.details)


class UnauthenticatedError(DomainError):
    """No valid session: the caller has to sign in."""

    code = "unauthenticated"


class InvalidSignInLinkError(UnauthenticatedError):
    """The sign-in link is unknown, used already or expired."""

    code = "invalid_sign_in_link"


class WrongSignInCodeError(UnauthenticatedError):
    """The sign-in code doesn't match; ``details["attempts_left"]`` says how many tries remain."""

    code = "wrong_sign_in_code"


class SignInCodeSpentError(UnauthenticatedError):
    """Too many wrong codes: the code is spent (its link still works), and a new one is needed."""

    code = "sign_in_code_spent"


class SignInCodeExpiredError(UnauthenticatedError):
    """No live code for that address: none was asked for, or it expired, was used or replaced."""

    code = "sign_in_code_expired"


class InvalidInputError(DomainError):
    """The request is well-formed but its content can't be used, e.g. an unreadable file."""

    code = "invalid_input"


class DuplicateIdsError(InvalidInputError):
    """An entry list repeats public IDs; ``details["duplicates"]`` lists them with their rows."""

    code = "duplicate_ids"


class MissingIdsError(InvalidInputError):
    """An entry list has rows with a blank public ID; ``details["rows"]`` lists them (rows of the
    file, the header being row 1), and ``details["duplicates"]`` any IDs that repeat as well."""

    code = "missing_ids"


class PastEventDateError(InvalidInputError):
    """An event dated before today in its time zone; ``details["fields"]["date"]`` says so."""

    code = "event_date_past"


class RoundTooLargeError(InvalidInputError):
    """A round asks for more winners than its pool can hold. ``details`` has ``round``,
    ``winners`` and ``maximum``, and ``fields.winners`` when it's the round being saved."""

    code = "round_too_large"


class PlanLimitExceededError(DomainError):
    """The event's plan doesn't allow this. ``details`` names the limit, the plan and what lifts
    it: ``"event_pass"``, or ``null`` when no plan does (over the Event Pass)."""

    code = "plan_limit_exceeded"


class InvalidWebhookError(DomainError):
    """A webhook delivery whose signature doesn't check out against its raw body (forged,
    altered or too old), or that isn't a Polar event it can read."""

    code = "invalid_webhook"


class PaymentsUnavailableError(DomainError):
    """Payments aren't set up on this server, or Polar couldn't be reached."""

    code = "payments_unavailable"


class NotFoundError(DomainError):
    """Also what a caller gets for another tenant's resources, so their existence doesn't leak."""

    code = "not_found"


class ForbiddenError(DomainError):
    """The caller's role on the event doesn't allow this."""

    code = "forbidden"


class EmailUnverifiedError(ForbiddenError):
    """The account hasn't yet shown it owns its email address by using a sign-in link."""

    code = "email_unverified"


class RateLimitedError(DomainError):
    """Too many of these requests in a while. ``details["retry_after"]`` is in seconds and also
    goes out as the ``Retry-After`` header."""

    code = "rate_limited"


class FreeEventCapError(RateLimitedError):
    """The account has started as many free events as it may in the cap's window."""

    code = "free_event_cap"


class ConflictError(DomainError):
    """The request clashes with the current state, e.g. drawing out of sequence."""

    code = "conflict"


class PaymentNotRecordedError(ConflictError):
    """A refund or dispute for an order the webhook hasn't recorded yet: Polar doesn't promise
    to deliver events in order, so it's refused, and Polar's retry comes after the payment."""

    code = "payment_not_recorded"


class BeaconRoundAlreadyPastError(ConflictError):
    """A commitment would name a drand round that is already published: refused."""

    code = "beacon_round_already_past"


class DrawRuleError(ConflictError):
    """The draw engine refused the step; ``details["rule"]`` is its error code."""

    code = "draw_rule"


class RoundClosedError(ConflictError):
    """The batch can't change any more: a later batch has been committed."""

    code = "round_closed"


class BatchAlreadyDrawnError(ConflictError):
    """A draw named the batch it expected, and another screen drew that batch first."""

    code = "batch_already_drawn"


class BatchNotRevealedError(ConflictError):
    """Only a revealed batch's winners can be redrawn."""

    code = "batch_not_revealed"


class VoidedBatchError(ConflictError):
    """A voided batch has no winners to export."""

    code = "batch_voided"


class AlreadyVoidedError(ConflictError):
    code = "already_voided"


class BeaconDueError(ConflictError):
    """The batch's beacon is out, so its result is known: it's revealed (or voided by the
    resolver) before anyone can void it."""

    code = "beacon_due"


class AlternatesExhaustedError(ConflictError):
    """The batch's committed alternates are used up: voiding it is the only way forward."""

    code = "alternates_exhausted"


class BeaconUnavailableError(DomainError):
    """drand couldn't be reached: a batch can't be committed without knowing drand's latest
    round."""

    code = "beacon_unavailable"


class BeaconLeadTooShortError(DomainError):
    """The commitment would be logged too close to its beacon (the server was slow): refused, so
    nobody can know the randomness before the commitment is public. Drawing again picks a later
    round."""

    code = "beacon_lead_too_short"


class EmailUnavailableError(DomainError):
    """The email provider didn't take the message."""

    code = "email_unavailable"


class WorkerUnavailableError(DomainError):
    """The CPU worker process died during the job (most likely out of memory)."""

    code = "worker_unavailable"


STATUS_CODES: dict[type[DomainError], int] = {
    UnauthenticatedError: 401,
    InvalidInputError: 422,
    PlanLimitExceededError: 402,
    InvalidWebhookError: 400,
    NotFoundError: 404,
    ForbiddenError: 403,
    ConflictError: 409,
    BeaconUnavailableError: 503,
    BeaconLeadTooShortError: 503,
    WorkerUnavailableError: 503,
    PaymentsUnavailableError: 503,
    EmailUnavailableError: 503,
    RateLimitedError: 429,
}


def status_code_for(error: DomainError) -> int:
    """The status of the nearest mapped class, so subclasses inherit their parent's status."""
    for cls in type(error).__mro__:
        if cls in STATUS_CODES:
            return STATUS_CODES[cls]
    return 500


async def _handle_domain_error(_: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, DomainError)
    content: dict[str, Any] = {"code": error.code, "message": error.message}
    if error.details is not None:
        content["details"] = error.details
    body = {"error": content}
    # Never cached: public views are cached for good once they exist, but not before.
    headers = {"Cache-Control": "no-store"}
    if isinstance(error, RateLimitedError) and error.details:
        headers["Retry-After"] = str(error.details["retry_after"])
    return JSONResponse(body, status_code=status_code_for(error), headers=headers)


def new_reference() -> str:
    """A short code, like ``7f3a-21c0``, that ties what a person sees to the server's log line."""
    digits = secrets.token_hex(4)
    return f"{digits[:4]}-{digits[4:]}"


async def report_unexpected_errors(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    """A bug, not a domain error: log it with a reference and answer in the usual error shape, so
    the app can show the reference for support. Installed inside CORS, so browsers can read it."""
    try:
        return await call_next(request)
    except Exception:
        reference = new_reference()
        path = request.url.path
        logger.exception("unexpected error %s on %s %s", reference, request.method, path)
        body = {
            "error": {
                "code": "internal_error",
                "message": "something went wrong on our side",
                "details": {"reference": reference},
            }
        }
        return JSONResponse(body, status_code=500, headers={"Cache-Control": "no-store"})


def install_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(DomainError, _handle_domain_error)
