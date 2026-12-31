---
type: adr
description: "Architecture of the agent system: every behaviour rule has a skill and a check, two layers of gates (form by hooks, content by review), artifacts that can be parsed, gate errors that stop and report."
date: 2026-12-19
owner: maintainer
related: 0018, 0022
---

# ADR 0019: Behaviour rule, skill and gate

## Context

Rules in a prompt alone do not hold: the more there are, the fewer are followed, and an agent that wrote something does not reliably see its own mistakes. Persona labels do not raise quality; checks do.

## Decision

1. **Formula.** Quality = behaviour rule + skill + gate. Objective rules are checked by hooks (form). Judgement is a review by a session that did not do the work (content). The same two layers count in every area; only the items differ.
2. **Personas hold a mandate, what they own and their rules.** No tenure, no adjectives of style.
3. **Artifacts the gates read.** Step state, acceptance criteria with examples, scope, findings and verdicts stand in blocks with fixed keys.
4. **Existing tests are read-only while a step is built.** The tests of a step run at its end.
5. **Evidence has a ceiling.** A claim about users without a source is low confidence, published research at most medium, own measurements can be high.
6. **Gate errors are not a pass.** Work stops with a report: what was checked, the real error, the options. The user decides.
7. **Review once per larger step**, when it is declared done, not per edit.
8. **Every host is probed** after an update: a rule is visible, a skill loads, a gate blocks.

## Consequences

- More checks per step, visible in the logs.
- ADR 0022 builds the gates as an engine in the MCP server.

## Alternatives

- **Rules in the prompt only:** ignored in silence. Rejected.
- **Review of every edit:** cost without a matching gain. Rejected.
- **Go on when a gate breaks:** a broken gate becomes a silent violation. Rejected.
