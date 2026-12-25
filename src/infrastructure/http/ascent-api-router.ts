import { Hono } from 'hono';
import { AscentAgentBridge } from '../../application/agent-bridge/ascent-agent-bridge';
import {
  BoulderAscentSession,
  KlepsydraResolutionSummary,
} from '../../domain/models/boulder-ascent-session';
import { GambleMode, OutboxMessage, WagerStance } from '../../domain/models/value-objects';
import {
  buildOutcomeCommentary,
  interpretBeepPrompt,
} from '../beep/beep-interpreter';
import { LibsqlAscentRepository } from '../persistence/libsql-ascent-repository';
import {
  InsufficientCreditsError,
  executeCashOutLaunch,
  executeChargedLaunch,
  getRecentPushHistory,
  getTopLeaderboard,
  getUserAuthProvider,
  getUserBalance,
  removeLastPushFromHistory,
  settlePendingLaunch,
  syncAscentPushToHistory,
  updateUserCreditsAndLogGamble,
  updateUserCreditsAndLogPush,
  upsertAppwriteUser,
} from '../persistence/libsql-users-store';
import {
  AppwriteAuthError,
  AppwriteJwtVerifier,
  AppwritePublicConfig,
  VerifiedAppwriteUser,
  getAppwritePublicConfig,
  verifyAppwriteJwt,
} from '../auth/appwrite-auth';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX_64_REGEX = /^[0-9a-fA-F]{64}$/;
const USER_ID_REGEX = /^[a-zA-Z0-9._:-]{1,128}$/;

function parseStance(raw: unknown): WagerStance | null {
  if (raw === undefined || raw === null || raw === '') return 'steady';
  if (raw === 'steady' || raw === 'bold' || raw === 'hubris') return raw;
  return null;
}

function parseGambleMode(raw: unknown): GambleMode | null {
  if (raw === 'double_or_nothing' || raw === 'fate_dice') return raw;
  return null;
}

export interface ApiSessionResponse {
  session_id: string;
  pilgrim_id: string;
  altitude_mm: number;
  tribute_balance_micro_xi: number;
  phase: string;
  push_count: number;
  streak_count: number;
  dna_hash: string;
  aegis_valid: boolean;
  can_compensate: boolean;
  last_push_idempotency_key: string | null;
  resolution: KlepsydraResolutionSummary | null;
  execution_frames: ReturnType<AscentAgentBridge['getExecutionLog']>;
  outbox_events: OutboxMessage[];
}

function problemResponse(
  status: number,
  typeSlug: string,
  title: string,
  detail: string,
  instance: string
): Response {
  return new Response(
    JSON.stringify({
      type: `https://sisyphus.ascent/problems/${typeSlug}`,
      title,
      status,
      detail,
      instance,
    }),
    {
      status,
      headers: {
        'Content-Type': 'application/problem+json; charset=utf-8',
      },
    }
  );
}

function formatSessionResponse(params: {
  session: BoulderAscentSession;
  bridge: AscentAgentBridge;
  outbox: OutboxMessage[];
  lastPushIdempotencyKey: string | null;
  resolution?: KlepsydraResolutionSummary | null;
}): ApiSessionResponse {
  const snapshot = params.session.getSnapshot();
  return {
    session_id: snapshot.sessionId,
    pilgrim_id: snapshot.pilgrimId,
    altitude_mm: Number(snapshot.altitudeMm),
    tribute_balance_micro_xi: Number(snapshot.balanceMicroXi),
    phase: snapshot.phase,
    push_count: snapshot.pushCount,
    streak_count: snapshot.streakCount ?? 0,
    dna_hash: params.bridge.getLatestDnaHash(),
    aegis_valid: params.bridge.verifyIntegrityChain(),
    can_compensate:
      params.session.getPriorSnapshot() !== null &&
      params.lastPushIdempotencyKey !== null,
    last_push_idempotency_key: params.lastPushIdempotencyKey,
    resolution: params.resolution ?? null,
    execution_frames: params.bridge.getExecutionLog(),
    outbox_events: params.outbox,
  };
}

function generateEntropyHex(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export interface AscentApiRouterOptions {
  verifyAppwriteJwt?: AppwriteJwtVerifier;
  getAppwriteConfig?: () => AppwritePublicConfig;
}

function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : '';
}

/**
 * Pure Hono + libSQL REST API router without Angular SSR coupling.
 */
export function createAscentApiApp(
  repo: LibsqlAscentRepository,
  options: AscentApiRouterOptions = {}
): Hono {
  const app = new Hono();
  const verifyJwt: AppwriteJwtVerifier = options.verifyAppwriteJwt ?? verifyAppwriteJwt;
  const getAuthConfig = options.getAppwriteConfig ?? getAppwritePublicConfig;

  async function requireVerifiedAuth(c: {
    req: { header: (name: string) => string | undefined; path: string };
  }): Promise<{ user?: VerifiedAppwriteUser; error?: Response }> {
    const authHeader = c.req.header('Authorization');
    const token = extractBearerToken(authHeader);
    if (!token) {
      return {
        error: problemResponse(
          401,
          'unauthorized',
          'Authentication Required',
          'Provide a valid Appwrite Bearer session token.',
          c.req.path
        ),
      };
    }

    try {
      const user = await verifyJwt(token);
      return { user };
    } catch (err) {
      const status = err instanceof AppwriteAuthError ? err.status : 401;
      return {
        error: problemResponse(
          status,
          status === 503 ? 'appwrite-not-configured' : 'invalid-auth-token',
          status === 503 ? 'Appwrite Not Configured' : 'Invalid Session Token',
          err instanceof Error ? err.message : 'Unable to verify Appwrite session token.',
          c.req.path
        ),
      };
    }
  }

  async function authorizeActor(
    c: { req: { header: (name: string) => string | undefined; path: string } },
    targetUserId?: string
  ): Promise<{ user: VerifiedAppwriteUser | null; error?: Response }> {
    const authHeader = c.req.header('Authorization');
    if (authHeader !== undefined) {
      const token = extractBearerToken(authHeader);
      if (!token) {
        return {
          user: null,
          error: problemResponse(
            401,
            'invalid-auth-header',
            'Invalid Authorization Header',
            'Authorization header must use Bearer <token> format.',
            c.req.path
          ),
        };
      }
      try {
        const verified = await verifyJwt(token);
        if (targetUserId && targetUserId !== verified.userId) {
          return {
            user: null,
            error: problemResponse(
              403,
              'forbidden-user-mismatch',
              'Forbidden Resource Access',
              'Authenticated Appwrite user does not own the requested pilgrim record.',
              c.req.path
            ),
          };
        }
        return { user: verified };
      } catch (err) {
        const status = err instanceof AppwriteAuthError ? err.status : 401;
        return {
          user: null,
          error: problemResponse(
            status,
            status === 503 ? 'appwrite-not-configured' : 'invalid-auth-token',
            status === 503 ? 'Appwrite Not Configured' : 'Invalid Session Token',
            err instanceof Error ? err.message : 'Unable to verify Appwrite session token.',
            c.req.path
          ),
        };
      }
    }

    if (targetUserId) {
      const provider = await getUserAuthProvider(repo.getClient(), targetUserId);
      if (provider === 'appwrite') {
        return {
          user: null,
          error: problemResponse(
            401,
            'appwrite-auth-required',
            'Appwrite Sign-In Required',
            'This pilgrim record is protected by Appwrite authentication.',
            c.req.path
          ),
        };
      }
    }

    return { user: null };
  }

  app.get('/api/health', async (c) => {
    await repo.ensureSchema();
    const authCfg = getAuthConfig();
    return c.json({
      ok: true,
      runtime: typeof Bun !== 'undefined' ? `bun/${Bun.version}` : 'web-standard',
      engine: 'hono+libsql',
      appwriteConfigured: authCfg.configured,
    });
  });

  const handleAuthConfig = (c: { json: (data: unknown) => Response }) => {
    return c.json(getAuthConfig());
  };
  app.get('/v1/auth/config', handleAuthConfig);
  app.get('/api/auth/config', handleAuthConfig);

  const handleAuthSync = async (c: {
    req: { header: (name: string) => string | undefined; path: string };
    json: (data: unknown) => Response;
  }) => {
    const authResult = await requireVerifiedAuth(c);
    if (authResult.error || !authResult.user) {
      return authResult.error!;
    }

    const verified = authResult.user;
    await repo.ensureSchema();
    const balance = await upsertAppwriteUser(repo.getClient(), {
      userId: verified.userId,
      email: verified.email,
      name: verified.name,
    });

    const latestSessionRes = await repo.getClient().execute({
      sql: `SELECT session_id FROM ascent_sessions WHERE pilgrim_id = ? ORDER BY updated_at DESC LIMIT 1`,
      args: [verified.userId],
    });

    let sessionDto: ApiSessionResponse | null = null;
    const existingSessionId = latestSessionRes.rows[0]?.['session_id'];
    if (typeof existingSessionId === 'string' && existingSessionId.length > 0) {
      const envelope = await repo.loadSessionEnvelope(existingSessionId);
      if (envelope) {
        const bridge = new AscentAgentBridge(repo, () => crypto.randomUUID());
        bridge.hydrateFrames(envelope.frames);
        sessionDto = formatSessionResponse({
          session: envelope.session,
          bridge,
          outbox: envelope.outbox,
          lastPushIdempotencyKey: envelope.lastPushIdempotencyKey,
        });
      }
    }

    if (!sessionDto) {
      const initKey = crypto.randomUUID();
      const newSessionId = crypto.randomUUID();
      const initialMicro = Math.max(0, Math.round(balance.credits * 1_000_000));
      const newSession = BoulderAscentSession.initialize(
        () => crypto.randomUUID(),
        newSessionId,
        verified.userId,
        BigInt(initialMicro)
      );
      await repo.save(newSession);
      const bridge = new AscentAgentBridge(repo, () => crypto.randomUUID());
      const genesis = bridge.recordSessionInitialization(newSession, initKey);
      const outbox = await repo.getOutboxMessages(newSessionId, 20);
      sessionDto = formatSessionResponse({
        session: newSession,
        bridge,
        outbox,
        lastPushIdempotencyKey: null,
      });
      await repo.commitFrameAndIdempotency({
        sessionId: newSessionId,
        frame: genesis,
        idempotencyKey: initKey,
        operation: 'initializeSession',
        statusCode: 201,
        responseJson: JSON.stringify(sessionDto),
        lastPushIdempotencyKey: null,
      });
    }

    const history = await getRecentPushHistory(repo.getClient(), verified.userId, 25);

    return c.json({
      user: verified,
      balance,
      history,
      session: sessionDto,
    });
  };

  app.post('/v1/auth/sync', handleAuthSync);
  app.get('/v1/auth/me', handleAuthSync);

  app.post('/push', async (c) => {
    let body: {
      userId?: unknown;
      tribute?: unknown;
      tributeAmount?: unknown;
      stance?: unknown;
    };
    try {
      body = (await c.req.json()) as {
        userId?: unknown;
        tribute?: unknown;
        tributeAmount?: unknown;
        stance?: unknown;
      };
    } catch {
      return problemResponse(
        400,
        'malformed-json',
        'Malformed Request Body',
        'Request payload must be valid JSON.',
        c.req.path
      );
    }

    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    if (!USER_ID_REGEX.test(userId)) {
      return problemResponse(
        400,
        'invalid-user-id',
        'Invalid User Identifier',
        'userId must be 1-128 alphanumeric, dot, underscore, colon, or hyphen characters.',
        c.req.path
      );
    }

    const stance = parseStance(body.stance);
    if (!stance) {
      return problemResponse(
        400,
        'invalid-stance',
        'Invalid Risk Stance',
        'stance must be steady, bold, or hubris.',
        c.req.path
      );
    }

    const rawTribute = body.tribute ?? body.tributeAmount;
    const tribute = typeof rawTribute === 'number' ? rawTribute : Number(rawTribute);
    if (!Number.isFinite(tribute) || tribute <= 0 || tribute > 1_000_000) {
      return problemResponse(
        400,
        'invalid-tribute',
        'Invalid Tribute Amount',
        'tribute must be a positive finite number in Ξ.',
        c.req.path
      );
    }

    const authCheck = await authorizeActor(c, userId);
    if (authCheck.error) return authCheck.error;

    try {
      const result = await updateUserCreditsAndLogPush(repo.getClient(), {
        userId,
        tributeAmount: tribute,
        stance,
      });
      return c.json({
        userId: result.userId,
        outcome: result.outcome,
        stance: result.stance,
        multiplier: result.multiplier,
        reels: result.reels,
        reelOutcomeLabel: result.reelOutcomeLabel,
        tribute: result.tribute,
        creditDelta: result.creditDelta,
        newBalance: result.newBalance,
        credits: result.newBalance,
        reprieveProbability: result.reprieveProbability,
        slipProbability: result.slipProbability,
        altitudeBeforeMm: result.altitudeBeforeMm,
        altitudeMm: result.altitudeMm,
        altitudeDeltaMm: result.altitudeDeltaMm,
        progressRatio: result.progressRatio,
        phase: result.phase,
        streakCount: result.streakCount,
        reflection: result.reflection,
        createdAt: result.createdAt,
      });
    } catch (err) {
      if (err instanceof InsufficientCreditsError) {
        return problemResponse(
          409,
          'insufficient-credits',
          'Insufficient Credits',
          err.message,
          c.req.path
        );
      }
      return problemResponse(
        400,
        'push-rejected',
        'Push Rejected',
        err instanceof Error ? err.message : 'Unable to execute boulder push.',
        c.req.path
      );
    }
  });

  app.post('/gamble', async (c) => {
    let body: { userId?: unknown; wager?: unknown; wagerAmount?: unknown; mode?: unknown };
    try {
      body = (await c.req.json()) as {
        userId?: unknown;
        wager?: unknown;
        wagerAmount?: unknown;
        mode?: unknown;
      };
    } catch {
      return problemResponse(
        400,
        'malformed-json',
        'Malformed Request Body',
        'Request payload must be valid JSON.',
        c.req.path
      );
    }

    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    if (!USER_ID_REGEX.test(userId)) {
      return problemResponse(
        400,
        'invalid-user-id',
        'Invalid User Identifier',
        'userId must be 1-128 alphanumeric, dot, underscore, colon, or hyphen characters.',
        c.req.path
      );
    }

    const mode = parseGambleMode(body.mode ?? 'double_or_nothing');
    if (!mode) {
      return problemResponse(
        400,
        'invalid-gamble-mode',
        'Invalid Gamble Mode',
        'mode must be double_or_nothing or fate_dice.',
        c.req.path
      );
    }

    const rawWager = body.wager ?? body.wagerAmount;
    const wager = typeof rawWager === 'number' ? rawWager : Number(rawWager);
    if (!Number.isFinite(wager) || wager <= 0 || wager > 1_000_000) {
      return problemResponse(
        400,
        'invalid-wager',
        'Invalid Wager Amount',
        'wager must be a positive finite number in Ξ.',
        c.req.path
      );
    }

    const authCheck = await authorizeActor(c, userId);
    if (authCheck.error) return authCheck.error;

    try {
      const result = await updateUserCreditsAndLogGamble(repo.getClient(), {
        userId,
        wagerAmount: wager,
        mode,
      });
      return c.json({
        userId: result.userId,
        mode: result.mode,
        won: result.won,
        multiplier: result.multiplier,
        wager: result.wager,
        creditDelta: result.creditDelta,
        newBalance: result.newBalance,
        credits: result.newBalance,
        winProbability: result.winProbability,
        reflection: result.reflection,
        createdAt: result.createdAt,
      });
    } catch (err) {
      if (err instanceof InsufficientCreditsError) {
        return problemResponse(
          409,
          'insufficient-credits',
          'Insufficient Credits',
          err.message,
          c.req.path
        );
      }
      return problemResponse(
        400,
        'wager-rejected',
        'Wager Rejected',
        err instanceof Error ? err.message : 'Unable to settle side-wager.',
        c.req.path
      );
    }
  });

  app.get('/balance/:userId', async (c) => {
    const userId = c.req.param('userId').trim();
    if (!USER_ID_REGEX.test(userId)) {
      return problemResponse(
        400,
        'invalid-user-id',
        'Invalid User Identifier',
        'userId must be 1-128 alphanumeric, dot, underscore, colon, or hyphen characters.',
        c.req.path
      );
    }

    const authCheck = await authorizeActor(c, userId);
    if (authCheck.error) return authCheck.error;

    const balance = await getUserBalance(repo.getClient(), userId);
    return c.json(balance);
  });

  app.get('/history/:userId', async (c) => {
    const userId = c.req.param('userId').trim();
    if (!USER_ID_REGEX.test(userId)) {
      return problemResponse(
        400,
        'invalid-user-id',
        'Invalid User Identifier',
        'userId must be 1-128 alphanumeric, dot, underscore, colon, or hyphen characters.',
        c.req.path
      );
    }

    const authCheck = await authorizeActor(c, userId);
    if (authCheck.error) return authCheck.error;

    const limitParam = Number(c.req.query('limit') ?? '25');
    const limit = Number.isFinite(limitParam) ? limitParam : 25;
    const history = await getRecentPushHistory(repo.getClient(), userId, limit);
    return c.json({ userId, history });
  });

  const handleLeaderboard = async (c: {
    req: { query: (key: string) => string | undefined };
    json: (data: unknown) => Response;
  }) => {
    const limitParam = Number(c.req.query('limit') ?? '10');
    const limit = Number.isFinite(limitParam) ? Math.min(10, Math.max(1, limitParam)) : 10;
    const leaderboard = await getTopLeaderboard(repo.getClient(), limit);
    return c.json({ leaderboard });
  };

  app.get('/leaderboard', handleLeaderboard);
  app.get('/v1/ascent/leaderboard', handleLeaderboard);

  app.get('/v1/ascent/active', async (c) => {
    const authHeader = c.req.header('Authorization');
    let latestId: string | null = null;
    if (authHeader !== undefined) {
      const authCheck = await authorizeActor(c);
      if (authCheck.error) return authCheck.error;
      if (authCheck.user) {
        await repo.ensureSchema();
        const res = await repo.getClient().execute({
          sql: `SELECT session_id FROM ascent_sessions WHERE pilgrim_id = ? ORDER BY updated_at DESC LIMIT 1`,
          args: [authCheck.user.userId],
        });
        latestId = typeof res.rows[0]?.['session_id'] === 'string' ? String(res.rows[0]['session_id']) : null;
      }
    } else {
      await repo.ensureSchema();
      const res = await repo.getClient().execute(
        `SELECT s.session_id
         FROM ascent_sessions s
         LEFT JOIN users u ON u.userId = s.pilgrim_id
         WHERE COALESCE(u.authProvider, 'guest') != 'appwrite'
         ORDER BY s.updated_at DESC
         LIMIT 1`
      );
      latestId = typeof res.rows[0]?.['session_id'] === 'string' ? String(res.rows[0]['session_id']) : null;
    }

    if (!latestId) {
      return c.json({ active: false, session: null });
    }
    const envelope = await repo.loadSessionEnvelope(latestId);
    if (!envelope) {
      return c.json({ active: false, session: null });
    }
    const bridge = new AscentAgentBridge(repo, () => crypto.randomUUID());
    bridge.hydrateFrames(envelope.frames);

    return c.json({
      active: true,
      session: formatSessionResponse({
        session: envelope.session,
        bridge,
        outbox: envelope.outbox,
        lastPushIdempotencyKey: envelope.lastPushIdempotencyKey,
      }),
    });
  });

  app.post('/v1/ascent/session', async (c) => {
    const idempotencyKey = c.req.header('Idempotency-Key') ?? '';
    if (!UUID_REGEX.test(idempotencyKey)) {
      return problemResponse(
        400,
        'invalid-idempotency-key',
        'Invalid Idempotency-Key',
        'Header Idempotency-Key must be a valid UUIDv4.',
        c.req.path
      );
    }

    const cached = await repo.getIdempotencyRecord(idempotencyKey);
    if (cached) {
      return new Response(cached.responseJson, {
        status: cached.statusCode,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }

    let body: { pilgrim_id?: unknown; initial_tribute_balance_micro_xi?: unknown };
    try {
      body = (await c.req.json()) as {
        pilgrim_id?: unknown;
        initial_tribute_balance_micro_xi?: unknown;
      };
    } catch {
      return problemResponse(
        400,
        'malformed-json',
        'Malformed Request Body',
        'Request payload must be valid JSON.',
        c.req.path
      );
    }

    const requestedPilgrimId =
      typeof body.pilgrim_id === 'string' && body.pilgrim_id.length > 0
        ? body.pilgrim_id
        : undefined;
    const authCheck = await authorizeActor(c, requestedPilgrimId);
    if (authCheck.error) return authCheck.error;

    const pilgrimId = authCheck.user?.userId ?? requestedPilgrimId ?? crypto.randomUUID();
    const initialMicro = Number(body.initial_tribute_balance_micro_xi ?? 25_000_000);
    if (!Number.isInteger(initialMicro) || initialMicro < 0) {
      return problemResponse(
        400,
        'invalid-initial-balance',
        'Invalid Initial Tribute Balance',
        'initial_tribute_balance_micro_xi must be a non-negative integer.',
        c.req.path
      );
    }

    const sessionId = crypto.randomUUID();
    const session = BoulderAscentSession.initialize(
      () => crypto.randomUUID(),
      sessionId,
      pilgrimId,
      BigInt(initialMicro)
    );
    await repo.save(session);

    const bridge = new AscentAgentBridge(repo, () => crypto.randomUUID());
    const genesisFrame = bridge.recordSessionInitialization(session, idempotencyKey);
    const outbox = await repo.getOutboxMessages(sessionId, 20);

    const responseObj = formatSessionResponse({
      session,
      bridge,
      outbox,
      lastPushIdempotencyKey: null,
    });
    const responseJson = JSON.stringify(responseObj);

    await repo.commitFrameAndIdempotency({
      sessionId,
      frame: genesisFrame,
      idempotencyKey,
      operation: 'initializeSession',
      statusCode: 201,
      responseJson,
      lastPushIdempotencyKey: null,
    });

    return new Response(responseJson, {
      status: 201,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  });

  app.get('/v1/ascent/session/:id', async (c) => {
    const sessionId = c.req.param('id');
    if (!UUID_REGEX.test(sessionId)) {
      return problemResponse(
        400,
        'invalid-session-id',
        'Invalid Session Identifier',
        'session_id must be a valid UUIDv4.',
        c.req.path
      );
    }

    const envelope = await repo.loadSessionEnvelope(sessionId);
    if (!envelope) {
      return problemResponse(
        404,
        'session-not-found',
        'Ascent Session Not Found',
        `No pilgrimage session exists for id ${sessionId}.`,
        c.req.path
      );
    }

    const authCheck = await authorizeActor(c, envelope.session.pilgrimId);
    if (authCheck.error) return authCheck.error;

    const bridge = new AscentAgentBridge(repo, () => crypto.randomUUID());
    bridge.hydrateFrames(envelope.frames);

    return c.json(
      formatSessionResponse({
        session: envelope.session,
        bridge,
        outbox: envelope.outbox,
        lastPushIdempotencyKey: envelope.lastPushIdempotencyKey,
      })
    );
  });

  app.post('/v1/ascent/push', async (c) => {
    const idempotencyKey = c.req.header('Idempotency-Key') ?? '';
    if (!UUID_REGEX.test(idempotencyKey)) {
      return problemResponse(
        400,
        'invalid-idempotency-key',
        'Invalid Idempotency-Key',
        'Header Idempotency-Key must be a valid UUIDv4.',
        c.req.path
      );
    }

    const cached = await repo.getIdempotencyRecord(idempotencyKey);
    if (cached) {
      return new Response(cached.responseJson, {
        status: cached.statusCode,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }

    let body: {
      session_id?: unknown;
      tribute_micro_xi?: unknown;
      klepsydra_entropy?: unknown;
      stance?: unknown;
    };
    try {
      body = (await c.req.json()) as {
        session_id?: unknown;
        tribute_micro_xi?: unknown;
        klepsydra_entropy?: unknown;
        stance?: unknown;
      };
    } catch {
      return problemResponse(
        400,
        'malformed-json',
        'Malformed Request Body',
        'Request payload must be valid JSON.',
        c.req.path
      );
    }

    const sessionId = typeof body.session_id === 'string' ? body.session_id : '';
    const tributeMicroXi = Number(body.tribute_micro_xi);
    const entropyHex =
      typeof body.klepsydra_entropy === 'string' ? body.klepsydra_entropy : '';
    const stance = parseStance(body.stance);

    if (!UUID_REGEX.test(sessionId)) {
      return problemResponse(
        400,
        'invalid-session-id',
        'Invalid Session Identifier',
        'session_id must be a valid UUIDv4.',
        c.req.path
      );
    }
    if (!Number.isInteger(tributeMicroXi) || tributeMicroXi < 1) {
      return problemResponse(
        400,
        'invalid-tribute',
        'Invalid Tribute Amount',
        'tribute_micro_xi must be an integer >= 1.',
        c.req.path
      );
    }
    if (!HEX_64_REGEX.test(entropyHex)) {
      return problemResponse(
        400,
        'invalid-entropy',
        'Invalid Klepsydra Entropy',
        'klepsydra_entropy must be a 64-character hexadecimal SHA-256 string.',
        c.req.path
      );
    }
    if (!stance) {
      return problemResponse(
        400,
        'invalid-stance',
        'Invalid Risk Stance',
        'stance must be steady, bold, or hubris.',
        c.req.path
      );
    }

    const envelope = await repo.loadSessionEnvelope(sessionId);
    if (!envelope) {
      return problemResponse(
        404,
        'session-not-found',
        'Ascent Session Not Found',
        `No pilgrimage session exists for id ${sessionId}.`,
        c.req.path
      );
    }

    const authCheck = await authorizeActor(c, envelope.session.pilgrimId);
    if (authCheck.error) return authCheck.error;

    const prevAltMm = Number(envelope.session.altitude.millimeters);
    const bridge = new AscentAgentBridge(repo, () => crypto.randomUUID());
    bridge.hydrateFrames(envelope.frames);

    try {
      const tributeXiFloat = tributeMicroXi / 1_000_000;
      const result = await bridge.executePushCommand(
        sessionId,
        tributeXiFloat,
        entropyHex,
        idempotencyKey,
        stance
      );
      const updatedSession = await repo.load(sessionId);
      if (!updatedSession) {
        return problemResponse(
          500,
          'persistence-error',
          'State Reload Failed',
          'Session failed to reload after push commit.',
          c.req.path
        );
      }

      const outbox = await repo.getOutboxMessages(sessionId, 30);
      const responseObj = formatSessionResponse({
        session: updatedSession,
        bridge,
        outbox,
        lastPushIdempotencyKey: idempotencyKey,
        resolution: result.resolution,
      });
      const responseJson = JSON.stringify(responseObj);

      await repo.commitFrameAndIdempotency({
        sessionId,
        frame: result.frame,
        idempotencyKey,
        operation: 'pushBoulder',
        statusCode: 200,
        responseJson,
        lastPushIdempotencyKey: idempotencyKey,
      });

      if (result.resolution) {
        const snap = updatedSession.getSnapshot();
        await syncAscentPushToHistory(repo.getClient(), {
          userId: snap.pilgrimId,
          tributeAmount: tributeXiFloat,
          outcome: result.resolution.isReprieve ? 'reprieve' : 'slip',
          creditDelta: Number(result.resolution.netBalanceDeltaMicroXi) / 1_000_000,
          balanceAfter: Number(snap.balanceMicroXi) / 1_000_000,
          reprieveProbability: (10_000 - result.resolution.thresholdBasisPoints) / 10_000,
          stance,
          altitudeBeforeMm: prevAltMm,
          altitudeAfterMm: Number(snap.altitudeMm),
          phaseAfter: snap.phase,
          reflection: result.resolution.reelOutcomeLabel,
        });
      }

      return new Response(responseJson, {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Domain invariant violation.';
      const status = detail.includes('Insufficient') ? 409 : 400;
      return problemResponse(
        status,
        'domain-invariant-violation',
        'Domain Invariant Violation',
        detail,
        c.req.path
      );
    }
  });

  app.post('/v1/ascent/gamble', async (c) => {
    const idempotencyKey = c.req.header('Idempotency-Key') ?? '';
    if (!UUID_REGEX.test(idempotencyKey)) {
      return problemResponse(
        400,
        'invalid-idempotency-key',
        'Invalid Idempotency-Key',
        'Header Idempotency-Key must be a valid UUIDv4.',
        c.req.path
      );
    }

    const cached = await repo.getIdempotencyRecord(idempotencyKey);
    if (cached) {
      return new Response(cached.responseJson, {
        status: cached.statusCode,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }

    let body: {
      session_id?: unknown;
      wager_micro_xi?: unknown;
      mode?: unknown;
      klepsydra_entropy?: unknown;
    };
    try {
      body = (await c.req.json()) as {
        session_id?: unknown;
        wager_micro_xi?: unknown;
        mode?: unknown;
        klepsydra_entropy?: unknown;
      };
    } catch {
      return problemResponse(
        400,
        'malformed-json',
        'Malformed Request Body',
        'Request payload must be valid JSON.',
        c.req.path
      );
    }

    const sessionId = typeof body.session_id === 'string' ? body.session_id : '';
    const wagerMicroXi = Number(body.wager_micro_xi);
    const mode = parseGambleMode(body.mode);
    const entropyHex =
      typeof body.klepsydra_entropy === 'string' ? body.klepsydra_entropy : '';

    if (!UUID_REGEX.test(sessionId)) {
      return problemResponse(
        400,
        'invalid-session-id',
        'Invalid Session Identifier',
        'session_id must be a valid UUIDv4.',
        c.req.path
      );
    }
    if (!Number.isInteger(wagerMicroXi) || wagerMicroXi < 1) {
      return problemResponse(
        400,
        'invalid-wager',
        'Invalid Wager Amount',
        'wager_micro_xi must be an integer >= 1.',
        c.req.path
      );
    }
    if (!mode) {
      return problemResponse(
        400,
        'invalid-gamble-mode',
        'Invalid Gamble Mode',
        'mode must be double_or_nothing or fate_dice.',
        c.req.path
      );
    }
    if (!HEX_64_REGEX.test(entropyHex)) {
      return problemResponse(
        400,
        'invalid-entropy',
        'Invalid Klepsydra Entropy',
        'klepsydra_entropy must be a 64-character hexadecimal SHA-256 string.',
        c.req.path
      );
    }

    const envelope = await repo.loadSessionEnvelope(sessionId);
    if (!envelope) {
      return problemResponse(
        404,
        'session-not-found',
        'Ascent Session Not Found',
        `No pilgrimage session exists for id ${sessionId}.`,
        c.req.path
      );
    }

    const authCheck = await authorizeActor(c, envelope.session.pilgrimId);
    if (authCheck.error) return authCheck.error;

    const bridge = new AscentAgentBridge(repo, () => crypto.randomUUID());
    bridge.hydrateFrames(envelope.frames);

    try {
      const wagerXiFloat = wagerMicroXi / 1_000_000;
      const result = await bridge.executeGambleCommand(
        sessionId,
        wagerXiFloat,
        entropyHex,
        mode,
        idempotencyKey
      );
      const updatedSession = await repo.load(sessionId);
      if (!updatedSession) {
        return problemResponse(
          500,
          'persistence-error',
          'State Reload Failed',
          'Session failed to reload after gamble commit.',
          c.req.path
        );
      }

      const outbox = await repo.getOutboxMessages(sessionId, 30);
      const responseObj = formatSessionResponse({
        session: updatedSession,
        bridge,
        outbox,
        lastPushIdempotencyKey: idempotencyKey,
        resolution: result.resolution,
      });
      const responseJson = JSON.stringify(responseObj);

      await repo.commitFrameAndIdempotency({
        sessionId,
        frame: result.frame,
        idempotencyKey,
        operation: 'wagerSideBet',
        statusCode: 200,
        responseJson,
        lastPushIdempotencyKey: idempotencyKey,
      });

      if (result.resolution) {
        const snap = updatedSession.getSnapshot();
        await syncAscentPushToHistory(repo.getClient(), {
          userId: snap.pilgrimId,
          tributeAmount: wagerXiFloat,
          outcome: result.resolution.isReprieve ? 'reprieve' : 'slip',
          creditDelta: Number(result.resolution.netBalanceDeltaMicroXi) / 1_000_000,
          balanceAfter: Number(snap.balanceMicroXi) / 1_000_000,
          reprieveProbability: (10_000 - result.resolution.thresholdBasisPoints) / 10_000,
        });
      }

      return new Response(responseJson, {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Side-wager rejected.';
      const status = detail.includes('Insufficient') ? 409 : 400;
      return problemResponse(
        status,
        'domain-invariant-violation',
        'Domain Invariant Violation',
        detail,
        c.req.path
      );
    }
  });

  app.post('/v1/ascent/compensate', async (c) => {
    const idempotencyKey = c.req.header('Idempotency-Key') ?? '';
    if (!UUID_REGEX.test(idempotencyKey)) {
      return problemResponse(
        400,
        'invalid-idempotency-key',
        'Invalid Idempotency-Key',
        'Header Idempotency-Key must be a valid UUIDv4.',
        c.req.path
      );
    }

    const cached = await repo.getIdempotencyRecord(idempotencyKey);
    if (cached) {
      return new Response(cached.responseJson, {
        status: cached.statusCode,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }

    let body: {
      session_id?: unknown;
      original_idempotency_key?: unknown;
      reason?: unknown;
    };
    try {
      body = (await c.req.json()) as {
        session_id?: unknown;
        original_idempotency_key?: unknown;
        reason?: unknown;
      };
    } catch {
      return problemResponse(
        400,
        'malformed-json',
        'Malformed Request Body',
        'Request payload must be valid JSON.',
        c.req.path
      );
    }

    const sessionId = typeof body.session_id === 'string' ? body.session_id : '';
    const originalKey =
      typeof body.original_idempotency_key === 'string'
        ? body.original_idempotency_key
        : '';
    const reason =
      typeof body.reason === 'string' && body.reason.trim().length > 0
        ? body.reason.trim()
        : 'Pilgrim invoked Saga compensation';

    if (!UUID_REGEX.test(sessionId) || !UUID_REGEX.test(originalKey)) {
      return problemResponse(
        400,
        'invalid-compensation-payload',
        'Invalid Compensation Payload',
        'session_id and original_idempotency_key must be valid UUIDv4 strings.',
        c.req.path
      );
    }

    const envelope = await repo.loadSessionEnvelope(sessionId);
    if (!envelope) {
      return problemResponse(
        404,
        'session-not-found',
        'Ascent Session Not Found',
        `No pilgrimage session exists for id ${sessionId}.`,
        c.req.path
      );
    }

    const authCheck = await authorizeActor(c, envelope.session.pilgrimId);
    if (authCheck.error) return authCheck.error;

    const bridge = new AscentAgentBridge(repo, () => crypto.randomUUID());
    bridge.hydrateFrames(envelope.frames);

    try {
      const result = await bridge.executeCompensateCommand(
        sessionId,
        originalKey,
        reason
      );
      const updatedSession = await repo.load(sessionId);
      if (!updatedSession) {
        return problemResponse(
          500,
          'persistence-error',
          'State Reload Failed',
          'Session failed to reload after compensation.',
          c.req.path
        );
      }

      const outbox = await repo.getOutboxMessages(sessionId, 30);
      const responseObj = formatSessionResponse({
        session: updatedSession,
        bridge,
        outbox,
        lastPushIdempotencyKey: null,
      });
      const responseJson = JSON.stringify(responseObj);

      await repo.commitFrameAndIdempotency({
        sessionId,
        frame: result.frame,
        idempotencyKey,
        operation: 'compensatePush',
        statusCode: 200,
        responseJson,
        lastPushIdempotencyKey: null,
      });

      await removeLastPushFromHistory(
        repo.getClient(),
        updatedSession.getSnapshot().pilgrimId
      );

      return new Response(responseJson, {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Compensation rejected.';
      return problemResponse(
        409,
        'compensation-rejected',
        'Saga Compensation Rejected',
        detail,
        c.req.path
      );
    }
  });

  app.post('/v1/ascent/beep', async (c) => {
    let body: { session_id?: unknown; prompt?: unknown };
    try {
      body = (await c.req.json()) as { session_id?: unknown; prompt?: unknown };
    } catch {
      return problemResponse(
        400,
        'malformed-json',
        'Malformed Request Body',
        'Request payload must be valid JSON.',
        c.req.path
      );
    }

    const prompt = typeof body.prompt === 'string' ? body.prompt : '';
    const sessionId =
      typeof body.session_id === 'string' && UUID_REGEX.test(body.session_id)
        ? body.session_id
        : null;

    const envelope = sessionId ? await repo.loadSessionEnvelope(sessionId) : null;
    const interpretation = interpretBeepPrompt(
      prompt,
      envelope ? envelope.session.getSnapshot() : null
    );

    if (interpretation.action === 'push' && envelope) {
      const tributeXi = interpretation.tributeXi ?? 1.5;
      const stance = interpretation.stance ?? 'steady';
      const tributeMicro = Math.max(1, Math.round(tributeXi * 1_000_000));
      const pushKey = crypto.randomUUID();
      const entropyHex = generateEntropyHex();

      const bridge = new AscentAgentBridge(repo, () => crypto.randomUUID());
      bridge.hydrateFrames(envelope.frames);

      try {
        const result = await bridge.executePushCommand(
          envelope.session.sessionId.value,
          tributeXi,
          entropyHex,
          pushKey,
          stance
        );
        const updated = await repo.load(envelope.session.sessionId.value);
        if (updated) {
          const outbox = await repo.getOutboxMessages(
            updated.sessionId.value,
            30
          );
          const sessionDto = formatSessionResponse({
            session: updated,
            bridge,
            outbox,
            lastPushIdempotencyKey: pushKey,
            resolution: result.resolution,
          });
          await repo.commitFrameAndIdempotency({
            sessionId: updated.sessionId.value,
            frame: result.frame,
            idempotencyKey: pushKey,
            operation: 'pushBoulder',
            statusCode: 200,
            responseJson: JSON.stringify(sessionDto),
            lastPushIdempotencyKey: pushKey,
          });

          if (result.resolution) {
            await syncAscentPushToHistory(repo.getClient(), {
              userId: sessionDto.pilgrim_id,
              tributeAmount: tributeMicro / 1_000_000,
              outcome: result.resolution.isReprieve ? 'reprieve' : 'slip',
              creditDelta: Number(result.resolution.netBalanceDeltaMicroXi) / 1_000_000,
              balanceAfter: sessionDto.tribute_balance_micro_xi / 1_000_000,
              reprieveProbability: (10_000 - result.resolution.thresholdBasisPoints) / 10_000,
            });
          }

          return c.json({
            action: 'push',
            reply: buildOutcomeCommentary(
              sessionDto.phase,
              sessionDto.altitude_mm,
              sessionDto.tribute_balance_micro_xi,
              tributeMicro / 1_000_000,
              stance,
              sessionDto.streak_count,
              result.resolution?.reelOutcomeLabel
            ),
            session: sessionDto,
            ui_hint: null,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Push failed.';
        return c.json({
          action: 'error',
          reply: `B.E.E.P. intercepted an invariant breach: ${msg}`,
          session: null,
          ui_hint: null,
        });
      }
    }

    if (interpretation.action === 'gamble' && envelope) {
      const wagerXi = interpretation.tributeXi ?? 2.0;
      const mode = interpretation.gambleMode ?? 'double_or_nothing';
      const wagerMicro = Math.max(1, Math.round(wagerXi * 1_000_000));
      const gambleKey = crypto.randomUUID();
      const entropyHex = generateEntropyHex();

      const bridge = new AscentAgentBridge(repo, () => crypto.randomUUID());
      bridge.hydrateFrames(envelope.frames);

      try {
        const result = await bridge.executeGambleCommand(
          envelope.session.sessionId.value,
          wagerXi,
          entropyHex,
          mode,
          gambleKey
        );
        const updated = await repo.load(envelope.session.sessionId.value);
        if (updated) {
          const outbox = await repo.getOutboxMessages(
            updated.sessionId.value,
            30
          );
          const sessionDto = formatSessionResponse({
            session: updated,
            bridge,
            outbox,
            lastPushIdempotencyKey: gambleKey,
            resolution: result.resolution,
          });
          await repo.commitFrameAndIdempotency({
            sessionId: updated.sessionId.value,
            frame: result.frame,
            idempotencyKey: gambleKey,
            operation: 'wagerSideBet',
            statusCode: 200,
            responseJson: JSON.stringify(sessionDto),
            lastPushIdempotencyKey: gambleKey,
          });

          if (result.resolution) {
            await syncAscentPushToHistory(repo.getClient(), {
              userId: sessionDto.pilgrim_id,
              tributeAmount: wagerMicro / 1_000_000,
              outcome: result.resolution.isReprieve ? 'reprieve' : 'slip',
              creditDelta: Number(result.resolution.netBalanceDeltaMicroXi) / 1_000_000,
              balanceAfter: sessionDto.tribute_balance_micro_xi / 1_000_000,
              reprieveProbability: (10_000 - result.resolution.thresholdBasisPoints) / 10_000,
            });
          }

          const won = result.resolution?.isReprieve ?? false;
          const mult = ((result.resolution?.multiplierHundredths ?? 200) / 100).toFixed(1);
          const balXi = (sessionDto.tribute_balance_micro_xi / 1_000_000).toFixed(2);
          const gameName = mode === 'fate_dice' ? 'Fate Dice (5×)' : 'Double or Nothing';
          const reply = won
            ? `${gameName} struck true on ${wagerXi.toFixed(2)} Ξ (${mult}×)! Treasury swells to ${balXi} Ξ.`
            : `${gameName} claimed ${wagerXi.toFixed(2)} Ξ. Treasury stands at ${balXi} Ξ — or hit Undo for Saga mercy.`;

          return c.json({
            action: 'gamble',
            reply,
            session: sessionDto,
            ui_hint: null,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Side-wager failed.';
        return c.json({
          action: 'error',
          reply: `B.E.E.P. intercepted a wager breach: ${msg}`,
          session: null,
          ui_hint: null,
        });
      }
    }

    if (interpretation.action === 'compensate' && envelope) {
      if (!envelope.lastPushIdempotencyKey || !envelope.session.getPriorSnapshot()) {
        return c.json({
          action: 'status',
          reply:
            'Nothing to compensate right now. Make a push first before invoking Saga mercy.',
          session: null,
          ui_hint: null,
        });
      }

      const compKey = crypto.randomUUID();
      const bridge = new AscentAgentBridge(repo, () => crypto.randomUUID());
      bridge.hydrateFrames(envelope.frames);

      const result = await bridge.executeCompensateCommand(
        envelope.session.sessionId.value,
        envelope.lastPushIdempotencyKey,
        'Compensated via B.E.E.P. command'
      );
      const updated = await repo.load(envelope.session.sessionId.value);
      if (updated) {
        const outbox = await repo.getOutboxMessages(updated.sessionId.value, 30);
        const sessionDto = formatSessionResponse({
          session: updated,
          bridge,
          outbox,
          lastPushIdempotencyKey: null,
        });
        await repo.commitFrameAndIdempotency({
          sessionId: updated.sessionId.value,
          frame: result.frame,
          idempotencyKey: compKey,
          operation: 'compensatePush',
          statusCode: 200,
          responseJson: JSON.stringify(sessionDto),
          lastPushIdempotencyKey: null,
        });
        await removeLastPushFromHistory(repo.getClient(), sessionDto.pilgrim_id);
        return c.json({
          action: 'compensate',
          reply: interpretation.reply,
          session: sessionDto,
          ui_hint: null,
        });
      }
    }

    if (interpretation.action === 'new_session') {
      const initKey = crypto.randomUUID();
      const newSessionId = crypto.randomUUID();
      const pilgrimId = crypto.randomUUID();
      const session = BoulderAscentSession.initialize(
        () => crypto.randomUUID(),
        newSessionId,
        pilgrimId,
        25_000_000n
      );
      await repo.save(session);

      const bridge = new AscentAgentBridge(repo, () => crypto.randomUUID());
      const genesis = bridge.recordSessionInitialization(session, initKey);
      const outbox = await repo.getOutboxMessages(newSessionId, 20);
      const sessionDto = formatSessionResponse({
        session,
        bridge,
        outbox,
        lastPushIdempotencyKey: null,
      });

      await repo.commitFrameAndIdempotency({
        sessionId: newSessionId,
        frame: genesis,
        idempotencyKey: initKey,
        operation: 'initializeSession',
        statusCode: 201,
        responseJson: JSON.stringify(sessionDto),
        lastPushIdempotencyKey: null,
      });

      return c.json({
        action: 'new_session',
        reply: interpretation.reply,
        session: sessionDto,
        ui_hint: null,
      });
    }

    return c.json({
      action: interpretation.action,
      reply: interpretation.reply,
      session: null,
      ui_hint: {
        openAegis: interpretation.action === 'verify',
        cameraPreset: interpretation.cameraPreset ?? null,
        toggleDock: interpretation.action === 'toggle_dock',
      },
    });
  });

  app.post('/v1/ascent/tapper-outcome', async (c) => {
    let body: {
      userId?: unknown;
      outcome?: unknown;
      gritGained?: unknown;
      peakRatio?: unknown;
    };
    try {
      body = (await c.req.json()) as {
        userId?: unknown;
        outcome?: unknown;
        gritGained?: unknown;
        peakRatio?: unknown;
      };
    } catch {
      return problemResponse(
        400,
        'malformed-json',
        'Malformed Request Body',
        'Request payload must be valid JSON.',
        c.req.path
      );
    }

    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    if (!USER_ID_REGEX.test(userId)) {
      return problemResponse(
        400,
        'invalid-user-id',
        'Invalid User Identifier',
        'userId must be valid.',
        c.req.path
      );
    }

    const authCheck = await authorizeActor(c, userId);
    if (authCheck.error) return authCheck.error;

    const isJackpot = body.outcome === 'jackpot';
    const current = await getUserBalance(repo.getClient(), userId);
    const creditDelta = isJackpot ? 5.0 : 0.1;
    const newBalance = Math.round((current.credits + creditDelta) * 1_000_000) / 1_000_000;

    await syncAscentPushToHistory(repo.getClient(), {
      userId,
      tributeAmount: 0.25,
      outcome: isJackpot ? 'reprieve' : 'slip',
      creditDelta,
      balanceAfter: newBalance,
      reprieveProbability: isJackpot ? 0.002 : 0.65,
    });

    return c.json({
      ok: true,
      userId,
      outcome: isJackpot ? 'jackpot' : 'tumble',
      creditDelta,
      newBalance,
    });
  });

  app.post('/v1/ascent/launch', async (c) => {
    let body: {
      userId?: unknown;
      chargePower?: unknown;
      forcedMode?: unknown;
    };
    try {
      body = (await c.req.json()) as {
        userId?: unknown;
        chargePower?: unknown;
        forcedMode?: unknown;
      };
    } catch {
      return problemResponse(
        400,
        'malformed-json',
        'Malformed Request Body',
        'Request payload must be valid JSON.',
        c.req.path
      );
    }

    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    if (!USER_ID_REGEX.test(userId)) {
      return problemResponse(
        400,
        'invalid-user-id',
        'Invalid User Identifier',
        'userId must be 1-128 alphanumeric, dot, underscore, colon, or hyphen characters.',
        c.req.path
      );
    }

    const chargePower = Number(body.chargePower);
    if (!Number.isFinite(chargePower) || chargePower <= 0 || chargePower > 1) {
      return problemResponse(
        400,
        'invalid-charge-power',
        'Invalid Charge Power',
        'chargePower must be a finite number in (0, 1].',
        c.req.path
      );
    }

    const forcedMode =
      body.forcedMode === 'jackpot' || body.forcedMode === 'tease_99'
        ? body.forcedMode
        : undefined;

    const authCheck = await authorizeActor(c, userId);
    if (authCheck.error) return authCheck.error;

    try {
      const result = await executeChargedLaunch(repo.getClient(), {
        userId,
        chargePower,
        forcedMode,
      });
      return c.json({
        ok: true,
        userId: result.userId,
        settled: result.settled,
        newBalance: result.newBalance,
        netDelta: result.netDelta,
        outcome: result.outcome,
      });
    } catch (err) {
      if (err instanceof InsufficientCreditsError) {
        return problemResponse(
          409,
          'insufficient-credits',
          'Insufficient Credits',
          err.message,
          c.req.path
        );
      }
      return problemResponse(
        400,
        'launch-rejected',
        'Launch Rejected',
        err instanceof Error ? err.message : 'Unable to launch boulder.',
        c.req.path
      );
    }
  });

  app.post('/v1/ascent/cashout', async (c) => {
    let body: {
      userId?: unknown;
      peakRatio?: unknown;
      potentialJackpotXi?: unknown;
    };
    try {
      body = (await c.req.json()) as {
        userId?: unknown;
        peakRatio?: unknown;
        potentialJackpotXi?: unknown;
      };
    } catch {
      return problemResponse(
        400,
        'malformed-json',
        'Malformed Request Body',
        'Request payload must be valid JSON.',
        c.req.path
      );
    }

    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    if (!USER_ID_REGEX.test(userId)) {
      return problemResponse(
        400,
        'invalid-user-id',
        'Invalid User Identifier',
        'userId must be 1-128 alphanumeric, dot, underscore, colon, or hyphen characters.',
        c.req.path
      );
    }

    const peakRatio = body.peakRatio === undefined ? undefined : Number(body.peakRatio);
    const potentialJackpotXi =
      body.potentialJackpotXi === undefined ? undefined : Number(body.potentialJackpotXi);

    const authCheck = await authorizeActor(c, userId);
    if (authCheck.error) return authCheck.error;

    try {
      const result = await executeCashOutLaunch(repo.getClient(), {
        userId,
        peakRatio,
        potentialJackpotXi,
      });
      return c.json({
        ok: true,
        userId: result.userId,
        cashOutXi: result.cashOutXi,
        newBalance: result.newBalance,
        peakRatio: result.peakRatio,
      });
    } catch (err) {
      return problemResponse(
        400,
        'cashout-rejected',
        'Cash Out Rejected',
        err instanceof Error ? err.message : 'Cash Out requires elevation above 85%.',
        c.req.path
      );
    }
  });

  app.post('/v1/ascent/launch-settle', async (c) => {
    let body: { userId?: unknown };
    try {
      body = (await c.req.json()) as { userId?: unknown };
    } catch {
      return problemResponse(
        400,
        'malformed-json',
        'Malformed Request Body',
        'Request payload must be valid JSON.',
        c.req.path
      );
    }

    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    if (!USER_ID_REGEX.test(userId)) {
      return problemResponse(
        400,
        'invalid-user-id',
        'Invalid User Identifier',
        'userId must be 1-128 alphanumeric, dot, underscore, colon, or hyphen characters.',
        c.req.path
      );
    }

    const authCheck = await authorizeActor(c, userId);
    if (authCheck.error) return authCheck.error;

    const result = await settlePendingLaunch(repo.getClient(), userId);
    return c.json({
      ok: true,
      ...result,
    });
  });

  return app;
}
