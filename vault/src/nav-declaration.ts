/**
 * The vault module's nav self-declaration — persisted verbatim into
 * service_registry.endpoints.nav at registration.
 *
 * `part_of === code` ⇒ the namespace collapses: access namespace
 * `access.vault`, primary prefix `/vault` — the vault is a USER product
 * surface for every person (personal secrets), never a system-admin page.
 * Every leaf access key derives from its route.
 *
 * Slice 1 carries ONE page — the vault itself. The explorer UX ratified
 * in the lane plan (U1-U7) lands with the surface slices; what mounts
 * here today is the crypto-spine scaffolding the spec drives.
 */
import type { ModuleNavDeclaration } from "@primebrick/sdk";

export const VAULT_NAV: ModuleNavDeclaration = {
  route_prefixes: ["/vault"],
  access: "access.vault",
  nav: [
    { id: "vault", label_key: "vault.nav", href: "/vault/personal", icon: "lock-keyhole", default: true },
  ],
  routes: [
    {
      route: "/vault/personal",
      kind: "page",
      description_key: "vault.page.description",
      component_url: "/svc/vault/api/v1/module-assets/vault-pages.js",
      component_format: "esm-mount",
    },
  ],
};
