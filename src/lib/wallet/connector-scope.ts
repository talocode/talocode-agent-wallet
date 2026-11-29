export type ConnectorScope = "questions" | "actions";

export function parseScope(value: string | null | undefined): ConnectorScope {
  return value === "actions" ? "actions" : "questions";
}

export function parseHours(value: unknown): 1 | 24 | 168 {
  const hours = Number(value);
  if (hours === 1 || hours === 24 || hours === 168) return hours;
  throw new Error("Choose 1 hour, 24 hours, or 7 days.");
}

export function safeRedirect(uri: string): boolean {
  try {
    const url = new URL(uri);
    if (url.username || url.password) return false;
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}
