/**
 * avalon-file-client — the brick's governed bytepath to its own avalon drive.
 *
 * Every call rides `internalFetch` (SDK): the HMAC proof-of-possession is
 * automatic because `createMicroservice` configured the message-key provider
 * at boot — there is NO unsigned machine traffic in the fabric. The target
 * drive is never chosen here: avalon derives `protected-blaise` from the
 * verified signer (T2 enforcement — the caller cannot even name another
 * brick's drive).
 *
 * The base URL is config (`avalon_base_url` — peer-endpoint pattern ratified
 * 2026-12-19, host.docker.internal-shaped in the dev fabric), never env,
 * never hardcoded.
 */
import { internalFetch, logger, extJsonParse, extJsonStringify } from "@primebrick/sdk";

export class AvalonFileClient {
  constructor(private readonly baseUrl: string) {}

  /** Upload bytes at key inside the brick's own drive. Same key = new
   *  version of the SAME object (avalon ratified versioning: "Sostituisci +
   *  conserva storia"). Returns the object/version identity. */
  async uploadBytes(key: string, bytes: Buffer, mime: string): Promise<{ object_uuid: string; version_uuid: string }> {
    const init = await internalFetch(`${this.baseUrl}/api/v1/actions/machine_upload_init`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ key, mime, size_bytes: bytes.length }),
    });
    if (!init.ok) {
      throw new Error(`avalon machine_upload_init failed ${init.status}: ${(await init.text()).slice(0, 200)}`);
    }
    const { ticket } = extJsonParse(await init.text()) as { ticket: string };
    const put = await internalFetch(`${this.baseUrl}/api/v1/actions/upload_object?ticket=${encodeURIComponent(ticket)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: bytes,
    });
    if (!put.ok) {
      throw new Error(`avalon upload_object failed ${put.status}: ${(await put.text()).slice(0, 200)}`);
    }
    const result = extJsonParse(await put.text()) as { object_uuid: string; version_uuid: string };
    return { object_uuid: result.object_uuid, version_uuid: result.version_uuid };
  }

  /** Upload bytes into the PERSONAL drive of a declared user (T4 user-context
   *  write). Avalon derives personal-<user_uuid> itself — the brick never
   *  names a namespace — and owner-stamps the object so the recipient reads
   *  it through the ordinary user surface. The write stays machine-attributed
   *  (service:blaise on the ticket chain): the brick writes FOR the user,
   *  never AS the user. */
  async uploadBytesForUser(userUuid: string, key: string, bytes: Buffer, mime: string): Promise<{ object_uuid: string; version_uuid: string }> {
    const initUrl = `${this.baseUrl}/api/v1/actions/machine_user_upload_init`;
    let init: Response;
    try {
      init = await internalFetch(initUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: extJsonStringify({ key, mime, size_bytes: bytes.length, user_uuid: userUuid }),
      });
    } catch (error) {
      throw new Error(`avalon machine_user_upload_init transport failure toward ${initUrl}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!init.ok) {
      throw new Error(`avalon machine_user_upload_init failed ${init.status}: ${(await init.text()).slice(0, 200)}`);
    }
    const { ticket } = extJsonParse(await init.text()) as { ticket: string };
    const putUrl = `${this.baseUrl}/api/v1/actions/upload_object?ticket=${encodeURIComponent(ticket)}`;
    let put: Response;
    try {
      put = await internalFetch(putUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: bytes,
      });
    } catch (error) {
      throw new Error(`avalon upload_object transport failure toward ${this.baseUrl}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!put.ok) {
      throw new Error(`avalon upload_object failed ${put.status}: ${(await put.text()).slice(0, 200)}`);
    }
    const result = extJsonParse(await put.text()) as { object_uuid: string; version_uuid: string };
    return { object_uuid: result.object_uuid, version_uuid: result.version_uuid };
  }

  /** Download bytes of an object in the brick's own drive. Cross-brick or
   *  foreign objects are existence-hiding 404 at avalon — surfaces here as
   *  a throw, never as partial bytes. Scan-unclean objects are denied by the
   *  serving gate, unchanged from the user path. */
  async downloadBytes(objectUuid: string): Promise<Buffer> {
    const init = await internalFetch(`${this.baseUrl}/api/v1/actions/machine_download_init`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ object_uuid: objectUuid }),
    });
    if (!init.ok) {
      throw new Error(`avalon machine_download_init failed ${init.status}: ${(await init.text()).slice(0, 200)}`);
    }
    const { ticket } = extJsonParse(await init.text()) as { ticket: string };
    const get = await internalFetch(`${this.baseUrl}/api/v1/actions/download_object?ticket=${encodeURIComponent(ticket)}`, {
      method: "GET",
    });
    if (!get.ok) {
      throw new Error(`avalon download_object failed ${get.status}: ${(await get.text()).slice(0, 200)}`);
    }
    return Buffer.from(await get.arrayBuffer());
  }
}

export function makeAvalonFileClient(baseUrl: string): AvalonFileClient {
  logger.debug("avalon file client configured", { tags: ["avalon-file-client"] });
  return new AvalonFileClient(baseUrl);
}
