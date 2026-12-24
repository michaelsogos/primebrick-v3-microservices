import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock the pool module
// Shared mock service instance — returned by every `new ServiceRegistryService()` call
const mockRepo = {
  findByCode: vi.fn(),
  findByCodeAndBaseUrl: vi.fn(),
  findAllByCode: vi.fn(),
  findDeletedByCode: vi.fn(),
  findDeletedByCodeAndBaseUrl: vi.fn(),
  restoreByUuid: vi.fn(),
  insert: vi.fn(),
  updateByCode: vi.fn(),
  updateByCodeAndBaseUrl: vi.fn(),
};

// Mock ServiceRegistryService — always returns the shared mockRepo instance
vi.mock("../../../modules/system/service-registry.service.js", () => ({
  ServiceRegistryService: vi.fn().mockImplementation(function () { return mockRepo; }),
}));

// Import after mock
import { ServiceLifecycleSubscriber } from "../service-lifecycle-subscriber.js";

function makeRegisterPayload(overrides: Partial<{
  code: string;
  pkg_name: string;
  base_url: string;
  is_behind_scaler: boolean;
  http_healthy: boolean;
  nats_connected: boolean;
  service_version: string;
  name: string;
  description: string;
  author: string;
  github_repo_url: string;
  endpoints: Record<string, unknown>;
  part_of: string;
}> = {}) {
  return {
    code: "svc-a",
    base_url: "http://localhost:8000",
    part_of: "system",
    is_behind_scaler: true,
    http_healthy: true,
    nats_connected: true,
    service_version: "1.0.0",
    name: "Service A",
    description: "desc",
    author: "team",
    github_repo_url: "https://github.com/example/svc-a",
    endpoints: { "/health": { method: "GET" } },
    ...overrides,
  };
}

function makeHeartbeatPayload(overrides: Partial<{
  code: string;
  base_url: string;
  is_behind_scaler: boolean;
  http_healthy: boolean;
  nats_connected: boolean;
  service_version: string;
}> = {}) {
  return {
    code: "svc-a",
    base_url: "http://localhost:8000",
    is_behind_scaler: true,
    http_healthy: true,
    nats_connected: true,
    service_version: "1.0.0",
    ...overrides,
  };
}

function makeUnregisterPayload(overrides: Partial<{
  code: string;
  base_url: string;
  is_behind_scaler: boolean;
}> = {}) {
  return {
    code: "svc-a",
    base_url: "http://localhost:8000",
    is_behind_scaler: true,
    ...overrides,
  };
}

describe("ServiceLifecycleSubscriber", () => {
  let consoleLogSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    mockRepo.findByCode.mockReset();
    mockRepo.findByCodeAndBaseUrl.mockReset();
    mockRepo.findAllByCode.mockReset().mockResolvedValue([]);
    mockRepo.findDeletedByCode.mockReset().mockResolvedValue(null);
    mockRepo.findDeletedByCodeAndBaseUrl.mockReset().mockResolvedValue(null);
    mockRepo.restoreByUuid.mockReset();
    mockRepo.insert.mockReset();
    mockRepo.updateByCode.mockReset();
    mockRepo.updateByCodeAndBaseUrl.mockReset();
  });

  afterEach(() => {
    consoleLogSpy.mockRestore();
  });

  describe("handleRegister", () => {
    it("scaler mode, existing row → updateByCode (base_url moves with the row)", async () => {
      const sub = new ServiceLifecycleSubscriber();
      mockRepo.findByCode.mockResolvedValue({ code: "svc-a", status: "going_live" });

      await (sub as any).handleRegister(makeRegisterPayload({ is_behind_scaler: true }));

      expect(mockRepo.updateByCode).toHaveBeenCalledTimes(1);
      const [code, row] = mockRepo.updateByCode.mock.calls[0];
      expect(code).toBe("svc-a");
      // code is unique for scaler rows — a redeploy at a new base_url moves the row.
      expect(row).toHaveProperty("base_url", "http://localhost:8000");
      expect(row).toHaveProperty("status", "online");
      expect(row).toHaveProperty("service_version", "1.0.0");
      expect(row).toHaveProperty("name", "Service A");
      expect(mockRepo.insert).not.toHaveBeenCalled();
      expect(mockRepo.updateByCodeAndBaseUrl).not.toHaveBeenCalled();
    });

    it("scaler mode, no row → insert with base_url", async () => {
      const sub = new ServiceLifecycleSubscriber();
      mockRepo.findByCode.mockResolvedValue(null);

      await (sub as any).handleRegister(makeRegisterPayload({ is_behind_scaler: true }));

      expect(mockRepo.insert).toHaveBeenCalledTimes(1);
      const inserted = mockRepo.insert.mock.calls[0][0];
      expect(inserted).toHaveProperty("code", "svc-a");
      expect(inserted).toHaveProperty("base_url", "http://localhost:8000");
      expect(inserted).toHaveProperty("is_behind_scaler", true);
      expect(inserted).toHaveProperty("status", "online");
      expect(mockRepo.updateByCode).not.toHaveBeenCalled();
    });

    it("direct mode, existing row → updateByCodeAndBaseUrl", async () => {
      const sub = new ServiceLifecycleSubscriber();
      mockRepo.findByCodeAndBaseUrl.mockResolvedValue({ code: "svc-a", status: "going_live" });

      await (sub as any).handleRegister(makeRegisterPayload({ is_behind_scaler: false }));

      expect(mockRepo.updateByCodeAndBaseUrl).toHaveBeenCalledTimes(1);
      const [code, baseUrl, row] = mockRepo.updateByCodeAndBaseUrl.mock.calls[0];
      expect(code).toBe("svc-a");
      expect(baseUrl).toBe("http://localhost:8000");
      expect(row).toHaveProperty("status", "online");
      expect(mockRepo.updateByCode).not.toHaveBeenCalled();
      expect(mockRepo.insert).not.toHaveBeenCalled();
    });

    it("direct mode, no row → insert", async () => {
      const sub = new ServiceLifecycleSubscriber();
      mockRepo.findByCodeAndBaseUrl.mockResolvedValue(null);

      await (sub as any).handleRegister(makeRegisterPayload({ is_behind_scaler: false }));

      expect(mockRepo.insert).toHaveBeenCalledTimes(1);
      const inserted = mockRepo.insert.mock.calls[0][0];
      expect(inserted).toHaveProperty("code", "svc-a");
      expect(inserted).toHaveProperty("base_url", "http://localhost:8000");
      expect(inserted).toHaveProperty("is_behind_scaler", false);
      expect(inserted).toHaveProperty("status", "online");
      expect(inserted).toHaveProperty("is_enabled", true);
      expect(mockRepo.updateByCodeAndBaseUrl).not.toHaveBeenCalled();
    });

    it("scaler mode, tombstone row → restore + update (identity survives remove→re-add)", async () => {
      const sub = new ServiceLifecycleSubscriber();
      mockRepo.findByCode.mockResolvedValue(null);
      mockRepo.findDeletedByCode.mockResolvedValue({ uuid: "u-1", version: 3, code: "svc-a" });
      mockRepo.findByCode
        .mockResolvedValueOnce(null) // live lookup
        .mockResolvedValueOnce({ code: "svc-a", status: "online" }); // post-restore re-read

      await (sub as any).handleRegister(makeRegisterPayload({ is_behind_scaler: true }));

      expect(mockRepo.restoreByUuid).toHaveBeenCalledWith("u-1", 3);
      expect(mockRepo.updateByCode).toHaveBeenCalledTimes(1);
      expect(mockRepo.insert).not.toHaveBeenCalled();
    });

    it("direct mode, tombstone row → restore + updateByCodeAndBaseUrl", async () => {
      const sub = new ServiceLifecycleSubscriber();
      mockRepo.findByCodeAndBaseUrl
        .mockResolvedValueOnce(null) // live lookup
        .mockResolvedValueOnce({ code: "svc-a", status: "online" }); // post-restore re-read
      mockRepo.findDeletedByCodeAndBaseUrl.mockResolvedValue({ uuid: "u-2", version: 7, code: "svc-a" });

      await (sub as any).handleRegister(makeRegisterPayload({ is_behind_scaler: false }));

      expect(mockRepo.restoreByUuid).toHaveBeenCalledWith("u-2", 7);
      expect(mockRepo.updateByCodeAndBaseUrl).toHaveBeenCalledTimes(1);
      expect(mockRepo.insert).not.toHaveBeenCalled();
    });

    it("insert path preserves admin disable — is_enabled follows the code, not the row", async () => {
      const sub = new ServiceLifecycleSubscriber();
      mockRepo.findByCodeAndBaseUrl.mockResolvedValue(null);
      // A sibling row (same code, different base_url) is admin-disabled.
      mockRepo.findAllByCode.mockResolvedValue([{ code: "svc-a", is_enabled: false }]);

      await (sub as any).handleRegister(makeRegisterPayload({ is_behind_scaler: false }));

      const inserted = mockRepo.insert.mock.calls[0][0];
      expect(inserted).toHaveProperty("is_enabled", false);
    });

    // Licensing self-declaration persistence — TURN J4b spec. A brick
    // booting from a pack-time licensing-manifest.json declares its summary
    // on service.register; the row must carry it verbatim so the operator
    // can query it. Absence is honest (null), never a blocker, and every
    // re-register refreshes the column to the latest artifact's truth.
    describe("licensing persistence", () => {
      const licensingSummary = {
        self_license: "LicenseRef-Commercial-1.0",
        state: "compliant-with-obligations",
        deps_total: 3,
        deps_violations: 0,
        deps_asserted: 1,
        obligations_count: 3,
      };

      it("register with licensing → insert row carries the summary verbatim (snake_case)", async () => {
        const sub = new ServiceLifecycleSubscriber();
        mockRepo.findByCode.mockResolvedValue(null);

        await (sub as any).handleRegister(
          makeRegisterPayload({ is_behind_scaler: true, licensing: licensingSummary } as any),
        );

        expect(mockRepo.insert).toHaveBeenCalledTimes(1);
        const inserted = mockRepo.insert.mock.calls[0][0];
        expect(inserted).toHaveProperty("licensing", licensingSummary);
      });

      it("re-register with a different licensing → update row carries the NEW summary (refresh semantics)", async () => {
        const sub = new ServiceLifecycleSubscriber();
        mockRepo.findByCode.mockResolvedValue({ code: "svc-a", status: "going_live" });
        const updated = { ...licensingSummary, state: "compliant", obligations_count: 0 };

        await (sub as any).handleRegister(
          makeRegisterPayload({ is_behind_scaler: true, licensing: updated } as any),
        );

        expect(mockRepo.updateByCode).toHaveBeenCalledTimes(1);
        const row = mockRepo.updateByCode.mock.calls[0][1];
        expect(row).toHaveProperty("licensing", updated);
      });

      it("register without licensing → row carries licensing null, registration never blocked", async () => {
        const sub = new ServiceLifecycleSubscriber();
        mockRepo.findByCode.mockResolvedValue(null);

        const result = await (sub as any).handleRegister(makeRegisterPayload({ is_behind_scaler: true }));

        expect(mockRepo.insert).toHaveBeenCalledTimes(1);
        const inserted = mockRepo.insert.mock.calls[0][0];
        expect(inserted).toHaveProperty("licensing", null);
        expect(result).toEqual({ registered: true });
      });

      it("heartbeat never writes licensing — the column is owned by register alone", async () => {
        const sub = new ServiceLifecycleSubscriber();
        mockRepo.findByCode.mockResolvedValue({ code: "svc-a", status: "going_live" });

        await (sub as any).handleHeartbeat(
          makeHeartbeatPayload({ is_behind_scaler: true, http_healthy: true, nats_connected: true }),
        );

        expect(mockRepo.updateByCode).toHaveBeenCalledTimes(1);
        const row = mockRepo.updateByCode.mock.calls[0][1];
        expect(row).not.toHaveProperty("licensing");
      });
    });
  });

  describe("checkServiceCodeIntegrity", () => {
    it("derived: code === pkg_name minus primebrick- → accepted", () => {
      const sub = new ServiceLifecycleSubscriber();
      const err = (sub as any).checkServiceCodeIntegrity(
        makeRegisterPayload({ code: "job", pkg_name: "primebrick-job", is_behind_scaler: true }),
      );
      expect(err).toBeNull();
    });

    it("derived mismatch → rejected (config-edited code cannot re-identify)", () => {
      const sub = new ServiceLifecycleSubscriber();
      const err = (sub as any).checkServiceCodeIntegrity({
        ...makeRegisterPayload(),
        code: "scheduler",
        pkg_name: "primebrick-job",
      });
      expect(err).toContain('service code "scheduler" does not match pkg_name "primebrick-job"');
    });

    it("rooted lane extension: code === derived + _suffix → accepted", () => {
      const sub = new ServiceLifecycleSubscriber();
      const err = (sub as any).checkServiceCodeIntegrity({
        ...makeRegisterPayload(),
        code: "job_drivex",
        pkg_name: "primebrick-job",
      });
      expect(err).toBeNull();
    });

    it("letter-sharing non-rooted codes stay rejected (avalonx-class)", () => {
      const sub = new ServiceLifecycleSubscriber();
      for (const code of ["jobx", "job2", "jo", "xjob"]) {
        const err = (sub as any).checkServiceCodeIntegrity({
          ...makeRegisterPayload(),
          code,
          pkg_name: "primebrick-job",
        });
        expect(err).toContain(`service code "${code}" does not match pkg_name "primebrick-job"`);
      }
    });

    it("code_source=override → any valid code accepted", () => {
      const sub = new ServiceLifecycleSubscriber();
      const err = (sub as any).checkServiceCodeIntegrity({
        ...makeRegisterPayload(),
        code: "scheduler",
        pkg_name: "primebrick-job",
        code_source: "override",
      });
      expect(err).toBeNull();
    });

    it("non snake_case code → rejected", () => {
      const sub = new ServiceLifecycleSubscriber();
      const err = (sub as any).checkServiceCodeIntegrity({
        ...makeRegisterPayload(),
        code: "Job-Handler",
        pkg_name: "primebrick-job",
        code_source: "override",
      });
      expect(err).toContain("is invalid");
    });
  });

  describe("handleHeartbeat", () => {
    it("both healthy → status online", async () => {
      const sub = new ServiceLifecycleSubscriber();
      mockRepo.findByCode.mockResolvedValue({ code: "svc-a", status: "going_live" });

      await (sub as any).handleHeartbeat(
        makeHeartbeatPayload({ is_behind_scaler: true, http_healthy: true, nats_connected: true }),
      );

      expect(mockRepo.updateByCode).toHaveBeenCalledTimes(1);
      const row = mockRepo.updateByCode.mock.calls[0][1];
      expect(row).toHaveProperty("status", "online");
    });

    it("both unhealthy → status offline", async () => {
      const sub = new ServiceLifecycleSubscriber();
      mockRepo.findByCode.mockResolvedValue({ code: "svc-a", status: "online" });

      await (sub as any).handleHeartbeat(
        makeHeartbeatPayload({ is_behind_scaler: true, http_healthy: false, nats_connected: false }),
      );

      expect(mockRepo.updateByCode).toHaveBeenCalledTimes(1);
      const row = mockRepo.updateByCode.mock.calls[0][1];
      expect(row).toHaveProperty("status", "offline");
    });

    it("one healthy → status going_live", async () => {
      const sub = new ServiceLifecycleSubscriber();
      mockRepo.findByCode.mockResolvedValue({ code: "svc-a", status: "offline" });

      await (sub as any).handleHeartbeat(
        makeHeartbeatPayload({ is_behind_scaler: true, http_healthy: true, nats_connected: false }),
      );

      expect(mockRepo.updateByCode).toHaveBeenCalledTimes(1);
      const row = mockRepo.updateByCode.mock.calls[0][1];
      expect(row).toHaveProperty("status", "going_live");
    });
  });

  describe("handleUnregister", () => {
    it("marks status offline", async () => {
      const sub = new ServiceLifecycleSubscriber();

      await (sub as any).handleUnregister(makeUnregisterPayload({ is_behind_scaler: true }));

      expect(mockRepo.updateByCode).toHaveBeenCalledTimes(1);
      const row = mockRepo.updateByCode.mock.calls[0][1];
      expect(row).toHaveProperty("status", "offline");
    });
  });

  describe("logStatusChange", () => {
    it("logs only when status changes", async () => {
      const sub = new ServiceLifecycleSubscriber();
      // existing status is 'online' and heartbeat derives 'online' → no change log
      mockRepo.findByCode.mockResolvedValue({ code: "svc-a", status: "online" });

      await (sub as any).handleHeartbeat(
        makeHeartbeatPayload({ is_behind_scaler: true, http_healthy: true, nats_connected: true }),
      );

      // No status-change log (the "[health] ... changed:" message) should appear
      const changeLogs = consoleLogSpy.mock.calls.filter((c: any[]) =>
        String(c[0]).includes("changed:"),
      );
      expect(changeLogs).toHaveLength(0);
    });
  });
});
