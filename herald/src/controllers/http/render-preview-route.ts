/**
 * render_template_preview — the admin witness surface (S-ASSETS): the exact
 * render pipeline of a real send (template resolution + config-injected
 * variables + mjml composition) without dispatching anything. Read-level
 * permission: rendering a template is a read operation over it.
 */
import { z } from "zod";
import type { RpcRoute } from "@primebrick/sdk";
import { Permission } from "@primebrick/sdk";
import { EmailService } from "../../services/email-service.js";

const previewSchema = z.object({
  template_code: z.string().min(1).max(255),
  language_iso: z.string().min(2).max(35),
  variables: z.record(z.string(), z.unknown()).optional(),
});

// Construction is I/O-free by doctrine — the preview never touches the
// provider client (no dispatch), so the bare service is correct here.
const previewService = new EmailService();

export const renderPreviewRoutes: RpcRoute[] = [
  {
    method: "POST",
    path: "/api/v1/actions/render_template_preview",
    permissions: [Permission.HERALD_EMAIL_TEMPLATE_READ_SINGLE],
    openapi: {
      summary: "Render a template preview without sending",
      description:
        "Runs the exact render pipeline of a real dispatch — template resolution with language fallback, herald config-injected variables (support_email, assets_base_url with lazy auto-derivation), mjml composition — and returns subject/html/text. Never sends anything.",
      tags: ["herald-templates"],
    },
    body: (raw) => previewSchema.parse(raw),
    handler: async (ctx) => {
      const input = ctx.body as z.infer<typeof previewSchema>;
      return previewService.renderPreview(input);
    },
  },
];
