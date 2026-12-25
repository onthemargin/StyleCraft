// Server-side Vertex services (real calls only — mock is chosen in index.ts).
// Ported request-body shape from onframe/clawnicle generateContent usage.

import { createVertexClient, resolveProject, type VertexClient } from "./vertex.ts";
import { DEFAULT_LOCATION, DEFAULT_WRITER_MODEL, DEFAULT_COACH_MODEL } from "./models.ts";
import { buildWriterPrompt, buildCoachPrompt } from "../src/shared/prompts.ts";
import { parseCoachOutput } from "../src/shared/coach-parse.ts";
import { getAuthor } from "../src/shared/authors.ts";
import { COACH_RESPONSE_SCHEMA_GEMINI } from "../src/shared/schema.ts";
import type {
  CoachRequest,
  CoachResult,
  WriterRequest,
} from "../src/shared/types.ts";

const LOCATION = process.env.VERTEX_LOCATION ?? DEFAULT_LOCATION;
const WRITER_MODEL = process.env.WRITER_MODEL ?? DEFAULT_WRITER_MODEL;
const COACH_MODEL = process.env.COACH_MODEL ?? DEFAULT_COACH_MODEL;

let clientsPromise: Promise<{ writer: VertexClient; coach: VertexClient }> | null =
  null;

/** Lazily resolve project via ADC and memoize both model clients. */
export function getClients() {
  if (!clientsPromise) {
    clientsPromise = (async () => {
      const project = await resolveProject();
      return {
        writer: createVertexClient({ project, location: LOCATION, model: WRITER_MODEL }),
        coach: createVertexClient({ project, location: LOCATION, model: COACH_MODEL }),
      };
    })().catch((err) => {
      clientsPromise = null; // allow retry on a later request
      throw err;
    });
  }
  return clientsPromise;
}

function part(text: string) {
  return { parts: [{ text }] };
}

/** Real Writer: weak model, a little warmth, short output. */
export async function runWriter(
  req: WriterRequest,
  client: VertexClient,
): Promise<string> {
  const { system, user } = buildWriterPrompt(req, getAuthor(req.author).label);
  const { text } = await client.generate({
    systemInstruction: part(system),
    contents: [{ role: "user", ...part(user) }],
    generationConfig: {
      temperature: 0.7,
      topP: 0.95,
      // Thinking tokens count against this cap; the rewrite itself is short.
      maxOutputTokens: 1024,
    },
  });
  return text.trim();
}

/**
 * Real Coach: stronger model, temperature 0, low thinking level for latency,
 * structured JSON via responseSchema. Returns a CoachResult (never throws for a
 * scoring/parse failure — carries ok:false so the loop can continue, F18).
 */
export async function runCoach(
  req: CoachRequest,
  client: VertexClient,
): Promise<CoachResult> {
  const { system, user } = buildCoachPrompt(req, getAuthor(req.author));
  let raw: string;
  try {
    const res = await client.generate({
      systemInstruction: part(system),
      contents: [{ role: "user", ...part(user) }],
      generationConfig: {
        temperature: 0,
        // Thinking tokens count against this cap, so keep it roomy: a truncated
        // JSON is a scoring failure (seen in the spike).
        maxOutputTokens: 4096,
        responseMimeType: "application/json",
        responseSchema: COACH_RESPONSE_SCHEMA_GEMINI,
        // Keep thinking low for latency. Gemini 3+ takes a level; the old
        // thinkingBudget is deprecated there and can 400.
        thinkingConfig: { thinkingLevel: "LOW" },
      },
    });
    raw = res.text;
  } catch (err) {
    return {
      ok: false,
      error: `Coach request failed: ${err instanceof Error ? err.message : "unknown"}`,
    };
  }

  const parsed = parseCoachOutput(raw, req.draft);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  return { ok: true, ...parsed.data };
}
