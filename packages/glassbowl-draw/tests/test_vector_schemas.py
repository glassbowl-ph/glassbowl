import json
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator

VECTORS = Path(__file__).resolve().parents[3] / "vectors"
SCHEMAS = VECTORS / "schema"
VECTOR_FILES = sorted(VECTORS.glob("*.json"))


def load(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def test_every_vector_file_has_a_schema() -> None:
    names = {path.stem for path in VECTOR_FILES}
    schemas = {path.name.removesuffix(".schema.json") for path in SCHEMAS.glob("*.schema.json")}
    assert names == schemas
    assert names >= {"canonical", "merkle", "sequence", "raffle"}


@pytest.mark.parametrize("path", VECTOR_FILES, ids=lambda path: path.name)
def test_vector_file_matches_its_schema(path: Path) -> None:
    schema = load(SCHEMAS / f"{path.stem}.schema.json")
    Draft202012Validator.check_schema(schema)
    errors = sorted(
        Draft202012Validator(schema).iter_errors(load(path)), key=lambda e: list(e.path)
    )
    assert not errors, "\n".join(f"{list(e.path)}: {e.message}" for e in errors[:5])


def test_schemas_reject_a_broken_vector() -> None:
    schema = load(SCHEMAS / "merkle.schema.json")
    broken = load(VECTORS / "merkle.json")
    broken["pools"][0]["root"] = "ABC"  # not 64 lowercase hex characters
    assert not Draft202012Validator(schema).is_valid(broken)


def test_the_bundle_cases_match_their_schema() -> None:
    schema = load(SCHEMAS / "bundles" / "cases.schema.json")
    Draft202012Validator.check_schema(schema)
    cases = load(VECTORS / "bundles" / "cases.json")
    errors = list(Draft202012Validator(schema).iter_errors(cases))
    assert not errors, "\n".join(f"{list(e.path)}: {e.message}" for e in errors[:5])
    names = [case["name"] for case in cases["cases"]]
    assert len(set(names)) == len(names)
