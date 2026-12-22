# Glassbowl documentation

Glassbowl is a hosted tool for organisers to run multi-round raffle draws at their events: genuinely random, publicly verifiable draws in batches per round, a live projector view and audited redraws.

## Start here

| If you want to… | Read |
|---|---|
| Understand the product and its vocabulary | [Overview](overview.md) |
| See how the pieces fit | [Architecture](architecture.md) |
| Run it locally and make a change | [Development](development.md), then [Conventions](conventions.md) and [Testing](testing.md) |
| Check a draw, or write your own verifier | [Verification](verification.md) and the [algorithm spec](../spec/glassbowl-draw-v1.md) |
| Deploy it | [Deployment](deployment.md) and [Configuration](configuration.md) |

## How it works

- [How a draw works](draws.md): rounds, commit and reveal against drand, the resolver, redraws, voids.
- [Verification](verification.md): the audit log, the audit bundle, the verifiers, the algorithm contract.
- [Live updates](live-updates.md): the operator's event stream, the public views the projector and phones poll, the publishing rule.
- [Entry lists](entry-lists.md): imports, limits, the freeze, retention, large lists.
- [Plans and payments](plans-and-payments.md): Free and the Event Pass, checkout, the webhook, organiser logos.
- [Accounts and security](accounts-and-security.md): sign-in, email, CSRF and CORS, tenancy and roles, abuse limits.

## The code

- [Architecture](architecture.md): components, repository layout, the data flow of one draw.
- [Server](server.md): layers, code map and every route.
- [Web app](web.md): screens, code layout, design system, build and deploy.
- [Packages](packages.md): the Rust core and the packages built from it, `glassbowl-verify`, the spec and vectors.
- [Conventions](conventions.md): how code here is written.

## Running it

- [Development](development.md): prerequisites, first run, recipes, migrations.
- [Testing](testing.md): what runs where, shared vectors, server and web tests.
- [Configuration](configuration.md): every setting, by group.
- [Deployment](deployment.md): the free-tier topology, what it asks of the code, production setup.

## Keeping these docs current

A change that alters behaviour described here updates the page in the same pull request. Each page covers one topic and links to the others instead of repeating them. Planning documents and design notes don't belong here: decisions that matter to code go in the GitHub issue or in a code comment.
