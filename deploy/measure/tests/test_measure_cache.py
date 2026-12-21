from glassbowl_measure.cache import notes
from glassbowl_measure.report import CacheRow, cache_report


def _row(what: str, attempt: int, cf: str | None, control: str | None) -> CacheRow:
    return CacheRow(what, attempt, 200, cf, None, control)


def test_cache_report_and_notes() -> None:
    forever = "public, max-age=31536000, immutable"
    rows = [
        _row("version", 1, "DYNAMIC", "no-cache"),
        _row("version", 2, "DYNAMIC", "no-cache"),
        _row("result (immutable)", 1, "MISS", forever),
        _row("result (immutable)", 2, "MISS", forever),
    ]
    report = cache_report(rows)
    assert "| version | 1 | 200 | DYNAMIC | (none) | `no-cache` | (none) |" in report
    said = notes(rows)
    assert any("result (immutable): the second try wasn't a HIT (MISS)" in n for n in said)
    assert any("sends no `s-maxage`" in n for n in said)

    hit = [*rows[:3], _row("result (immutable)", 2, "HIT", forever)]
    assert not any("wasn't a HIT" in n for n in notes(hit))


def test_notes_say_when_cloudflare_isnt_in_the_way() -> None:
    rows = [_row("version", 1, None, "no-cache"), _row("version", 2, None, "no-cache")]
    said = notes(rows)
    assert any("didn't go through Cloudflare" in n for n in said)
    assert not any("wasn't a HIT" in n for n in said)
