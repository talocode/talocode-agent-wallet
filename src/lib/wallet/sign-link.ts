const PAYMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPaymentId(id: string): boolean {
  return PAYMENT_ID.test(id);
}

export function signPath(id: string): string {
  if (!isPaymentId(id)) throw new Error("That payment link is not valid.");
  return `/sign/${id}`;
}

export function signUrl(origin: string, id: string): string {
  return `${origin.replace(/\/$/, "")}${signPath(id)}`;
}

export function originBase(url: URL): string {
  const path = url.pathname;
  const wellKnown = path.indexOf("/.well-known");
  if (wellKnown >= 0) return `${url.origin}${path.slice(0, wellKnown).replace(/\/$/, "")}`;
  const markers = ["/mcp", "/api/oauth", "/api/v1", "/connect", "/sign"];
  for (const marker of markers) {
    const index = path.indexOf(marker);
    if (index >= 0) return `${url.origin}${path.slice(0, index).replace(/\/$/, "")}`;
  }
  return url.origin;
}
