import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Client, InStatement, createClient } from '@libsql/client';
import {
  AscentSnapshot,
  BoulderAscentSession,
} from '../../domain/models/boulder-ascent-session';
import { AscentPhase, OutboxMessage } from '../../domain/models/value-objects';
import { BoulderAscentRepositoryPort } from '../../domain/ports/ascent-ports';
import { ExecutionFrame } from '../../application/agent-bridge/ascent-agent-bridge';
import { ensureUserCreditSchema } from './libsql-users-store';

export interface StoredIdempotencyRecord {
  idempotencyKey: string;
  sessionId: string;
  operation: string;
  statusCode: number;
  responseJson: string;
  createdAt: string;
}

export interface PersistedSessionEnvelope {
  session: BoulderAscentSession;
  frames: ExecutionFrame[];
  outbox: OutboxMessage[];
  lastPushIdempotencyKey: string | null;
}

/**
 * libSQL persistence adapter implementing BoulderAscentRepositoryPort along with
 * transactional outbox storage, execution frame DNA chains, and idempotency records.
 */
export class LibsqlAscentRepository implements BoulderAscentRepositoryPort {
  private readonly _client: Client;
  private _schemaInitialized = false;
  private _schemaPromise: Promise<void> | null = null;

  constructor(databaseUrl?: string) {
    const resolvedUrl =
      databaseUrl ?? process.env['LIBSQL_URL'] ?? 'file:./data/sisyphus.db';

    if (resolvedUrl.startsWith('file:') && resolvedUrl !== 'file::memory:') {
      const filePath = resolvedUrl.slice('file:'.length);
      const absoluteDir = dirname(resolve(process.cwd(), filePath));
      mkdirSync(absoluteDir, { recursive: true });
    }

    this._client = createClient({ url: resolvedUrl });
  }

  public getClient(): Client {
    return this._client;
  }

  public async ensureSchema(): Promise<void> {
    if (this._schemaInitialized) return;
    if (this._schemaPromise) return this._schemaPromise;

    this._schemaPromise = (async () => {
      await this._client.batch(
        [
          `CREATE TABLE IF NOT EXISTS ascent_sessions (
            session_id TEXT PRIMARY KEY,
            pilgrim_id TEXT NOT NULL,
            altitude_mm TEXT NOT NULL,
            balance_micro_xi TEXT NOT NULL,
            phase TEXT NOT NULL,
            push_count INTEGER NOT NULL,
            prior_snapshot_json TEXT,
            last_push_idempotency_key TEXT,
            updated_at TEXT NOT NULL
          )`,
          `CREATE TABLE IF NOT EXISTS outbox_messages (
            message_id TEXT PRIMARY KEY,
            aggregate_type TEXT NOT NULL,
            aggregate_id TEXT NOT NULL,
            event_type TEXT NOT NULL,
            payload TEXT NOT NULL,
            staged_at TEXT NOT NULL,
            published_at TEXT
          )`,
          `CREATE INDEX IF NOT EXISTS idx_outbox_agg ON outbox_messages(aggregate_id, staged_at DESC)`,
          `CREATE TABLE IF NOT EXISTS execution_frames (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            step_index INTEGER NOT NULL,
            persona TEXT NOT NULL,
            tool_action TEXT NOT NULL,
            input_payload TEXT NOT NULL,
            output_result TEXT NOT NULL,
            cost_credits INTEGER NOT NULL,
            previous_dna_hash TEXT NOT NULL,
            dna_hash TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            UNIQUE(session_id, step_index)
          )`,
          `CREATE TABLE IF NOT EXISTS idempotency_keys (
            idempotency_key TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            operation TEXT NOT NULL,
            status_code INTEGER NOT NULL,
            response_json TEXT NOT NULL,
            created_at TEXT NOT NULL
          )`,
          `CREATE TABLE IF NOT EXISTS users (
            userId TEXT PRIMARY KEY,
            credits REAL NOT NULL,
            updatedAt TEXT NOT NULL
          )`,
          `CREATE TABLE IF NOT EXISTS pushHistory (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            userId TEXT NOT NULL,
            tributeAmount REAL NOT NULL,
            outcome TEXT NOT NULL CHECK(outcome IN ('reprieve', 'slip')),
            creditDelta REAL NOT NULL,
            balanceAfter REAL NOT NULL,
            reprieveProbability REAL NOT NULL,
            createdAt TEXT NOT NULL
          )`,
          `CREATE INDEX IF NOT EXISTS idx_push_history_user ON pushHistory(userId, id DESC)`,
          `INSERT OR IGNORE INTO users (userId, credits, updatedAt)
           SELECT pilgrim_id, ROUND(CAST(balance_micro_xi AS REAL) / 1000000.0, 6), updated_at
           FROM ascent_sessions`,
        ],
        'write'
      );

      const colsRes = await this._client.execute(`PRAGMA table_info(ascent_sessions)`);
      const hasStreakCol = colsRes.rows.some(
        (row) => String(row['name']) === 'streak_count'
      );
      if (!hasStreakCol) {
        await this._client.execute(
          `ALTER TABLE ascent_sessions ADD COLUMN streak_count INTEGER NOT NULL DEFAULT 0`
        );
      }

      await ensureUserCreditSchema(this._client);

      this._schemaInitialized = true;
    })();

    return this._schemaPromise;
  }

  public async load(sessionId: string): Promise<BoulderAscentSession | null> {
    await this.ensureSchema();
    const result = await this._client.execute({
      sql: `SELECT session_id, pilgrim_id, altitude_mm, balance_micro_xi, phase, push_count, streak_count, prior_snapshot_json
            FROM ascent_sessions WHERE session_id = ? LIMIT 1`,
      args: [sessionId],
    });

    if (result.rows.length === 0) return null;
    const row = result.rows[0];
    const priorJson = row['prior_snapshot_json'];
    const priorSnapshot =
      typeof priorJson === 'string' && priorJson.length > 0
        ? (JSON.parse(priorJson) as AscentSnapshot)
        : null;

    return BoulderAscentSession.rehydrate(
      {
        sessionId: String(row['session_id']),
        pilgrimId: String(row['pilgrim_id']),
        altitudeMm: String(row['altitude_mm']),
        balanceMicroXi: String(row['balance_micro_xi']),
        phase: String(row['phase']) as AscentPhase,
        pushCount: Number(row['push_count']),
        streakCount: Number(row['streak_count'] ?? 0),
      },
      priorSnapshot
    );
  }

  public async save(session: BoulderAscentSession): Promise<void> {
    await this.ensureSchema();
    const snapshot = session.getSnapshot();
    const prior = session.getPriorSnapshot();
    const outbox = session.getOutboxBuffer();
    const now = new Date().toISOString();

    const statements: InStatement[] = [
      {
        sql: `INSERT INTO ascent_sessions (
                session_id, pilgrim_id, altitude_mm, balance_micro_xi, phase, push_count, streak_count, prior_snapshot_json, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(session_id) DO UPDATE SET
                altitude_mm = excluded.altitude_mm,
                balance_micro_xi = excluded.balance_micro_xi,
                phase = excluded.phase,
                push_count = excluded.push_count,
                streak_count = excluded.streak_count,
                prior_snapshot_json = excluded.prior_snapshot_json,
                updated_at = excluded.updated_at`,
        args: [
          snapshot.sessionId,
          snapshot.pilgrimId,
          snapshot.altitudeMm,
          snapshot.balanceMicroXi,
          snapshot.phase,
          snapshot.pushCount,
          snapshot.streakCount ?? 0,
          prior ? JSON.stringify(prior) : null,
          now,
        ],
      },
      {
        sql: `INSERT INTO users (userId, credits, updatedAt) VALUES (?, ?, ?)
              ON CONFLICT(userId) DO UPDATE SET
                credits = excluded.credits,
                updatedAt = excluded.updatedAt`,
        args: [
          snapshot.pilgrimId,
          Math.round((Number(snapshot.balanceMicroXi) / 1_000_000) * 1_000_000) / 1_000_000,
          now,
        ],
      },
    ];

    for (const msg of outbox) {
      statements.push({
        sql: `INSERT OR IGNORE INTO outbox_messages (
                message_id, aggregate_type, aggregate_id, event_type, payload, staged_at, published_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        args: [
          msg.messageId,
          msg.aggregateType,
          msg.aggregateId,
          msg.eventType,
          msg.payload,
          msg.stagedAt,
          msg.publishedAt,
        ],
      });
    }

    await this._client.batch(statements, 'write');
    session.clearUncommittedEvents();
    session.clearOutboxBuffer();
  }

  /**
   * Atomically persists execution frame, optional last push idempotency key, and cached response.
   */
  public async commitFrameAndIdempotency(params: {
    sessionId: string;
    frame: ExecutionFrame;
    idempotencyKey: string;
    operation: string;
    statusCode: number;
    responseJson: string;
    lastPushIdempotencyKey?: string | null;
  }): Promise<void> {
    await this.ensureSchema();
    const statements: InStatement[] = [
      {
        sql: `INSERT INTO execution_frames (
                session_id, step_index, persona, tool_action, input_payload, output_result,
                cost_credits, previous_dna_hash, dna_hash, timestamp
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          params.sessionId,
          params.frame.stepIndex,
          params.frame.persona,
          params.frame.toolAction,
          JSON.stringify(params.frame.inputPayload),
          JSON.stringify(params.frame.outputResult),
          params.frame.costCredits,
          params.frame.previousDnaHash,
          params.frame.dnaHash,
          params.frame.timestamp,
        ],
      },
      {
        sql: `INSERT OR REPLACE INTO idempotency_keys (
                idempotency_key, session_id, operation, status_code, response_json, created_at
              ) VALUES (?, ?, ?, ?, ?, ?)`,
        args: [
          params.idempotencyKey,
          params.sessionId,
          params.operation,
          params.statusCode,
          params.responseJson,
          new Date().toISOString(),
        ],
      },
    ];

    if (params.lastPushIdempotencyKey !== undefined) {
      statements.push({
        sql: `UPDATE ascent_sessions SET last_push_idempotency_key = ? WHERE session_id = ?`,
        args: [params.lastPushIdempotencyKey, params.sessionId],
      });
    }

    await this._client.batch(statements, 'write');
  }

  public async getIdempotencyRecord(
    idempotencyKey: string
  ): Promise<StoredIdempotencyRecord | null> {
    await this.ensureSchema();
    const res = await this._client.execute({
      sql: `SELECT idempotency_key, session_id, operation, status_code, response_json, created_at
            FROM idempotency_keys WHERE idempotency_key = ? LIMIT 1`,
      args: [idempotencyKey],
    });
    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    return {
      idempotencyKey: String(row['idempotency_key']),
      sessionId: String(row['session_id']),
      operation: String(row['operation']),
      statusCode: Number(row['status_code']),
      responseJson: String(row['response_json']),
      createdAt: String(row['created_at']),
    };
  }

  public async getExecutionFrames(sessionId: string): Promise<ExecutionFrame[]> {
    await this.ensureSchema();
    const res = await this._client.execute({
      sql: `SELECT step_index, persona, tool_action, input_payload, output_result,
                   cost_credits, previous_dna_hash, dna_hash, timestamp
            FROM execution_frames
            WHERE session_id = ?
            ORDER BY step_index ASC`,
      args: [sessionId],
    });

    return res.rows.map((row) => ({
      stepIndex: Number(row['step_index']),
      persona: String(row['persona']),
      toolAction: String(row['tool_action']),
      inputPayload: JSON.parse(String(row['input_payload'])) as Record<string, unknown>,
      outputResult: JSON.parse(String(row['output_result'])) as Record<string, unknown>,
      costCredits: Number(row['cost_credits']),
      previousDnaHash: String(row['previous_dna_hash']),
      dnaHash: String(row['dna_hash']),
      timestamp: String(row['timestamp']),
    }));
  }

  public async getOutboxMessages(
    sessionId: string,
    limit = 25
  ): Promise<OutboxMessage[]> {
    await this.ensureSchema();
    const res = await this._client.execute({
      sql: `SELECT message_id, aggregate_type, aggregate_id, event_type, payload, staged_at, published_at
            FROM outbox_messages
            WHERE aggregate_id = ?
            ORDER BY rowid DESC
            LIMIT ?`,
      args: [sessionId, limit],
    });

    return res.rows.map((row) => ({
      messageId: String(row['message_id']),
      aggregateType: String(row['aggregate_type']),
      aggregateId: String(row['aggregate_id']),
      eventType: String(row['event_type']),
      payload: String(row['payload']),
      stagedAt: String(row['staged_at']),
      publishedAt: row['published_at'] ? String(row['published_at']) : null,
    }));
  }

  public async loadSessionEnvelope(
    sessionId: string
  ): Promise<PersistedSessionEnvelope | null> {
    const session = await this.load(sessionId);
    if (!session) return null;

    const [frames, outbox, metaRes] = await Promise.all([
      this.getExecutionFrames(sessionId),
      this.getOutboxMessages(sessionId, 30),
      this._client.execute({
        sql: `SELECT last_push_idempotency_key FROM ascent_sessions WHERE session_id = ? LIMIT 1`,
        args: [sessionId],
      }),
    ]);

    const lastPushKeyRaw = metaRes.rows[0]?.['last_push_idempotency_key'];
    return {
      session,
      frames,
      outbox,
      lastPushIdempotencyKey:
        typeof lastPushKeyRaw === 'string' && lastPushKeyRaw.length > 0
          ? lastPushKeyRaw
          : null,
    };
  }

  public async getLatestSessionId(): Promise<string | null> {
    await this.ensureSchema();
    const res = await this._client.execute(
      `SELECT session_id FROM ascent_sessions ORDER BY updated_at DESC LIMIT 1`
    );
    if (res.rows.length === 0) return null;
    return String(res.rows[0]['session_id']);
  }

  public async close(): Promise<void> {
    this._client.close();
  }
}
