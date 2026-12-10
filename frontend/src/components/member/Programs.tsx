/**
 * The account page's section on assistants and programs: how to connect
 * Claude, the keys the member has made and the apps they have connected. A
 * new key is shown once; SodaPop keeps only a hash of it.
 */

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, Copy, KeyRound, PlugZap } from "lucide-react";
import { apiKeyInputSchema, type ApiKeyDto, type ApiKeyScope, type ConnectedAppDto, type NewApiKeyDto, type ProgramAccessDto } from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { ConfirmDialog } from "../manage/shared.tsx";
import { Badge, Button, Checkbox, ErrorNotice, Notice, Spinner, TextField } from "../ui.tsx";
import { check, MARK_PROBLEMS, useFormErrors } from "./forms.ts";

/** Copy text, or select it for copying by hand where the browser will not. */
function CopyButton({ text, label, target }: { text: string; label: string; target?: () => HTMLElement | null }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      const element = target?.();
      if (element instanceof HTMLInputElement) element.select();
      else if (element) window.getSelection()?.selectAllChildren(element);
    }
  };
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => void copy()}>
        {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        {copied ? "Copied" : label}
      </Button>
      <span className="sr-only" aria-live="polite">
        {copied ? "Copied." : ""}
      </span>
    </>
  );
}

function CopyField({ id, label, value }: { id: string; label: string; value: string }) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        id={id}
        ref={field}
        readOnly
        value={value}
        onFocus={(event) => event.currentTarget.select()}
        className="figure min-w-0 flex-1 basis-64 rounded-md border border-rule bg-paper px-3 py-2 text-sm text-ink"
      />
      <CopyButton text={value} label="Copy" target={() => field.current} />
    </div>
  );
}

/** A command to paste into a terminal. It wraps rather than scrolling, so all of it shows on a phone. */
function Command({ text, label }: { text: string; label: string }) {
  const code = useRef<HTMLElement>(null);
  return (
    <div className="mt-2 rounded-md border border-rule bg-paper px-3 py-2.5">
      <code ref={code} className="figure block text-sm leading-relaxed break-words whitespace-pre-wrap text-ink">
        {text}
      </code>
      <div className="mt-2">
        <CopyButton text={text} label={label} target={() => code.current} />
      </div>
    </div>
  );
}

function claudeCodeCommand(url: string, key: string): string {
  return `claude mcp add --transport http sodapop ${url} --header "Authorization: Bearer ${key}"`;
}

function ScopeBadge({ scopes }: { scopes: ApiKeyScope[] }) {
  return scopes.includes("trade") ? <Badge tone="gold">Reads and trades</Badge> : <Badge>Reads only</Badge>;
}

function lastUsed(at: string | null): string {
  return at ? `last used ${formatDateTime(at)}` : "not used yet";
}

function Subheading({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <h3 className="mt-7 flex items-center gap-2 border-t border-rule pt-5 text-lg font-semibold">
      {icon}
      {children}
    </h3>
  );
}

// --- keys -----------------------------------------------------------------------------------

function NewKeyForm({ url }: { url: string }) {
  const make = useSave((input: { name: string; trade: boolean }) => api.post<NewApiKeyDto>("/account/api-keys", input));
  const [name, setName] = useState("");
  const [trade, setTrade] = useState(false);
  const [made, setMade] = useState<NewApiKeyDto | null>(null);
  const { form, errors, begin, touch } = useFormErrors(make.error);

  function submit(event: FormEvent) {
    event.preventDefault();
    const checked = check(apiKeyInputSchema, { name: name.trim(), trade });
    begin(checked.ok ? {} : checked.fields);
    if (!checked.ok) return;
    make.mutate(checked.data, {
      onSuccess: (result) => {
        setMade(result);
        setName("");
        setTrade(false);
      },
    });
  }

  return (
    <div className="mt-4">
      {made && (
        <Notice tone="success" title={`Your new key, “${made.key.name}”`} className="mb-5">
          <p>
            Copy it now. SodaPop keeps only a scrambled copy, so it cannot be shown again. Keep it as you would a password: anyone
            holding it can {made.key.scopes.includes("trade") ? "see your shares and place orders" : "see your shares"} as you.
          </p>
          <div className="mt-3">
            <CopyField id="new-api-key" label="Your new key" value={made.secret} />
          </div>
          <p className="mt-3 text-ink">To add SodaPop to Claude Code with it, run:</p>
          <Command text={claudeCodeCommand(url, made.secret)} label="Copy the command" />
          <div className="mt-3">
            <Button size="sm" variant="ghost" onClick={() => setMade(null)}>
              I have copied it
            </Button>
          </div>
        </Notice>
      )}
      <form ref={form} onSubmit={submit} noValidate className={`grid max-w-xl gap-4 ${MARK_PROBLEMS}`}>
        <TextField
          label="A name for the key"
          name="key-name"
          maxLength={60}
          value={name}
          error={errors.name}
          hint="Say where you will use it, such as “Claude Code on my laptop”, so you can tell your keys apart."
          onChange={(value) => {
            setName(value);
            touch("name");
          }}
        />
        <Checkbox checked={trade} onChange={setTrade}>
          Let it place and cancel orders for me, as well as see my shares and orders
        </Checkbox>
        {make.error && !errors.name ? <ErrorNotice error={make.error} /> : null}
        <div>
          <Button type="submit" busy={make.isPending}>
            Make a key
          </Button>
        </div>
      </form>
    </div>
  );
}

function KeyList({ keys }: { keys: ApiKeyDto[] }) {
  const [revoking, setRevoking] = useState<ApiKeyDto | null>(null);
  const revoke = useSave((id: string) => api.post(`/account/api-keys/${id}/revoke`, {}));
  if (keys.length === 0) return <p className="mt-3 text-sm text-ink-soft">You have not made a key.</p>;
  return (
    <>
      <ul className="mt-3">
        {keys.map((key) => (
          <li key={key.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-dashed border-rule py-3 first:border-t-0">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 font-semibold">
                {key.name} <ScopeBadge scopes={key.scopes} />
              </p>
              <p className="mt-0.5 text-sm text-ink-soft">
                <span className="figure">{key.prefix}…</span> · made {formatDate(key.createdAt)} · {lastUsed(key.lastUsedAt)}
              </p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => setRevoking(key)}>
              Revoke
            </Button>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={revoking !== null}
        onClose={() => {
          setRevoking(null);
          revoke.reset();
        }}
        title={`Revoke “${revoking?.name ?? ""}”?`}
        confirmLabel="Revoke the key"
        danger
        busy={revoke.isPending}
        error={revoke.error}
        onConfirm={() => revoking && revoke.mutate(revoking.id, { onSuccess: () => setRevoking(null) })}
      >
        <p>Anything using this key stops working straight away. This cannot be undone: make a new key if you need one again.</p>
      </ConfirmDialog>
    </>
  );
}

// --- connected apps -------------------------------------------------------------------------

function AppList({ apps }: { apps: ConnectedAppDto[] }) {
  const [leaving, setLeaving] = useState<ConnectedAppDto | null>(null);
  const disconnect = useSave((id: string) => api.post(`/account/apps/${id}/disconnect`, {}));
  if (apps.length === 0) return <p className="mt-3 text-sm text-ink-soft">No app is connected.</p>;
  return (
    <>
      <ul className="mt-3">
        {apps.map((app) => (
          <li key={app.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-dashed border-rule py-3 first:border-t-0">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 font-semibold">
                {app.name} <ScopeBadge scopes={app.scopes} />
              </p>
              <p className="mt-0.5 text-sm text-ink-soft">
                Returns to <span className="font-semibold text-ink">{app.sites.join(", ")}</span> · connected {formatDate(app.connectedAt)} ·{" "}
                {lastUsed(app.lastUsedAt)}
              </p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => setLeaving(app)}>
              Disconnect
            </Button>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={leaving !== null}
        onClose={() => {
          setLeaving(null);
          disconnect.reset();
        }}
        title={`Disconnect “${leaving?.name ?? ""}”?`}
        confirmLabel="Disconnect"
        danger
        busy={disconnect.isPending}
        error={disconnect.error}
        onConfirm={() => leaving && disconnect.mutate(leaving.id, { onSuccess: () => setLeaving(null) })}
      >
        <p>It loses access to your account straight away. To use it again, connect it from the app, and approve it here once more.</p>
      </ConfirmDialog>
    </>
  );
}

// --- the section ----------------------------------------------------------------------------

export function Programs({ practiceMarket }: { practiceMarket: boolean }) {
  const access = useQuery({ queryKey: ["account", "programs"], queryFn: () => api.get<ProgramAccessDto>("/account/programs") });

  return (
    <div className="mt-3 text-sm leading-relaxed text-ink-soft">
      <p className="max-w-prose">
        Let an AI assistant such as Claude see your shares and orders and, if you allow it, place and cancel orders for you. It
        signs in as you, can do only what you allow here, and you can cut it off at any time.
      </p>
      {practiceMarket ? (
        <Notice className="mt-4 max-w-prose">
          Orders go to the practice market on this demonstration site: sample accounts, no money and no real shares.
        </Notice>
      ) : (
        <Notice className="mt-4 max-w-prose">Shares do not trade on this site, so assistants can read, and any order is refused.</Notice>
      )}

      {access.isPending && (
        <div className="mt-5">
          <Spinner label="Loading your keys and apps" />
        </div>
      )}
      <ErrorNotice error={access.error} className="mt-5" />
      {access.data && (
        <>
          <Subheading icon={<PlugZap className="size-5 text-turf" aria-hidden />}>Claude on the web, on your desktop or phone</Subheading>
          <ol className="mt-2 max-w-prose list-decimal space-y-2 pl-5">
            <li>In Claude, open Settings, then Connectors, and add a custom connector.</li>
            <li>
              Give it this address:
              <div className="mt-2">
                <CopyField id="member-mcp-url" label="Address for Claude" value={access.data.memberMcpUrl} />
              </div>
            </li>
            <li>Claude sends you here to approve it. You choose then whether it may trade, and it appears below.</li>
          </ol>

          <Subheading icon={<KeyRound className="size-5 text-turf" aria-hidden />}>Claude Code, or a program of your own</Subheading>
          <p className="mt-2 max-w-prose">
            Make a key below, then add SodaPop to Claude Code with it. Any program that speaks MCP can use the same address and key.
          </p>
          <Command text={claudeCodeCommand(access.data.memberMcpUrl, "YOUR_KEY")} label="Copy the command" />

          <h4 className="mt-6 font-semibold text-ink">Your keys</h4>
          <KeyList keys={access.data.keys} />
          <NewKeyForm url={access.data.memberMcpUrl} />

          <h4 className="mt-7 font-semibold text-ink">Connected apps</h4>
          <AppList apps={access.data.apps} />

          <p className="mt-6 border-t border-dashed border-rule pt-4">
            An assistant that only needs the public list of horses can use{" "}
            <span className="figure break-all text-ink">{access.data.publicMcpUrl}</span>, which needs no sign-in.
          </p>
        </>
      )}
    </div>
  );
}
