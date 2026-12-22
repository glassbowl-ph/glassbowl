# Conventions

How code in this repository is written. Tools check what they can (`just check`); the rest is for authors and reviewers.

Related: [Development](development.md) · [Testing](testing.md) · [Server](server.md) · [Web app](web.md)

## Everywhere

- **Functions** do one thing at one level of abstraction. Prefer guard clauses to nesting. A function either changes state or answers a question.
- **Names** use the domain's words: entry, round, batch, commitment, beacon, redraw, void, freeze. Verbs for functions, nouns for types, predicates for booleans. One word per concept.
- **Parameters:** few. Related values travel together as a type; a boolean that switches behaviour is two functions or an enum.
- **Comments** say why: a business rule, a constraint, a workaround and its issue. Not what the next line does. A `TODO` names its issue.
- **Scope:** change what the task needs. Code you touch ends a little cleaner; unrelated code is left alone so the diff stays reviewable.
- **No secrets in the repository.** Local settings go in `.env` (gitignored); production settings in the host's environment or `.env.production` (gitignored).

## Python

- Python 3.12+, ruff (lint and format, line length 100), mypy strict. `just fix` applies ruff's fixes.
- Type everything; prefer dataclasses and `StrEnum` over loose dicts and strings.
- Failures are typed errors, not `None` or sentinels. `None` means "not found" only.
- Release resources with context managers.

### Server

- **Layers:** routes (`api/`) → services (`services/`) → repositories (`repositories/`). Routes don't decide; services don't write SQL; repositories don't apply business rules.
- **Pure rules** go in `rules/`, adapters for outside services in `integrations/`, both injected into services so tests use fakes.
- **Errors:** raise a domain error from `errors.py`. Its HTTP status code is mapped there and nowhere else. Every error body is `{"error": {code, message, details}}`.
- **Permissions:** services call `authorize`/`permissions.require` before acting.
- **Audit:** every change to an event appends to its audit chain in the same transaction. Payloads hold account IDs, never emails or other personal data, because the log becomes public. A payload's shape is part of what verifiers check: changing it is a compatibility decision.
- **Idle means no queries:** nothing on a timer may touch Postgres while idle.
- **Settings:** grouped models in `config.py`, read from `GB_GROUP_FIELD` variables ([Configuration](../operations/configuration.md)).
- **Migrations:** never edit a merged migration; models must match migrations.

### Draw engine

The `glassbowl-draw/v1` contract in [Verification](../product/verification.md#the-algorithm-contract) overrides everything else: output bytes never change for the same input, and the Rust core, the only implementation, passes `vectors/`.

## TypeScript

- Strict TypeScript, oxlint, vitest. Function components and hooks.
- One folder per feature under `web/src/`; what several features share goes in `lib/` or `components/`.
- A hook does one job; data fetching lives in hooks, rendering in components.
- Raw colours only in `styles/tokens.css`; components use the tokens.
- Accessible by default: roles and labels on interactive elements, and tests find elements the way users do.

## Commits and pull requests

- Imperative subject lines ("Add…", "Move…"), with a body that says why.
- Reference the issue: `Closes #N`, or `Refs #N` when the issue isn't fully done.
- `just check` passes before a pull request; CI runs it again.
