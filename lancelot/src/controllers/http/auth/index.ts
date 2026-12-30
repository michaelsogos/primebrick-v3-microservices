/**
 * Auth router — aggregator for all authentication & user-management endpoints.
 *
 * This file used to be a 1600-line monolith mixing Casdoor OAuth, JWT decode,
 * cookies, user CRUD, raw SQL, avatar generation, validation, and error
 * shaping. It is now a thin aggregator that mounts four specialized routers,
 * each backed by a request-context-free service:
 *
 *   - authSessionRouter  → login / refresh / me / me/meta        (AuthSessionService)
 *   - authCheckRouter    → check-email / check-username           (UserService)
 *   - usersRouter        → POST/PATCH/DELETE /auth/users          (UserService)
 *   - userProfilesRouter → user_profiles entity CRUD surface      (UserService)
 *
 * The public `authRouter()` contract is unchanged: `src/index.ts` still calls
 * `app.use(authRouter())`. All endpoint paths, methods, status codes, and JSON
 * shapes are preserved.
 */

import { Router } from "express";
import { authSessionRouter } from "./auth-session.router.js";
import { authCheckRouter } from "./auth-check.router.js";
import { usersRouter } from "./users.router.js";
import { userProfilesRouter } from "./user-profiles.router.js";
import { authWebauthnRouter } from "./auth-webauthn.router.js";
import { authMfaRouter } from "./auth-mfa.router.js";
import { authInvitationRouter } from "./auth-invitation.router.js";
import { roleMappingsRouter } from "./role-mappings.router.js";
import { configEntriesRouter } from "./config-entries.router.js";
import { teamsRouter } from "./teams.router.js";
import { shareGranteeRouter } from "./share-grantee.router.js";
import { teamMembersRouter } from "./team-members.router.js";
import { machineProfilesRouter } from "./machine-profiles.router.js";

export function authRouter() {
  const router = Router();

  // Auth session endpoints (login / refresh / me / me/meta).
  router.use(authSessionRouter());

  // WebAuthn / passkey endpoints (signin / signup / credential management).
  router.use(authWebauthnRouter());

  // MFA / 2FA endpoints (TOTP enrollment / list / delete).
  router.use(authMfaRouter());

  // Invitation / welcome flow (verify / send-otp / verify-otp / complete / revoke / resend / login-alert).
  router.use(authInvitationRouter());

  // User availability checks (check-email / check-username).
  router.use(authCheckRouter());

  // Admin user management (create / update / delete).
  const users = usersRouter();
  router.use(users);

  // user_profiles entity CRUD (meta / list / get / restore / audit / put).
  // `users` is passed so /meta derivation can include the user_profile ops
  // that live under /api/v1/auth/users (create / update / delete).
  router.use(userProfilesRouter(users));

  // Role mappings CRUD (Casdoor-synced, non-best-effort).
  router.use(roleMappingsRouter());

  // Team / team_member entity CRUD (pure-platform — no IdP sync).
  router.use(teamsRouter());
  router.use(teamMembersRouter());

  // Machine identity plane (R3) — registry entity surface + orchestrated
  // provisioning/mint actions.
  router.use(machineProfilesRouter());

  // Sharing dialog grantee resolution (drive S-SHARE — legacy carrier, see
  // the router header for the factory-chain auth impossibility evidence).
  router.use(shareGranteeRouter());

  // Config entries CRUD (config_entries — Config Table standard).
  router.use(configEntriesRouter());

  return router;
}
