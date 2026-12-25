# ADR 0001: Aggregate Boundary, Outbox Pattern, and Sandboxed Klepsydra Isolation

## Status
Accepted

## Context
Sisyphus's Ascent requires strict state consistency, deterministic auditability of Klepsydra Engine outcomes, and runtime federation into host workspaces. High-frequency interactions, prospective network disconnects, and saga compensation require an atomic domain boundary.

## Decision Outcome
Chosen Option: **Hexagonal Domain-Driven Design with `BoulderAscentSession` Aggregate Root, libSQL Transactional Outbox, Hono on Bun, and DNA Execution Framing**.

### Justification
- **Single Aggregate Root (`BoulderAscentSession`)**: Encapsulates all invariants (altitude clamping, tribute floor, eternal recurrence reset) in one transactional boundary.
- **Transactional Outbox Contract**: State persistence, idempotency cache, execution frames, and staged outbox events commit atomically in libSQL.
- **Zero-Node Backend**: Runs on Bun + Hono + `@libsql/client` with Web-standard Request/Response integration into Angular SSR.
- **DNA Execution Framing**: Every state mutation is chained via SHA-256 hashes for tamper detection and step-level replay.
