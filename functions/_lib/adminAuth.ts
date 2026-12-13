import type { BackendEnv, VerifiedFirebaseUser } from './types';

export const PRIMARY_ADMIN_EMAIL = 'danieldec996@gmail.com';

export function normalizeEmail(email: string | null | undefined): string {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export function isVerifiedPrimaryAdmin(user: VerifiedFirebaseUser | null): boolean {
  if (!user || !user.emailVerified) return false;
  return normalizeEmail(user.email) === PRIMARY_ADMIN_EMAIL;
}

export interface ServerAdminCheckDeps {
  isDbAdminEmail?: (email: string, env: BackendEnv) => Promise<boolean>;
}

export async function isServerVerifiedAdmin(
  user: VerifiedFirebaseUser | null,
  env: BackendEnv,
  deps?: ServerAdminCheckDeps
): Promise<boolean> {
  if (!user || !user.emailVerified || !user.email) {
    return false;
  }

  if (isVerifiedPrimaryAdmin(user)) {
    return true;
  }

  if (deps?.isDbAdminEmail) {
    try {
      return await deps.isDbAdminEmail(normalizeEmail(user.email), env);
    } catch {
      return false;
    }
  }

  return false;
}
