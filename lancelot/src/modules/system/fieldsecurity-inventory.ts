/**
 * Fieldsecurity permission inventory — census-derived dynamic RBAC family.
 *
 * Mirrors the access-axis precedent: `fieldsecurity.{entity}.{column}.
 * {read|export}` leaves are not enum constants. Services publish their
 * secured-column census in `service_registry.endpoints.fieldsecurity`; the BE
 * derives the governed permission leaves from that live inventory.
 */

import {
  fieldsecurityPermissionsForDeclaration,
  validateFieldsecurityDeclaration,
  type FieldsecurityDeclaration,
} from "@primebrick/sdk";

import { ServiceRegistryService } from "./service-registry.service.js";

type RegistryInventoryRow = {
  code: string;
  is_enabled?: boolean;
  endpoints?: Record<string, unknown> | null;
};

/** Pure projection — enabled services + valid census only. Malformed legacy
 *  rows fail closed and contribute no permissions. */
export function fieldsecurityPermissionsFromRegistryRows(
  rows: readonly RegistryInventoryRow[],
): string[] {
  const leaves = new Set<string>();
  for (const row of rows) {
    if (row.is_enabled === false) continue;
    const decl = row.endpoints?.["fieldsecurity"];
    if (validateFieldsecurityDeclaration(row.code, decl) !== null) continue;
    if (!decl) continue;
    for (const permission of fieldsecurityPermissionsForDeclaration(decl as FieldsecurityDeclaration)) {
      leaves.add(permission);
    }
  }
  return Array.from(leaves);
}

/** Read the live registry and return the census-derived leaf set. */
export async function collectFieldsecurityPermissionLeafKeys(): Promise<Set<string>> {
  const rows = await new ServiceRegistryService().findEnabled();
  return new Set(fieldsecurityPermissionsFromRegistryRows(rows));
}
