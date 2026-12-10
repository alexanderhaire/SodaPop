/**
 * Where a member approves a program that asked to act for them through OAuth,
 * such as Claude. The program sends the member's browser here; the answer
 * sends it back to the program with a code, or with a refusal.
 */

import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { CircleCheck } from "lucide-react";
import type { OAuthAnswerDto, OAuthRequestDto } from "@sodapop/shared";
import { Page, useTitle } from "../components/Layout.tsx";
import { Button, Checkbox, ErrorNotice, Notice, PageLoading } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { formatDateTime } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";

function Sheet({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Page>
      <div className="mx-auto max-w-lg">
        <div className="sheet p-6 shadow-sheet sm:p-8">
          <p className="eyebrow text-cherry">Connect a program</p>
          <h1 className="mt-2 text-3xl leading-tight font-semibold sm:text-4xl">{title}</h1>
          {children}
        </div>
      </div>
    </Page>
  );
}

export function OAuthConsent() {
  useTitle("Connect a program");
  const { user, platform } = useSession();
  const [params] = useSearchParams();
  const id = params.get("request") ?? "";
  const valid = /^[0-9a-f-]{36}$/i.test(id);
  const request = useQuery({
    queryKey: ["oauth-request", id],
    queryFn: () => api.get<OAuthRequestDto>(`/oauth/requests/${id}`),
    enabled: valid,
    retry: false,
    // The request is used up once answered; never show a stale copy.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const [trade, setTrade] = useState(true);
  const answer = useMutation({
    mutationFn: (approve: boolean) =>
      api.post<OAuthAnswerDto>(`/oauth/requests/${id}/${approve ? "approve" : "deny"}`, approve ? { trade } : {}),
    onSuccess: (result) => window.location.assign(result.redirectTo),
  });

  if (!valid) {
    return (
      <Sheet title="Nothing to approve">
        <p className="mt-3 leading-relaxed text-ink-soft">
          This page opens when a program, such as Claude, asks to connect to your account. Start from the program.
        </p>
      </Sheet>
    );
  }
  if (request.isPending) return <PageLoading />;
  if (request.error || !request.data) {
    return (
      <Sheet title="This request cannot be answered">
        <ErrorNotice error={request.error} className="mt-4" />
      </Sheet>
    );
  }

  const ask = request.data;
  const name = ask.program.name;
  const offersTrade = ask.scopes.includes("trade");
  const leaving = answer.isPending || answer.isSuccess;

  return (
    <Sheet title={name ? `Let “${name}” use your account?` : "Let this program use your account?"}>
      <div className="mt-4 space-y-3 leading-relaxed text-ink-soft">
        <p>
          {name ? `It calls itself ${name}. ` : "It gave no name. "}
          Programs name themselves, so check where it sends you back to:{" "}
          <span className="font-semibold break-all text-ink">{ask.returnsTo}</span>.
          {ask.program.website && (
            <>
              {" "}
              It gives{" "}
              <a href={ask.program.website} className="font-semibold text-turf underline" rel="noreferrer noopener" target="_blank">
                {new URL(ask.program.website).host}
              </a>{" "}
              as its website.
            </>
          )}
        </p>
        {user && (
          <p>
            You are signed in as <span className="font-semibold text-ink">{user.fullName}</span> ({user.email}).
          </p>
        )}
      </div>

      <h2 className="mt-6 text-lg font-semibold">It will be able to</h2>
      <ul className="mt-2 space-y-2.5 text-sm leading-snug">
        <li className="flex items-start gap-3">
          <CircleCheck className="mt-0.5 size-4.5 shrink-0 text-turf" aria-hidden />
          <span>See your shares, your reservations, your orders and the market in each horse</span>
        </li>
        {offersTrade ? (
          <li>
            <Checkbox checked={trade} onChange={setTrade} disabled={leaving}>
              Place and cancel orders for you
              {platform.practiceMarket ? " in the practice market (sample accounts, no money)" : ""}
            </Checkbox>
          </li>
        ) : (
          <li className="pl-7.5 text-ink-soft">It did not ask to place orders, so it cannot.</li>
        )}
      </ul>
      <p className="mt-4 text-sm leading-relaxed text-ink-soft">
        It cannot change your details or password, or move money. You can disconnect it at any time from your account page.
      </p>

      <Notice tone="warning" className="mt-5">
        Approve only a program you started connecting yourself, just now. If a link someone sent you brought you here, choose Don&rsquo;t
        allow.
      </Notice>

      <ErrorNotice error={answer.error} className="mt-4" />
      <div className="mt-6 flex flex-wrap gap-3">
        <Button busy={answer.isPending && answer.variables === true} disabled={leaving} onClick={() => answer.mutate(true)}>
          Allow
        </Button>
        <Button variant="secondary" busy={answer.isPending && answer.variables === false} disabled={leaving} onClick={() => answer.mutate(false)}>
          Don&rsquo;t allow
        </Button>
      </div>
      <p className="mt-4 text-xs text-ink-faint" aria-live="polite">
        {answer.isSuccess ? `Taking you back to ${ask.returnsTo}…` : `Answer by ${formatDateTime(ask.expiresAt)}.`}
      </p>
    </Sheet>
  );
}
