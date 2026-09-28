# VBS Life Agent

VBS Life Agent is a provider-neutral personal AI assistant for email and everyday admin.

This repository is the technical source of truth for the Life Agent product. Gmail, Outlook/Hotmail/Microsoft 365, Yahoo and generic IMAP/SMTP read/search infrastructure is implemented locally behind the unified provider boundary. No live provider, deployment or production result is claimed in this checkpoint.

## Deterministic loop

Read PROMPT.md and execute one iteration.

The repository contains the governing PRD, security invariants, acceptance tests, progress state, CI contract, fixture policy and local verification scripts. Run npm test before committing.

## Current story

LA-01-01 through LA-04-01 are verified. LA-05-01 through LA-07-01 are implemented and contract-tested locally but blocked on dedicated-account live smoke tests. LA-08-01 is dependency-gated until the provider live gates pass.

## Safety

Never commit secrets, tokens, passwords, app passwords or real mailbox contents. Use synthetic fixtures, dedicated test accounts and bounded live smoke tests. All outbound provider actions must pass through the shared approval service.
