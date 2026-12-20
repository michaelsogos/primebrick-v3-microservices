/**
 * share-grantee.router — the sharing dialog's resolution surface
 * (feature-drive-file-explorer S-SHARE). Legacy-carrier express route through
 * the governed `registerRoutes` path — the factory chain's auth:"user" is
 * GATEWAY-RESOLVED by SDK design and cannot authenticate a cookie session at
 * the edge (empirically proven 2026-12-20: even the collaboration presence
 * routes 401 the same way — pre-existing fabric gap, not this lane's).
 *
 *   POST /api/v1/actions/share_grantee_resolve
 */
import { z } from "zod";
import { Permission } from "@primebrick/sdk";
import { makeProtectedRouter } from "../../../http/protected-router.js";
import { registerRoutes } from "../../../http/define-route.js";
import { asyncHandler } from "../../../http/async-handler.js";
import { validateBody } from "../../../http/validation.js";
import { rbacHandler } from "../../../modules/auth/rbac.middleware.js";
import { ShareGranteeResolutionService } from "../../../modules/auth/services/share-grantee-resolution.service.js";

const ResolveBodySchema = z.object({
  grantee_type: z.enum(["user", "org", "team"]),
  query: z.string().min(1).max(255),
});

export function shareGranteeRouter() {
  const router = makeProtectedRouter();
  const svc = new ShareGranteeResolutionService();

  registerRoutes(router, [
    {
      method: "post",
      path: "/api/v1/actions/share_grantee_resolve",
      permission: rbacHandler([Permission.AUTHENTICATED_USER]),
      middlewares: [validateBody(ResolveBodySchema)],
      handler: asyncHandler(async (req, res) => {
        const input = req.body as z.infer<typeof ResolveBodySchema>;
        const idpOrg = req.user?.idp_org ?? undefined;
        const resolved =
          input.grantee_type === "user"
            ? await svc.resolveUser(input.query, idpOrg)
            : input.grantee_type === "team"
              ? await svc.resolveTeam(input.query, idpOrg)
              : await svc.resolveOwnOrg(idpOrg);
        res.json({ resolved: resolved ?? null });
      }),
    },
  ]);

  return router;
}
