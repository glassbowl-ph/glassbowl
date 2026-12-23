"""Which days an event may be dated.

An event can't be dated before today in its own time zone (UTC without one): the audit page
says the list was "locked in before the first draw" on a date, and a past event date would
contradict it. The rule applies when the date is set (a new event, or a changed date); an event
whose stored date has since passed keeps it and can still change its other details.
"""

from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

from glassbowl_server.errors import PastEventDateError

PAST_DATE_MESSAGE = "The date can't be in the past. Pick today or a later date."


def check_event_date(day: date | None, time_zone: str | None, now: datetime) -> None:
    """Refuse ``day`` if it's before today in ``time_zone`` at ``now``; no date is fine."""
    if day is None:
        return
    zone = ZoneInfo(time_zone) if time_zone else UTC
    if day < now.astimezone(zone).date():
        raise PastEventDateError(PAST_DATE_MESSAGE, {"fields": {"date": PAST_DATE_MESSAGE}})
