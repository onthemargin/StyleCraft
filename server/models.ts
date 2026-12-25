// Default Vertex location + models, in one place so the health route and the
// clients can't disagree. Current Gemini models are served on the global
// endpoint (not us-central1). Override with VERTEX_LOCATION / WRITER_MODEL /
// COACH_MODEL.
export const DEFAULT_LOCATION = "global";
export const DEFAULT_WRITER_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_COACH_MODEL = "gemini-3.5-flash";
