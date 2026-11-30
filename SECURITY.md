# Security Policy

## Reporting a vulnerability

Do not open a public issue. Email the maintainer (see the GitHub profile)
with a description and, if possible, a minimal reproduction. You will get a
reply within 7 days.

## What is in scope

- The Worker (`index.js`, `lib.js`): authentication, token isolation,
  injection into D1 / FTS5 queries, data leakage between token roles.
- The importers (`importers/`): anything that would send precise GPS, street
  addresses or card numbers to the cloud.

## What is out of scope

- Your own Cloudflare account, tokens and D1 contents. Rotate any token you
  believe is exposed; the Worker never stores your data anywhere but your D1.
