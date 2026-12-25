import { Account, Client, Users } from 'node-appwrite';

export interface AppwritePublicConfig {
  configured: boolean;
  endpoint: string | null;
  projectId: string | null;
}

export interface VerifiedAppwriteUser {
  userId: string;
  email: string;
  name: string;
  emailVerification: boolean;
}

export class AppwriteAuthError extends Error {
  public readonly status: number;

  constructor(message: string, status = 401) {
    super(message);
    this.name = 'AppwriteAuthError';
    this.status = status;
  }
}

export type AppwriteJwtVerifier = (jwt: string) => Promise<VerifiedAppwriteUser>;

const PLACEHOLDER_VALUES = new Set([
  '',
  'MY_APPWRITE_ENDPOINT',
  'MY_APPWRITE_PROJECT_ID',
  'MY_APPWRITE_API_KEY',
]);

function normalizeEnvValue(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (PLACEHOLDER_VALUES.has(trimmed)) return null;
  return trimmed;
}

export function getAppwritePublicConfig(): AppwritePublicConfig {
  const endpoint = normalizeEnvValue(process.env['APPWRITE_ENDPOINT']);
  const projectId = normalizeEnvValue(process.env['APPWRITE_PROJECT_ID']);

  if (!endpoint || !projectId) {
    return {
      configured: false,
      endpoint: null,
      projectId: null,
    };
  }

  return {
    configured: true,
    endpoint,
    projectId,
  };
}

export function getAppwriteApiKey(): string | null {
  return normalizeEnvValue(process.env['APPWRITE_API_KEY']);
}

export async function verifyAppwriteJwt(jwt: string): Promise<VerifiedAppwriteUser> {
  const trimmedJwt = jwt.trim();
  if (!trimmedJwt) {
    throw new AppwriteAuthError('Missing Appwrite session token.', 401);
  }

  const config = getAppwritePublicConfig();
  if (!config.configured || !config.endpoint || !config.projectId) {
    throw new AppwriteAuthError(
      'Appwrite authentication is not configured on the server.',
      503
    );
  }

  try {
    const client = new Client()
      .setEndpoint(config.endpoint)
      .setProject(config.projectId)
      .setJWT(trimmedJwt);

    const account = new Account(client);
    const user = await account.get();
    if (!user || !user.$id) {
      throw new AppwriteAuthError('Invalid Appwrite session user.', 401);
    }

    return {
      userId: user.$id,
      email: user.email ?? '',
      name: user.name || user.email?.split('@')[0] || 'Pilgrim',
      emailVerification: Boolean(user.emailVerification),
    };
  } catch (err) {
    if (err instanceof AppwriteAuthError) {
      throw err;
    }
    throw new AppwriteAuthError('Invalid or expired Appwrite session token.', 401);
  }
}

export async function fetchAppwriteUserAdmin(
  userId: string
): Promise<VerifiedAppwriteUser | null> {
  const config = getAppwritePublicConfig();
  const apiKey = getAppwriteApiKey();
  if (!config.configured || !config.endpoint || !config.projectId || !apiKey) {
    return null;
  }

  const client = new Client()
    .setEndpoint(config.endpoint)
    .setProject(config.projectId)
    .setKey(apiKey);
  const users = new Users(client);
  const user = await users.get(userId);
  return {
    userId: user.$id,
    email: user.email ?? '',
    name: user.name || user.email?.split('@')[0] || 'Pilgrim',
    emailVerification: Boolean(user.emailVerification),
  };
}
