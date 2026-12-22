# Glassbowl documentation

Glassbowl is a hosted tool for organisers to run multi-round raffle draws at their events: genuinely random, publicly verifiable draws in batches per round, a live projector view and audited redraws.

## Start here

| If you want to… | Read |
|---|---|
| Understand the product and its vocabulary | [Overview](product/overview.md) |
| See how the pieces fit | [Architecture](code/architecture.md) |
| Run it locally and make a change | [Development](code/development.md), then [Conventions](code/conventions.md) and [Testing](code/testing.md) |
| Check a draw, or write your own verifier | [Verification](product/verification.md) and the [algorithm spec](../spec/glassbowl-draw-v1.md) |
| Deploy it, or measure it | [Deployment](operations/deployment.md), [Configuration](operations/configuration.md) and [Measuring](operations/measuring.md) |

The pages sit in three folders, each listed here in reading order.

## [Product](product/): what Glassbowl does, and why a draw can be trusted

1. [Overview](product/overview.md): who uses it, why anyone can trust a draw, the vocabulary, the product decisions. Read this first.
2. [How a draw works](product/draws.md): rounds, commit and reveal against drand, the resolver, redraws, voids.
3. [Verification](product/verification.md): the audit log, the audit bundle, the verifiers, the algorithm contract.
4. [Entry lists](product/entry-lists.md): imports, limits, the freeze, retention, large lists.
5. [Live updates](product/live-updates.md): the operator's event stream, the public views the projector and phones poll, the publishing rule.
6. [Plans and payments](product/plans-and-payments.md): Free and the Event Pass, checkout, the webhook, organiser logos.
7. [Accounts and security](product/accounts-and-security.md): sign-in, email, CSRF and CORS, tenancy and roles, abuse limits.

## [Code](code/): how it's built, and how to change it

1. [Architecture](code/architecture.md): components, repository layout, the data flow of one draw.
2. [Server](code/server.md): layers, code map and every route.
3. [Web app](code/web.md): screens, code layout, design system, build and deploy.
4. [Packages](code/packages.md): the Rust core and the packages built from it, `glassbowl-verify`, the spec and vectors.
5. [Conventions](code/conventions.md): how code here is written.
6. [Development](code/development.md): prerequisites, first run, recipes, migrations.
7. [Testing](code/testing.md): what runs where, shared vectors, server and web tests.

## [Operations](operations/): running it in production

1. [Configuration](operations/configuration.md): every setting, by group.
2. [Deployment](operations/deployment.md): the free-tier topology, what it asks of the code, production setup, checks after deploying.
3. [Measuring](operations/measuring.md): the `measure-*` scripts, the providers' dashboards, and the results so far.

## Keeping these docs current

A change that alters behaviour described here updates the page in the same pull request. Each page covers one topic and links to the others instead of repeating them. A new page goes in the folder it belongs to and in this index, in its place in the reading order. Planning documents and design notes don't belong here: decisions that matter to code go in the GitHub issue or in a code comment.
