import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { SignedIn, SignedOut } from "@/lib/auth/gates";
import { SignPanel } from "@/components/sign-panel";
import { Button, messageOf, Notice } from "@/components/ui";
import { paymentCardFn, rejectFn } from "@/lib/wallet/fns";
import { isPaymentId } from "@/lib/wallet/sign-link";

export const Route = createFileRoute("/sign/$txId")({
  component: SignPage,
});

function absolute(path: string) {
  if (typeof window === "undefined") return path;
  const prefix = (import.meta.env.BASE_URL || "/").replace(/\/$/, "");
  return `${window.location.origin}${prefix}${path}`;
}

const statusCopy: Record<string, string> = {
  awaiting_approval: "Waiting for your signature. Nothing has been sent.",
  rejected: "Rejected. Nothing was sent.",
  submitted: "Submitted to Devnet. Not confirmed yet.",
  confirmed: "Confirmed on Devnet.",
  failed: "Devnet rejected it.",
};

function SignPage() {
  const { txId } = Route.useParams();
  const valid = isPaymentId(txId);
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-10">
      <Link to="/" className="flex items-center gap-2">
        <img src={`${import.meta.env.BASE_URL}brand/talocode-logo.png`} alt="" className="h-8 w-8" />
        <span className="text-sm">Sign a payment</span>
      </Link>
      {!valid ? (
        <Notice tone="bad">That payment link is not valid.</Notice>
      ) : (
        <>
          <SignedOut>
            <section className="space-y-3">
              <p className="text-sm uppercase tracking-wide text-primary">Solana Devnet</p>
              <h1 className="font-serif text-4xl">A payment is waiting on this link.</h1>
              <p className="text-muted">Sign in as the owner to see who asked, the wallet, and the amount. The passphrase stays on this device. The agent cannot sign this for you.</p>
              <Link to="/login" search={{ redirect: `/sign/${txId}` }} className="inline-flex h-11 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-ink">Sign in</Link>
            </section>
          </SignedOut>
          <SignedIn>
            <Card txId={txId} />
          </SignedIn>
        </>
      )}
    </main>
  );
}

function Card({ txId }: { txId: string }) {
  const [card, setCard] = useState<Awaited<ReturnType<typeof paymentCardFn>> | null>(null);
  const [error, setError] = useState("");

  function load() {
    paymentCardFn({ data: txId }).then((row) => {
      setCard(row);
      setError("");
    }).catch((cause) => setError(messageOf(cause)));
  }
  useEffect(load, [txId]);

  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!card) return <p className="text-sm text-muted">Loading this payment…</p>;
  return (
    <section className="space-y-4">
      <p className="text-sm uppercase tracking-wide text-primary">{card.network === "solana-devnet" ? "Solana Devnet" : card.network}</p>
      <h1 className="font-serif text-5xl">{card.amount}</h1>
      <p className="text-muted">{statusCopy[card.status] ?? card.status}{card.error ? ` ${card.error}` : ""}</p>
      <dl className="space-y-3 rounded-lg border border-border bg-surface p-4 text-sm">
        <div>
          <dt className="text-muted">Agent</dt>
          <dd>{card.agent}</dd>
        </div>
        <div>
          <dt className="text-muted">From wallet</dt>
          <dd className="break-all">{card.wallet || "Wallet missing"}</dd>
        </div>
        <div>
          <dt className="text-muted">To</dt>
          <dd className="break-all">{card.recipient}</dd>
        </div>
      </dl>
      <div className="space-y-2">
        <p className="text-sm text-muted">Sign link</p>
        <pre suppressHydrationWarning className="overflow-x-auto rounded-lg border border-border bg-bg p-3 text-sm">{absolute(card.signPath)}</pre>
      </div>
      {card.explorer && <a className="inline-flex h-11 items-center text-sm text-primary" href={card.explorer} target="_blank" rel="noreferrer">View on Solana Explorer</a>}
      {card.status === "awaiting_approval" && (
        <div className="space-y-3">
          <SignPanel txId={card.id} onDone={() => load()} />
          <Button type="button" tone="ghost" onClick={() => void rejectFn({ data: card.id }).then(load).catch((cause) => setError(messageOf(cause)))}>Reject</Button>
        </div>
      )}
    </section>
  );
}
