import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { SignedIn, SignedOut } from "@/lib/auth/gates";
import { Button, Field, messageOf, Notice, TextInput } from "@/components/ui";
import { approveConnectorFn, connectorGrantsFn, createConnectorGrantFn, revokeConnectorGrantFn } from "@/lib/wallet/fns";

type Search = {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  state?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  scope?: string;
  resource?: string;
};

export const Route = createFileRoute("/connect")({
  validateSearch: (search: Record<string, unknown>): Search => ({
    response_type: typeof search.response_type === "string" ? search.response_type : undefined,
    client_id: typeof search.client_id === "string" ? search.client_id : undefined,
    redirect_uri: typeof search.redirect_uri === "string" ? search.redirect_uri : undefined,
    state: typeof search.state === "string" ? search.state : undefined,
    code_challenge: typeof search.code_challenge === "string" ? search.code_challenge : undefined,
    code_challenge_method: typeof search.code_challenge_method === "string" ? search.code_challenge_method : undefined,
    scope: typeof search.scope === "string" ? search.scope : undefined,
    resource: typeof search.resource === "string" ? search.resource : undefined,
  }),
  component: ConnectPage,
});

function mcpUrl() {
  if (typeof window === "undefined") return "/mcp";
  const prefix = (import.meta.env.BASE_URL || "/").replace(/\/?$/, "/");
  return `${window.location.origin}${prefix}mcp`;
}

function connectReturn(search: Search) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) if (value) params.set(key, value);
  const query = params.toString();
  return query ? `/connect?${query}` : "/connect";
}

function redirectHost(uri: string | undefined) {
  if (!uri) return "";
  try { return new URL(uri).host; } catch { return ""; }
}

function ConnectPage() {
  const search = Route.useSearch();
  const oauth = search.response_type === "code" && Boolean(search.client_id && search.redirect_uri && search.code_challenge);
  const url = mcpUrl();
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-10">
      <Link to="/" className="flex items-center gap-2">
        <img src={`${import.meta.env.BASE_URL}brand/talocode-logo.png`} alt="" className="h-8 w-8" />
        <span className="text-sm">Connect an agent</span>
      </Link>
      <section className="space-y-3">
        <p className="text-sm uppercase tracking-wide text-primary">Devnet only</p>
        <h1 className="font-serif text-4xl leading-tight">Let ChatGPT or Claude use this wallet.</h1>
        <p className="text-muted">Paste the MCP URL into the assistant. It opens this page on your phone. You choose questions or actions, and how long the grant lasts. A payment stays waiting until you sign on this device.</p>
      </section>
      <section className="space-y-2 rounded-lg border border-border bg-surface p-4">
        <p className="text-sm text-muted">Remote MCP URL</p>
        <div className="flex flex-wrap items-center gap-2">
          <pre suppressHydrationWarning className="min-w-0 flex-1 overflow-x-auto text-sm">{url}</pre>
          <CopyButton value={url} />
        </div>
      </section>
      <ol className="space-y-2 text-sm text-muted">
        <li>1. Add that URL as a custom connector in ChatGPT or Claude.</li>
        <li>2. When this page opens, pick Questions or Actions, then Allow.</li>
        <li>3. Revoke the grant here when you are done. It cannot sign.</li>
      </ol>
      <SignedOut>
        <p className="text-sm">Sign in before you allow an agent. You come back to this same request.</p>
        <Link to="/login" search={{ redirect: connectReturn(search) }} className="inline-flex h-11 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-ink">Sign in</Link>
      </SignedOut>
      <SignedIn>
        {oauth ? <OauthConsent search={search} /> : <ManualGrant />}
      </SignedIn>
    </main>
  );
}

function CopyButton({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button type="button" tone="ghost" onClick={() => {
      void navigator.clipboard?.writeText(value).then(() => {
        setDone(true);
        window.setTimeout(() => setDone(false), 1500);
      }).catch(() => setDone(false));
    }}>{done ? "Copied" : "Copy"}</Button>
  );
}

function OauthConsent({ search }: { search: Search }) {
  const [scope, setScope] = useState(search.scope === "actions" ? "actions" : "questions");
  const [hours, setHours] = useState("24");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const method = search.code_challenge_method ?? "S256";
  const badMethod = method !== "S256";
  const host = redirectHost(search.redirect_uri);
  return (
    <form className="space-y-3 rounded-lg border border-border bg-surface p-4" onSubmit={(event) => {
      event.preventDefault();
      if (badMethod) return;
      setBusy(true);
      setError("");
      approveConnectorFn({
        data: {
          clientId: search.client_id ?? "",
          redirectUri: search.redirect_uri ?? "",
          codeChallenge: search.code_challenge ?? "",
          codeChallengeMethod: method,
          scope,
          hours: Number(hours),
          state: search.state ?? "",
        },
      }).then((row) => { window.location.assign(row.redirect); }).catch((cause) => {
        setError(messageOf(cause));
        setBusy(false);
      });
    }}>
      <h2 className="font-serif text-2xl">This agent is asking for a grant.</h2>
      <p className="text-sm text-muted">{host ? `After you allow it, the code goes back to ${host}.` : "After you allow it, the code goes back to the assistant."} You can revoke the grant on this page.</p>
      <Field label="Scope">
        <select className="h-11 w-full rounded-md border border-border bg-bg px-3 text-fg" value={scope} onChange={(event) => setScope(event.target.value)}>
          <option value="questions">Questions only</option>
          <option value="actions">Actions and questions</option>
        </select>
      </Field>
      <p className="text-sm text-muted">{scope === "actions" ? "It can read, create an agent, and request a Devnet payment. The payment still waits for your signature." : "It can read agents, balances, and history. It cannot request a payment."}</p>
      <Field label="Expires">
        <select className="h-11 w-full rounded-md border border-border bg-bg px-3 text-fg" value={hours} onChange={(event) => setHours(event.target.value)}>
          <option value="1">1 hour</option>
          <option value="24">24 hours</option>
          <option value="168">7 days</option>
        </select>
      </Field>
      {badMethod && <Notice tone="bad">This agent did not use PKCE S256. Refusing the grant.</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}
      <Button type="submit" disabled={busy || badMethod}>Allow access</Button>
    </form>
  );
}

function ManualGrant() {
  const [name, setName] = useState("ChatGPT");
  const [scope, setScope] = useState("questions");
  const [hours, setHours] = useState("24");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [grants, setGrants] = useState<Awaited<ReturnType<typeof connectorGrantsFn>>>([]);

  function load() {
    connectorGrantsFn().then(setGrants).catch((cause) => setError(messageOf(cause)));
  }
  useEffect(load, []);

  return (
    <div className="space-y-4">
      <form className="space-y-3 rounded-lg border border-border p-4" onSubmit={(event) => {
        event.preventDefault();
        setSecret("");
        createConnectorGrantFn({ data: { name, scope, hours: Number(hours) } }).then((row) => {
          setSecret(row.secret);
          load();
        }).catch((cause) => setError(messageOf(cause)));
      }}>
        <h2 className="font-serif text-2xl">Or mint a grant yourself.</h2>
        <p className="text-sm text-muted">Paste the secret as a bearer header if the agent cannot open this consent screen. It is shown once.</p>
        <Field label="Name"><TextInput value={name} onChange={(event) => setName(event.target.value)} required /></Field>
        <Field label="Scope">
          <select className="h-11 w-full rounded-md border border-border bg-bg px-3 text-fg" value={scope} onChange={(event) => setScope(event.target.value)}>
            <option value="questions">Questions only</option>
            <option value="actions">Actions and questions</option>
          </select>
        </Field>
        <Field label="Expires">
          <select className="h-11 w-full rounded-md border border-border bg-bg px-3 text-fg" value={hours} onChange={(event) => setHours(event.target.value)}>
            <option value="1">1 hour</option>
            <option value="24">24 hours</option>
            <option value="168">7 days</option>
          </select>
        </Field>
        <Button type="submit">Create grant</Button>
      </form>
      {secret && (
        <Notice>
          <span className="block">Copy this now. It will not be shown again.</span>
          <span className="mt-1 block break-all text-fg">Authorization: Bearer {secret}</span>
        </Notice>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
      {grants.length === 0 && <p className="text-sm text-muted">No grants yet.</p>}
      {grants.map((grant) => (
        <article key={grant.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4 text-sm">
          <div>
            <p className="font-medium">{grant.name}</p>
            <p className="text-muted">{grant.prefix}… · {grant.scope} · {grant.revoked_at ? "revoked" : `until ${new Date(grant.expires_at).toLocaleString()}`}</p>
          </div>
          {!grant.revoked_at && <Button type="button" tone="ghost" onClick={() => void revokeConnectorGrantFn({ data: grant.id }).then(load).catch((cause) => setError(messageOf(cause)))}>Revoke</Button>}
        </article>
      ))}
    </div>
  );
}
