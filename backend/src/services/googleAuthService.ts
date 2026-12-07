import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { getJwtSecret } from '../config/env';
import { HttpError } from '../lib/httpError';

export interface GoogleUserClaims {
  sub: string;
  email: string;
  name: string;
  picture?: string;
}

export type GoogleTokenVerifier = (idToken: string, clientId: string) => Promise<GoogleUserClaims>;

const ONBOARDING_PURPOSE = 'google_onboarding';
const ONBOARDING_EXPIRES_IN = '10m';

const oauthClient = new OAuth2Client();

const defaultVerifier: GoogleTokenVerifier = async (idToken: string, clientId: string): Promise<GoogleUserClaims> => {
  let payload;
  try {
    const ticket = await oauthClient.verifyIdToken({ idToken, audience: clientId });
    payload = ticket.getPayload();
  } catch {
    throw new HttpError(401, 'INVALID_GOOGLE_TOKEN', 'Google sign-in token could not be verified');
  }

  if (!payload || !payload.sub || !payload.email) {
    throw new HttpError(401, 'INVALID_GOOGLE_TOKEN', 'Google sign-in token is missing required identity claims');
  }
  if (!payload.email_verified) {
    throw new HttpError(401, 'GOOGLE_EMAIL_NOT_VERIFIED', 'Google account email address must be verified');
  }

  const normalizedEmail = payload.email.trim().toLowerCase();
  const displayName = (payload.name || normalizedEmail.split('@')[0] || 'KisanConnect User').trim();

  return {
    sub: payload.sub,
    email: normalizedEmail,
    name: displayName,
    ...(payload.picture ? { picture: payload.picture } : {}),
  };
};

let activeVerifier: GoogleTokenVerifier = defaultVerifier;

/** Verifies a Google Identity Services ID token against Google JWKS and the configured Client ID. */
export async function verifyGoogleIdToken(idToken: string, clientId: string): Promise<GoogleUserClaims> {
  return activeVerifier(idToken, clientId);
}

/** Test helper to override Google ID-token verification deterministically without network access. */
export function setGoogleTokenVerifier(verifier: GoogleTokenVerifier): void {
  activeVerifier = verifier;
}

/** Restores the default Google ID-token verifier. */
export function resetGoogleTokenVerifier(): void {
  activeVerifier = defaultVerifier;
}

interface OnboardingJwtPayload {
  purpose: string;
  sub: string;
  email: string;
  name: string;
}

/** Signs a short-lived token bridging Google identity verification to role/location completion. */
export function signGoogleOnboardingToken(claims: Pick<GoogleUserClaims, 'sub' | 'email' | 'name'>): string {
  const payload: OnboardingJwtPayload = {
    purpose: ONBOARDING_PURPOSE,
    sub: claims.sub,
    email: claims.email,
    name: claims.name,
  };
  return jwt.sign(payload, getJwtSecret(), { expiresIn: ONBOARDING_EXPIRES_IN });
}

/** Validates a short-lived Google onboarding token before creating the user account. */
export function verifyGoogleOnboardingToken(token: string): Pick<GoogleUserClaims, 'sub' | 'email' | 'name'> {
  let decoded: unknown;
  try {
    decoded = jwt.verify(token, getJwtSecret());
  } catch {
    throw new HttpError(401, 'INVALID_ONBOARDING_TOKEN', 'Google onboarding session expired. Please sign in with Google again.');
  }

  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    (decoded as OnboardingJwtPayload).purpose !== ONBOARDING_PURPOSE ||
    typeof (decoded as OnboardingJwtPayload).sub !== 'string' ||
    typeof (decoded as OnboardingJwtPayload).email !== 'string' ||
    typeof (decoded as OnboardingJwtPayload).name !== 'string'
  ) {
    throw new HttpError(401, 'INVALID_ONBOARDING_TOKEN', 'Invalid Google onboarding token');
  }

  const p = decoded as OnboardingJwtPayload;
  return { sub: p.sub, email: p.email, name: p.name };
}
