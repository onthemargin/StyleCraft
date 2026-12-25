import { describe, it, expect, vi } from "vitest";
import { createVertexClient } from "../vertex.ts";
import { DEFAULT_LOCATION, DEFAULT_WRITER_MODEL, DEFAULT_COACH_MODEL } from "../models.ts";
import { runCoach, runWriter } from "../services.ts";
import { computeMetrics } from "../../src/shared/text-metrics.ts";

const ok = (text: string) =>
  ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] }) }) as unknown as Response;

describe("createVertexClient endpoint", () => {
  it("uses the un-prefixed host for the global location", () => {
    const c = createVertexClient({ project: "p1", location: "global", model: "m1", getAccessToken: async () => "t" });
    expect(c.url).toBe("https://aiplatform.googleapis.com/v1/projects/p1/locations/global/publishers/google/models/m1:generateContent");
  });

  it("keeps the regional host for a region", () => {
    const c = createVertexClient({ project: "p1", location: "us-central1", model: "m1", getAccessToken: async () => "t" });
    expect(c.url).toContain("https://us-central1-aiplatform.googleapis.com/");
  });

  it.each([
    ["project", "p/../x"],
    ["location", "evil.example.com/x?"],
    ["model", "m:generateContent?x="],
  ])("rejects an unsafe %s", (field, value) => {
    const base = { project: "p1", location: "global", model: "m1" };
    expect(() => createVertexClient({ ...base, [field]: value })).toThrow(new RegExp(`invalid ${field}`));
  });
});

describe("model defaults", () => {
  it("name current models on the global endpoint, not the retired 2.5 series", () => {
    expect(DEFAULT_LOCATION).toBe("global");
    expect(DEFAULT_WRITER_MODEL).toBe("gemini-3.5-flash-lite");
    expect(DEFAULT_COACH_MODEL).not.toMatch(/^gemini-2\./);
    expect(DEFAULT_COACH_MODEL).not.toBe(DEFAULT_WRITER_MODEL);
  });
});

describe("request shape for Gemini 3+", () => {
  const client = (fetchImpl: typeof fetch) =>
    createVertexClient({ project: "p1", location: "global", model: "m1", getAccessToken: async () => "t", fetchImpl });

  it("coach sets a thinking level, not the deprecated thinking budget", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok("{}"));
    await runCoach({ originalText: "The meeting was good.", draft: "The meeting ran long.", prevDraft: null, prevScores: null, author: "hemingway", metrics: computeMetrics("The meeting ran long.") }, client(fetchImpl as never));
    const cfg = JSON.parse(fetchImpl.mock.calls[0][1].body).generationConfig;
    expect(cfg.thinkingConfig).toEqual({ thinkingLevel: "LOW" });
    expect(cfg.maxOutputTokens).toBeGreaterThanOrEqual(4096);
  });

  it("writer leaves room for thinking tokens", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok("text"));
    await runWriter({ originalText: "The meeting was good.", currentText: "The meeting was good.", author: "hemingway", instructions: [], iterationNumber: 1 }, client(fetchImpl as never));
    const cfg = JSON.parse(fetchImpl.mock.calls[0][1].body).generationConfig;
    expect(cfg.maxOutputTokens).toBeGreaterThanOrEqual(1024);
  });
});
