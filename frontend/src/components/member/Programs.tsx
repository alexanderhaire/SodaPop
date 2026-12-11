/**
 * The account settings' section on the API and assistants: the keys the
 * member has made, the addresses of the trading API, the market data API and
 * the MCP servers with a line to copy for each, and the apps the member has
 * connected. A new key is shown once; SodaPop keeps only a hash of it.
 */

import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, CandlestickChart, KeyRound, PlugZap, TerminalSquare } from "lucide-react";
import { Link } from "react-router";
import { apiKeyInputSchema, type ApiKeyDto, type ApiKeyScope, type ConnectedAppDto, type NewApiKeyDto, type ProgramAccessDto } from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import { claudeCodeCommand, originOf, programAddresses, type ProgramAddresses } from "../../lib/programs.ts";
import { useSave } from "../../lib/session.tsx";
import { Command, CopyField } from "../copy.tsx";
import { ConfirmDialog } from "../manage/shared.tsx";
import { Badge, Button, Checkbox, ErrorNotice, Notice, Spinner, TextField } from "../ui.tsx";
import { check, MARK_PROBLEMS, useFormErrors } from "./forms.ts";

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

function NewKeyForm({ addresses }: { addresses: ProgramAddresses }) {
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
          <p className="mt-3 text-ink">To check it against the trading API, run:</p>
          <Command text={`curl ${addresses.tradeApi}/account -H "Authorization: Bearer ${made.secret}"`} label="Copy the command" />
          <p className="mt-3 text-ink">To add SodaPop to Claude Code with it, run:</p>
          <Command text={claudeCodeCommand(addresses.memberMcp, made.secret)} label="Copy the command" />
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

function GuideLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <p className="mt-3">
      <Link to={to} className="inline-flex items-center gap-1.5 font-semibold text-turf hover:underline">
        {children} <ArrowRight className="size-4" aria-hidden />
      </Link>
    </p>
  );
}

export function Programs({ practiceMarket }: { practiceMarket: boolean }) {
  const access = useQuery({ queryKey: ["account", "programs"], queryFn: () => api.get<ProgramAccessDto>("/account/programs") });
  // The addresses are on the site the server says it is, which is where a program outside this browser reaches it.
  const addresses = access.data ? { ...programAddresses(originOf(access.data.memberMcpUrl)), memberMcp: access.data.memberMcpUrl, publicMcp: access.data.publicMcpUrl } : null;

  return (
    <div className="mt-3 text-sm leading-relaxed text-ink-soft">
      <p className="max-w-prose">
        Connect a program of your own, or an AI assistant such as Claude, to the markets. It signs in as you, with a key or
        through an approval you give here, can do only what you allow, and you can cut it off at any time.
      </p>
      {practiceMarket ? (
        <Notice className="mt-4 max-w-prose">
          Orders go to the practice market on this demonstration site: sample accounts, no money and no real shares.
        </Notice>
      ) : (
        <Notice className="mt-4 max-w-prose">Shares do not trade on this site, so programs can read, and any order is refused.</Notice>
      )}

      {access.isPending && (
        <div className="mt-5">
          <Spinner label="Loading your keys and apps" />
        </div>
      )}
      <ErrorNotice error={access.error} className="mt-5" />
      {access.data && addresses && (
        <>
          <Subheading icon={<KeyRound className="size-5 text-turf" aria-hidden />}>Your keys</Subheading>
          <p className="mt-2 max-w-prose">
            A key signs a program in as you, for the trading API and for assistants that connect with a key. Give each program
            its own, so you can revoke one without stopping the others.
          </p>
          <KeyList keys={access.data.keys} />
          <NewKeyForm addresses={addresses} />

          <Subheading icon={<TerminalSquare className="size-5 text-turf" aria-hidden />}>Trading API</Subheading>
          <p className="mt-2 max-w-prose">
            For a program of your own: read your shares and orders, and place and cancel orders, with a key in each call. It
            takes a key only. An app you approved, listed under connected apps below, reaches your account through MCP.
          </p>
          <div className="mt-3 max-w-prose">
            <CopyField id="trade-api-url" label="Address of the trading API" value={addresses.tradeApi} />
          </div>
          <Command text={`curl ${addresses.tradeApi}/account -H "Authorization: Bearer YOUR_KEY"`} label="Copy the command" />
          <GuideLink to="/developers#trading">Every call of the trading API</GuideLink>

          <Subheading icon={<CandlestickChart className="size-5 text-turf" aria-hidden />}>Market data API</Subheading>
          <p className="mt-2 max-w-prose">
            Prices, the order book, the latest trades and candles for every market. It needs no key.
          </p>
          <div className="mt-3 max-w-prose">
            <CopyField id="data-api-url" label="Address of the market data API" value={addresses.dataApi} />
          </div>
          <Command text={`curl ${addresses.dataApi}/markets`} label="Copy the command" />
          <GuideLink to="/developers#market-data">Every call of the market data API</GuideLink>

          <Subheading icon={<PlugZap className="size-5 text-turf" aria-hidden />}>Claude and other assistants, through MCP</Subheading>
          <p className="mt-2 max-w-prose">
            An assistant connected here can read the markets, your shares and your orders and, if you allow it, place and
            cancel orders for you.
          </p>
          <h4 className="mt-4 font-semibold text-ink">Claude on the web, on your desktop or phone</h4>
          <ol className="mt-2 max-w-prose list-decimal space-y-2 pl-5">
            <li>In Claude, open Settings, then Connectors, and add a custom connector.</li>
            <li>
              Give it this address:
              <div className="mt-2">
                <CopyField id="member-mcp-url" label="Address for Claude" value={addresses.memberMcp} />
              </div>
            </li>
            <li>Claude sends you here to approve it. You choose then whether it may trade, and it appears below.</li>
          </ol>
          <h4 className="mt-5 font-semibold text-ink">Claude Code, or any program that speaks MCP</h4>
          <p className="mt-2 max-w-prose">Make a key above, then add SodaPop with it:</p>
          <Command text={claudeCodeCommand(addresses.memberMcp, "YOUR_KEY")} label="Copy the command" />
          <GuideLink to="/developers#mcp">Every tool an assistant gets</GuideLink>

          <h4 className="mt-6 font-semibold text-ink">Connected apps</h4>
          <AppList apps={access.data.apps} />

          <p className="mt-6 border-t border-dashed border-rule pt-4">
            An assistant that only needs the markets and the public list of horses can use{" "}
            <span className="figure break-all text-ink">{addresses.publicMcp}</span>, which needs no sign-in.
          </p>
        </>
      )}
    </div>
  );
}
