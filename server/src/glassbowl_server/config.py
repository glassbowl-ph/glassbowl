"""Settings, read from the environment or a local ``.env`` file.

Settings come in groups, and each environment variable is named after its group:
``GB_DATABASE_URL`` sets ``settings.database.url``, and ``GB_LIMITS_SIGN_IN_PER_IP`` sets
``settings.limits.sign_in_per_ip``. ``.env.example`` lists them all.
"""

from datetime import timedelta
from typing import Annotated, Literal, Self

from pydantic import BaseModel, PostgresDsn, SecretStr, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from glassbowl_draw.drand import PERIOD_SECONDS
from glassbowl_server.integrations.email import DEFAULT_SENDER
from glassbowl_server.rate_limits import Rate, RateSetting
from glassbowl_server.rules.plans import FREE_EVENTS_PER_MONTH

RateEnv = Annotated[RateSetting, NoDecode]
"""Read from the environment as written (``5/15m``), not as JSON."""


class DatabaseSettings(BaseModel):
    """``GB_DATABASE_*``: where Postgres is."""

    url: PostgresDsn
    """Async SQLAlchemy URL the app connects with (required). Its login is a member of the
    ``glassbowl_app`` role, which can't change the audit log. Locally it comes from ``.env``."""

    migration_url: PostgresDsn | None = None
    """URL for migrations, as the schema owner; defaults to ``url``."""

    listen_url: PostgresDsn | None = None
    """URL for the live stream's ``LISTEN`` connection; defaults to ``url``. ``LISTEN`` needs a
    session-level connection, so with Neon this is the direct endpoint, not the pooler."""


class AppSettings(BaseModel):
    """``GB_APP_*``: the web app this API serves."""

    url: str = "http://localhost:5173"
    """Where the web app runs: sign-in links point at ``{url}/sign-in?token=...``, and its origin
    is the one CORS lets call the API with the session cookie."""

    extra_cors_origins: list[str] = []
    """More origins allowed to call the API with credentials, beyond ``url``'s (a JSON list).
    Empty in production: ``www.glassbowl.app`` redirects to the app, and preview deployments on
    ``pages.dev`` are cross-site, so the session cookie wouldn't reach the API from them."""


LOCAL_SIGN_IN_CODE_KEY = b"glassbowl local development sign-in code key"
"""Keys sign-in codes without ``GB_AUTH_SIGN_IN_CODE_KEY``: local development only, since it's
public."""


class AuthSettings(BaseModel):
    """``GB_AUTH_*``: sign-in links and codes, and sessions."""

    sign_in_link_lifetime: timedelta = timedelta(minutes=15)
    """How long a sign-in email's link and code work (they're sent together)."""
    session_lifetime: timedelta = timedelta(days=30)

    secure_cookies: bool = True
    """Send the session cookie over HTTPS only. Turn off only for local HTTP."""

    sign_in_code_key: SecretStr | None = None
    """A random secret the stored sign-in codes are keyed with (HMAC-SHA256). A code has only a
    million values, so without a key anyone who read the database could try them all at once.
    Required wherever the app is deployed; locally a fixed development key stands in."""

    def code_key(self) -> bytes:
        """``sign_in_code_key``'s bytes, or the development key without one (refused when
        deployed: ``app.create_app`` checks)."""
        if self.sign_in_code_key is None:
            return LOCAL_SIGN_IN_CODE_KEY
        return self.sign_in_code_key.get_secret_value().encode()


class DrawSettings(BaseModel):
    """``GB_DRAWS_*``: commitments, drand beacons and the resolver that reveals batches."""

    beacon_lead: timedelta = timedelta(seconds=10)
    """How far ahead a commitment's drand round is: enough to log and publish the commitment
    before anyone can know the randomness."""

    beacon_min_lead: timedelta = timedelta(seconds=3)
    """The least lead a commitment may have when it's logged. Below it (a slow replay or
    database), the draw is refused and can be retried."""

    beacon_unavailable_after: timedelta = timedelta(minutes=2)
    """How long after its round is due a batch waits for drand before it is voided."""

    resolver_interval: timedelta = timedelta(seconds=1)
    """How often the resolver retries while a due batch is waiting for its beacon. With nothing
    pending it doesn't poll at all (see ``draws/resolver.py``)."""

    resolver_enabled: bool = True
    """Run the in-process task that resolves due batches. Tests turn it off and call it."""

    fixture_beacons: bool = False
    """Draw against stand-in beacons this server makes up on drand's schedule, instead of drand
    (``draws/beacons.py``). Local development only: anyone can predict those beacons."""

    @model_validator(mode="after")
    def _min_lead_fits(self) -> Self:
        # A commitment's lead starts up to a period short of beacon_lead; below the minimum,
        # every draw would be refused.
        period = timedelta(seconds=PERIOD_SECONDS)
        if self.beacon_min_lead > self.beacon_lead - 2 * period:
            raise ValueError(
                "GB_DRAWS_BEACON_MIN_LEAD must be at least two drand periods (6 s) below"
                " GB_DRAWS_BEACON_LEAD"
            )
        return self


class LiveSettings(BaseModel):
    """``GB_LIVE_*``: the public live view and its stream."""

    version_cache_ttl: timedelta = timedelta(seconds=1)
    """How long each event's public version is held in memory between database reads."""


class RetentionSettings(BaseModel):
    """``GB_RETENTION_*``: deleting private columns once they're due, and used or expired
    sign-in links and expired sessions."""

    sweep_every: timedelta = timedelta(hours=1)
    """How often, at most, the sweep looks for private columns due for deletion and purges old
    sign-in links and sessions. It runs only when a request uses the database, never on a timer
    (``services/retention.py``)."""

    enabled: bool = True
    """Run the sweep (private columns, sign-in links, sessions) when requests come in. Tests
    turn it off and call it."""


class EmailSettings(BaseModel):
    """``GB_EMAIL_*``: outgoing email (sign-in links, invites)."""

    resend_api_key: SecretStr | None = None
    """A Resend API key with sending access only (``re_…``): email goes through Resend's HTTPS
    API. Required wherever the app is deployed."""

    sender: str = DEFAULT_SENDER
    """The From address, on the domain verified in Resend."""

    log_only: bool = False
    """Write outgoing email, sign-in links included, to the log instead of sending it. Local
    development only: anyone who can read the log could sign in as anyone."""


PolarServer = Literal["sandbox", "production"]


class PolarSettings(BaseModel):
    """``GB_POLAR_*``: Event Pass checkout through Polar, the merchant of record, and its
    webhook."""

    access_token: SecretStr | None = None
    """An organization access token (``polar_oat_…``) scoped to ``checkouts:write`` and
    ``orders:read``. Without it, "Upgrade this event" answers that payments aren't set up."""

    event_pass_product: str | None = None
    """The Event Pass product's ID in Polar (a UUID)."""

    webhook_secret: SecretStr | None = None
    """The webhook endpoint's signing secret (``whsec_…``). Without it, the webhook refuses
    every delivery."""

    server: PolarServer = "sandbox"
    """Which Polar the token belongs to: sandbox takes test cards only. Tokens, products and
    secrets differ between the two."""


class LimitSettings(BaseModel):
    """``GB_LIMITS_*``: free-tier abuse limits, written like ``5/15m`` or ``30/h`` (units s, m, h,
    d). Changing one needs a restart with the new value, not a new build."""

    free_events_per_month: RateEnv = FREE_EVENTS_PER_MONTH
    """How many events still on the free plan one account may have started in any 30 days. Every
    new event starts free, so this caps creating events too; one since put on a paid plan stops
    counting."""

    sign_in_per_email: RateEnv = Rate(5, timedelta(minutes=15))
    """Sign-in links emailed to one inbox (``+tags`` ignored), so nobody can flood it. Over it,
    the request is answered as usual but nothing more is sent: the recent links are there.
    Resent operator invites count too (429 over it), as does ``sign_in_overall``."""

    sign_in_per_ip: RateEnv = Rate(30, timedelta(hours=1))
    """Sign-in links asked for from one IP address (an IPv6 /64), against bulk sign-ups."""

    sign_in_overall: RateEnv = Rate(90, timedelta(days=1))
    """Sign-in links sent in all, kept under the email provider's daily quota (Resend's free
    plan sends 100 a day) so other email still goes out. Raise it with the plan."""

    sign_in_codes_per_ip: RateEnv = Rate(30, timedelta(hours=1))
    """Sign-in codes tried from one IP address (an IPv6 /64), right or wrong, against guessing
    codes across many addresses. Each code also allows only 5 tries of its own."""

    imports_per_account: RateEnv = Rate(60, timedelta(hours=1))
    """List uploads (inspect, import and paste) by one account. Counted once the upload has
    arrived, so it limits the parsing, not the bandwidth (``api/body_limit.py`` caps that)."""


class ProxySettings(BaseModel):
    """``GB_PROXY_*``: finding the client's address behind the proxies in front of the API."""

    trust_forwarded_for: bool = False
    """Take the client's address from the last ``X-Forwarded-For`` entry, the one the hosting
    platform's own proxy adds (Render's). Off locally, where nothing adds it."""

    client_ip_header: str | None = None
    """A header with the client's address set by a proxy in front of the platform, such as
    ``CF-Connecting-IP`` for Cloudflare. Trusted only with ``edge_secret``."""

    edge_secret: SecretStr | None = None
    """A secret the proxy in front sends as ``X-Glassbowl-Edge`` (a Cloudflare Transform Rule).
    ``client_ip_header`` is trusted only on requests that carry it, since anyone can reach the
    platform's own address directly and send any header they like."""


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        # Ours alone: a DATABASE_URL or POLAR_ACCESS_TOKEN that other tools set can't leak in.
        env_prefix="GB_",
        env_file=".env",
        extra="ignore",
        env_nested_delimiter="_",
        env_nested_max_split=1,  # GB_EMAIL_RESEND_API_KEY is email.resend_api_key
    )

    database: DatabaseSettings
    app: AppSettings = AppSettings()
    auth: AuthSettings = AuthSettings()
    draws: DrawSettings = DrawSettings()
    live: LiveSettings = LiveSettings()
    retention: RetentionSettings = RetentionSettings()
    email: EmailSettings = EmailSettings()
    polar: PolarSettings = PolarSettings()
    limits: LimitSettings = LimitSettings()
    proxy: ProxySettings = ProxySettings()

    @property
    def looks_deployed(self) -> bool:
        """HTTPS cookies or an HTTPS app: anything only safe locally is refused."""
        return self.auth.secure_cookies or self.app.url.startswith("https://")

    @model_validator(mode="after")
    def _fixture_beacons_local_only(self) -> Self:
        # Draws against predictable beacons go into an append-only log for good.
        if self.draws.fixture_beacons and self.looks_deployed:
            raise ValueError(
                "GB_DRAWS_FIXTURE_BEACONS is for local development only: set"
                " GB_AUTH_SECURE_COOKIES=false and serve the app over plain HTTP to use it"
            )
        return self

    @model_validator(mode="after")
    def _email_log_local_only(self) -> Self:
        # A sign-in link in a log signs in whoever reads it.
        if self.email.log_only and self.looks_deployed:
            raise ValueError(
                "GB_EMAIL_LOG_ONLY is for local development only: set GB_EMAIL_RESEND_API_KEY to"
                " send email, or set GB_AUTH_SECURE_COOKIES=false and serve the app over plain HTTP"
            )
        return self
