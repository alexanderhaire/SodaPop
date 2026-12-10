/**
 * Before any shares are on offer: how shares in a stable work, writing the
 * terms, sending them to SodaPop, and waiting for its review.
 */

import { useState, type ReactNode } from "react";
import {
  STABLE_SHARE_LIMITS,
  stableFeeYearlyCents,
  type ManageStableSharesDto,
  type StableDto,
  type StableFundInput,
} from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { formatDate, pct, todayIso, usd } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { ConfirmDialog, Panel } from "../manage/shared.tsx";
import { StableHorsesTable, StableRecordFacts, TermsSlip } from "../stableShares.tsx";
import { Button, ErrorNotice, Notice } from "../ui.tsx";
import { EMPTY_FUND, FundFields, FundPreview, sameTerms, useFundForm, valuesFrom, type FundForm } from "./FundForm.tsx";
import { HoldOpen, TermsText, type FundSectionProps } from "./parts.tsx";
import { WithdrawFund } from "./Withdraw.tsx";

/** An example of the fee in dollars, worked out by the engine: 2% of $50,000 paid in. */
const EXAMPLE_PAID_IN_CENTS = 5_000_000;
const EXAMPLE_FEE_BPS = 200;

function HowItWorks({ stableName }: { stableName: string }) {
  const points = [
    <>
      A share in {stableName} is a share of everything it owns on SodaPop: its part of each horse it lists, and the money in its account.
      The stable's part of each horse's payouts comes into that account, and payouts to the stable's owners are made from it, by shares.
    </>,
    <>
      For now these shares are offered by invitation only, until SodaPop's counsel settles how they are structured. You send a private link
      to people you know. The offering is not listed anywhere.
    </>,
    <>
      SodaPop reviews the terms before anything is offered, and chooses how the shares may be offered. Some ways are open only to accredited
      investors, the law's term for people above a set income or net worth.
    </>,
    <>
      The stable may charge a yearly fee of up to {pct(STABLE_SHARE_LIMITS.maxFeeBps)} of what members paid in, taken from its account a
      month at a time. Members see it in percent and in dollars: {pct(EXAMPLE_FEE_BPS)} of {usd(EXAMPLE_PAID_IN_CENTS)} paid in is{" "}
      {usd(stableFeeYearlyCents(EXAMPLE_PAID_IN_CENTS, EXAMPLE_FEE_BPS))} a year.
    </>,
    <>
      Each horse's limit on how much of it one member may hold counts what they own through the stable. A member who already owns part of
      one of its horses may be able to reserve fewer shares in the stable.
    </>,
    <>
      Owners of the stable have no vote on any horse's races. The stable decides which horses it keeps, buys and sells, and how they are
      run.
    </>,
  ];
  return (
    <ul className="max-w-3xl list-disc space-y-2.5 pl-5 leading-relaxed text-ink-soft marker:text-ink-faint">
      {points.map((point, index) => (
        <li key={index}>{point}</li>
      ))}
    </ul>
  );
}

/** SodaPop approves shares only in a stable it has verified. */
function VerificationNote({ stable }: { stable: StableDto }) {
  if (stable.verificationStatus === "verified") return null;
  return (
    <Notice tone="info" title="SodaPop approves shares only in a verified stable">
      {stable.verificationStatus === "pending"
        ? "SodaPop is still confirming who runs the stable and checking its licence. You can write and send the terms meanwhile; they are approved once that is done."
        : "The stable has not been verified yet. Check that its licence details are filled in on the stable office page. You can write and send the terms meanwhile."}
    </Notice>
  );
}

/** The stable's part of each horse and its record: what a share would be a share of. */
function WhatAShareHolds({ data, unitsTotal }: { data: ManageStableSharesDto; unitsTotal: number | null }) {
  return (
    <Panel
      title="What a share would hold today"
      intro="The stable's part of each horse it has racing or on sale on SodaPop, and its record across every horse it has run here. Members see the same before they reserve."
    >
      <StableHorsesTable horses={data.horses} fundUnitsTotal={unitsTotal || 1} />
      <StableRecordFacts record={data.record} className="mt-8" />
    </Panel>
  );
}

/** The form beside the slip it makes. */
function TermsEditor({ form, actions }: { form: FundForm; actions: ReactNode }) {
  return (
    <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,25rem)]">
      <form onSubmit={(event) => event.preventDefault()} noValidate aria-label="The terms">
        <FundFields form={form} />
        {form.save.error ? (
          <ErrorNotice error={form.save.error} className="mt-6" />
        ) : (
          Object.keys(form.shown).length > 0 && (
            <Notice tone="danger" className="mt-6">
              Some of the terms need another look. Put right the fields marked above, then save again.
            </Notice>
          )
        )}
        <div className="mt-6 flex flex-wrap gap-3">{actions}</div>
      </form>
      <div className="lg:sticky lg:top-24">
        <FundPreview values={form.values} />
      </div>
    </div>
  );
}

/** No offering yet: what shares in a stable are, what they would hold, and the terms to write. */
export function NewOffering({ data, notify }: { data: ManageStableSharesDto; notify: (message: string) => void }) {
  const form = useFundForm(EMPTY_FUND, (input: StableFundInput) => api.post<{ id: string }>(`/manage/stables/${data.stable.id}/shares`, input));

  return (
    <div className="space-y-12">
      <Panel title="Offer shares in the stable" intro={`Members can own part of ${data.stable.name} itself, not only part of one horse.`}>
        <HowItWorks stableName={data.stable.name} />
      </Panel>
      <VerificationNote stable={data.stable} />
      <WhatAShareHolds data={data} unitsTotal={form.values.unitsTotal} />
      <Panel
        title="Write the terms"
        intro="Save them as a draft first. Nothing is offered to anyone until SodaPop has approved the terms and you have sent the invitation link."
      >
        <TermsEditor
          form={form}
          actions={
            <Button
              busy={form.save.isPending}
              onClick={() => form.submit(() => notify("The terms are saved as a draft. Send them to SodaPop for review when they are ready."))}
            >
              Save the draft
            </Button>
          }
        />
      </Panel>
    </div>
  );
}

/** A draft, or terms SodaPop sent back: edit them, then send them for review. */
export function DraftOffering({ data, office, notify }: FundSectionProps) {
  const { fund, reviewNotes } = office;
  const saved = valuesFrom(fund.terms);
  const form = useFundForm(saved, (input: StableFundInput) => api.put(`/manage/stable-shares/${fund.id}`, input));
  const [sending, setSending] = useState(false);
  const send = useSave((_: void) => api.post(`/manage/stable-shares/${fund.id}/submit`));

  const dirty = !sameTerms(form.values, saved);
  const lapsed = fund.terms.closesOn !== null && fund.terms.closesOn < todayIso();
  const sendBlock = dirty
    ? "Save your changes first, so SodaPop sees them."
    : lapsed
      ? `The closing date, ${formatDate(fund.terms.closesOn)}, has passed. Pick a new one and save it first.`
      : null;

  const closeSending = () => {
    setSending(false);
    send.reset();
  };

  return (
    <div className="space-y-12">
      {fund.status === "changes_requested" && (
        <Notice tone="warning" title="SodaPop asked for changes">
          {reviewNotes ? (
            <p className="whitespace-pre-line">{reviewNotes}</p>
          ) : (
            <p>Look over the terms, change what needs changing, and send them again.</p>
          )}
        </Notice>
      )}
      <VerificationNote stable={data.stable} />

      <Panel title="The terms" intro="You can change them until you send them to SodaPop. Members see them only once SodaPop has approved them.">
        <TermsEditor
          form={form}
          actions={
            <>
              <Button
                busy={form.save.isPending}
                disabled={!dirty}
                onClick={() => form.submit(() => notify("Your changes to the terms are saved."))}
              >
                Save the changes
              </Button>
              {dirty && (
                <Button variant="secondary" onClick={() => form.reset(saved)} disabled={form.save.isPending}>
                  Undo the changes
                </Button>
              )}
            </>
          }
        />
      </Panel>

      <section className="sheet p-5 sm:p-6" aria-labelledby="send-for-review">
        <h2 id="send-for-review" className="text-xl font-semibold">
          When the terms are ready
        </h2>
        <p className="mt-1.5 max-w-2xl leading-relaxed text-ink-soft">
          SodaPop checks the terms and chooses how the shares may be offered. While it does, the terms cannot be changed. If it asks for
          changes, they come back here for you to edit and send again.
        </p>
        {sendBlock && <p className="mt-3 text-sm font-medium text-cherry-deep">{sendBlock}</p>}
        <Button className="mt-4" disabled={sendBlock !== null} onClick={() => setSending(true)}>
          Send to SodaPop for review
        </Button>
      </section>

      <WhatAShareHolds data={data} unitsTotal={fund.terms.unitsTotal} />
      <WithdrawFund office={office} notify={notify} />

      <ConfirmDialog
        open={sending}
        onClose={closeSending}
        title="Send the terms to SodaPop?"
        confirmLabel="Send for review"
        busy={send.isPending}
        error={send.error}
        onConfirm={() =>
          send.mutate(undefined, {
            onSuccess: () => {
              setSending(false);
              notify("The terms are with SodaPop for review.");
            },
          })
        }
      >
        <HoldOpen saving={send.isPending} />
        <p>
          SodaPop reviews the terms and chooses how the shares may be offered. It may also set a lower limit on how many shares one member
          may hold.
        </p>
        <p>While SodaPop reviews them, the terms cannot be changed. If it asks for changes, you can edit them and send them again.</p>
        <p>Nothing is offered to anyone until SodaPop approves the terms and you send the invitation link.</p>
      </ConfirmDialog>
    </div>
  );
}

/** With SodaPop: the terms as sent, read only. */
export function ReviewingOffering({ data, office, notify }: FundSectionProps) {
  const { fund } = office;
  return (
    <div className="space-y-12">
      <Notice tone="info" title="SodaPop is reviewing the terms">
        SodaPop is checking them and choosing how the shares may be offered. They cannot be changed while it does. This page shows the outcome:
        either the shares open for reservations and you get the invitation link, or SodaPop says what needs to change.
      </Notice>
      <VerificationNote stable={data.stable} />

      <Panel title="The terms, as sent">
        <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
          <TermsSlip terms={fund.terms} subtitle="Members see these once SodaPop approves them" />
          <TermsText priceBasis={fund.terms.priceBasis} useOfMoney={fund.terms.useOfMoney} riskNotes={fund.terms.riskNotes} />
        </div>
      </Panel>

      <WhatAShareHolds data={data} unitsTotal={fund.terms.unitsTotal} />
      <WithdrawFund office={office} notify={notify} />
    </div>
  );
}
