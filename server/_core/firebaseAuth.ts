import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

export type VerifiedFirebaseUser = {
  uid: string;
  email?: string;
  name?: string;
};

type TokenVerifier = (idToken: string) => Promise<VerifiedFirebaseUser>;
let testVerifier: TokenVerifier | null = null;

export function setFirebaseTokenVerifierForTests(verifier: TokenVerifier | null) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Test token verifier cannot be used in production.");
  }
  testVerifier = verifier;
}

export function isFirebaseAdminConfigured() {
  return Boolean(
    process.env.FIREBASE_PROJECT_ID &&
      process.env.FIREBASE_CLIENT_EMAIL &&
      process.env.FIREBASE_PRIVATE_KEY
  );
}

/** True when a token can actually be verified (real Admin SDK config, or a test verifier outside production). */
export function isFirebaseAuthAvailable() {
  return isFirebaseAdminConfigured() || testVerifier !== null;
}

/** Sign-in is mandatory in production, or whenever REQUIRE_FIREBASE_AUTH=true. */
export function isFirebaseAuthRequired() {
  return process.env.NODE_ENV === "production" || process.env.REQUIRE_FIREBASE_AUTH === "true";
}

function ensureFirebaseAdmin() {
  if (getApps().length > 0) return getApps()[0];
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error("Firebase Admin SDK is not configured.");
  }
  return initializeApp({
    credential: cert({ projectId, clientEmail, privateKey }),
  });
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  if (!idToken || typeof idToken !== "string") {
    throw new Error("Missing Firebase ID token.");
  }
  if (testVerifier) {
    return testVerifier(idToken);
  }
  const app = ensureFirebaseAdmin();
  const decoded = await getAuth(app).verifyIdToken(idToken, true);
  return {
    uid: decoded.uid,
    email: decoded.email,
    name: typeof decoded.name === "string" ? decoded.name : undefined,
  };
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}
