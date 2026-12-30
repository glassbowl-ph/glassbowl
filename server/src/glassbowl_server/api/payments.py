"""Payment routes: an owner's checkout, and the webhook Polar calls."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from glassbowl_server.api.deps import (
    CheckoutServiceDep,
    ClockDep,
    PaymentGatewayDep,
    SettingsDep,
)
from glassbowl_server.db import SessionDep
from glassbowl_server.integrations.payments import verify_webhook
from glassbowl_server.services.payments import PaymentWebhooks

router = APIRouter(tags=["payments"])

WEBHOOK_PATH = "/polar/webhook"


class CheckoutIn(BaseModel):
    step: Literal["details", "check", "rounds", "lock"] = "check"
    """The setup step Polar sends the organiser back to."""


class CheckoutOut(BaseModel):
    url: str
    """Polar's hosted payment page: the app sends the browser there."""


@router.post("/events/{event_id}/checkout")
async def start_checkout(
    event_id: uuid.UUID,
    service: CheckoutServiceDep,
    body: CheckoutIn | None = None,
) -> CheckoutOut:
    step = (body or CheckoutIn()).step
    return CheckoutOut(url=await service.start(event_id, step))


class ReceivedOut(BaseModel):
    received: bool = True


def get_payment_webhooks(
    session: SessionDep, clock: ClockDep, gateway: PaymentGatewayDep
) -> PaymentWebhooks:
    return PaymentWebhooks(session, clock, gateway)


@router.post(WEBHOOK_PATH)
async def polar_webhook(
    request: Request,
    settings: SettingsDep,
    webhooks: Annotated[PaymentWebhooks, Depends(get_payment_webhooks)],
) -> ReceivedOut:
    """Signed by Polar (Standard Webhooks: ``webhook-id``, ``webhook-timestamp`` and
    ``webhook-signature``), checked against the raw body before anything is parsed. Answers 200
    for events it ignores too, so Polar doesn't retry them."""
    secret = settings.polar.webhook_secret
    delivery = verify_webhook(
        await request.body(), request.headers, secret.get_secret_value() if secret else None
    )
    await webhooks.handle(delivery)
    return ReceivedOut()
