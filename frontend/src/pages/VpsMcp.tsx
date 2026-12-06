import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { Ban, Copy, KeyRound, RefreshCw, ServerCog, ShieldCheck, Trash2, TriangleAlert, X } from "lucide-react";
import { api, qs } from "../lib/api";
import { agentColor } from "./Agents";
import SecretsSection from "./VpsSecrets";
import { Cascade, CountUp, rise } from "../components/motion";
import { bytes, errorText, timeAgo, useDialog, useToast } from "../components/ui";

interface Pairing { active: boolean; code: string | null; expires_at: string | null; failures: number; used_at: string | null; created_at: string | null }
interface Overview {
  mcp: { status: string; version?: string; service: string; since: string; url: string };
  system: { load: number[]; cpus: number; mem_total: number; mem_available: number; disk_total: number; disk_free: number; uptime_s: number };
  day: { requests: number; tool_calls: number; tool_errors: number; auth_failures: number; median_ms: number | null; p95_ms: number | null; per_hour: number[] };
  pairing: Pairing;
}
interface Agent {
  id: string; kind: "pairing" | "oauth"; name: string; display: string; created: string | null; blocked: boolean; blocked_at: string | null;
  calls_24h: number; calls_7d: number; errors_24h: number; median_ms: number | null; last_seen: string | null; last_ip: string | null;
  top_tools: [string, number][]; shared_usage?: boolean;
}
interface Call { ts: string; client: string; display: string; tool: string; args: Record<string, string>; ok: boolean; error?: string | null; ms?: number | null }
interface Job { id: string; command: string | null; status: string; exit_code: number | null; started: string | null; seconds: number; bytes: number }
interface Preview { name: string; port: number; url: string; created: string | null }

const BASE = "/api/vps-mcp";
const isLive = (iso?: string | null) => !!iso && Date.now() - Date.parse(iso) < 10 * 60_000;
const ms = (v?: number | null) => (v == null ? "–" : v < 1000 ? `${v} ms` : `${(v / 1000).toFixed(1)} s`);
const argText = (a: Record<string, string>) => a.command ?? a.path ?? a.url ?? a.query ?? a.job_id ?? a.service ?? a.name ?? "";

export default function VpsMcpPage() {
  const overview = useQuery({ queryKey: ["vps-mcp", "overview"], queryFn: () => api.get<Overview>(`${BASE}/overview`), refetchInterval: 10_000 });
  const agents = useQuery({ queryKey: ["vps-mcp", "agents"], queryFn: () => api.get<Agent[]>(`${BASE}/agents`), refetchInterval: 15_000 });
  const [filter, setFilter] = useState<string>("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const calls = useQuery({
    queryKey: ["vps-mcp", "activity", filter, errorsOnly],
    queryFn: () => api.get<Call[]>(`${BASE}/activity${qs({ limit: 80, client: filter, errors: errorsOnly ? 1 : undefined })}`),
    refetchInterval: 10_000,
  });
  const jobs = useQuery({ queryKey: ["vps-mcp", "jobs"], queryFn: () => api.get<Job[]>(`${BASE}/jobs`), refetchInterval: 15_000 });
  const previews = useQuery({ queryKey: ["vps-mcp", "previews"], queryFn: () => api.get<Preview[]>(`${BASE}/previews`), refetchInterval: 30_000 });
  const refused = useQuery({ queryKey: ["vps-mcp", "refused"], queryFn: () => api.get<{ ts: string; ip: string }[]>(`${BASE}/refused`), refetchInterval: 30_000 });

  const o = overview.data;
  const up = o?.mcp.status === "ok";
  const active = (agents.data ?? []).filter((a) => !a.blocked);
  const blocked = (agents.data ?? []).filter((a) => a.blocked);
  const names = useMemo(() => [...new Map((agents.data ?? []).map((a) => [a.name, a.display])).entries()], [agents.data]);

  if (overview.isError) {
    return <div className="page"><div className="agents"><div className="tile agents-empty">
      <h2>Admin service unreachable</h2>
      <p className="muted">{errorText(overview.error)}. The MCP itself is separate and keeps running.</p>
    </div></div></div>;
  }

  return (
    <div className="page">
      <div className="agents">
        <header className="mem-head">
          <div>
            <h1 className="title">VPS MCP</h1>
            <p className="muted" style={{ margin: 0 }}>Root access to the Brainbox VPS: who is connected, what they ran, and the code that lets a new agent in.</p>
          </div>
          <div className={`vm-status ${o ? (up ? "up" : "down") : ""}`}>
            <span className="vm-dot" />
            {o ? (up ? <>Online · v{o.mcp.version}</> : <>Down · {o.mcp.service}</>) : "Checking…"}
          </div>
        </header>

        <div className="vm-top">
          <PairingTile p={o?.pairing} url={o?.mcp.url} />
          <section className="tile vm-day">
            <div className="tile-head"><h2>Last 24 hours</h2><span className="small muted">{o ? `up since ${o.mcp.since.replace(/^\w+ /, "")}` : ""}</span></div>
            <div className="week" style={{ borderTop: 0, paddingTop: 6 }}>
              <div><CountUp value={o?.day.tool_calls ?? 0} className="num" /><span>tool calls</span></div>
              <div><CountUp value={o?.day.requests ?? 0} className="num" /><span>requests</span></div>
              <div><span className={`num ${o?.day.tool_errors ? "vm-bad" : ""}`}>{o?.day.tool_errors ?? 0}</span><span>tool errors</span></div>
              <div><span className="num">{ms(o?.day.median_ms)}</span><span>median reply</span></div>
            </div>
            <Bars data={o?.day.per_hour ?? []} />
            <div className="row wrap small muted" style={{ marginTop: 10 }}>
              {o && <>
                <span className="chip">Load {o.system.load[0]} / {o.system.cpus} CPUs</span>
                <span className="chip">RAM {bytes(o.system.mem_total - o.system.mem_available)} of {bytes(o.system.mem_total)}</span>
                <span className="chip">Disk {bytes(o.system.disk_free)} free</span>
                {o.day.auth_failures > 0 && <span className="chip warn">{o.day.auth_failures} refused requests</span>}
                {o.day.p95_ms != null && <span className="chip">p95 {ms(o.day.p95_ms)}</span>}
              </>}
            </div>
          </section>
        </div>

        <SecretsSection />

        <div className="tile-head" style={{ margin: "26px 4px 12px" }}><h2>Connected agents</h2><span className="small muted">{active.length} allowed · {blocked.length} blocked</span></div>
        {agents.isLoading ? <div className="empty">Loading…</div> : (
          <Cascade className="agent-grid">
            {[...active, ...blocked].map((a) => <AgentTile key={a.id} a={a} onFilter={() => setFilter(a.name)} />)}
          </Cascade>
        )}

        <div className="agents-lower">
          <section className="tile">
            <div className="tile-head">
              <h2>What agents ran</h2>
              <div className="row">
                <select className="input vm-select" value={filter} onChange={(e) => setFilter(e.target.value)}>
                  <option value="">All agents</option>
                  {names.map(([n, d]) => <option key={n} value={n}>{d}</option>)}
                </select>
                <button className={`btn sm ${errorsOnly ? "primary" : "ghost"}`} onClick={() => setErrorsOnly((v) => !v)}>Errors</button>
              </div>
            </div>
            {calls.data?.length === 0 ? <p className="muted">Nothing here yet.</p> : (
              <ol className="vm-calls">
                {(calls.data ?? []).map((c, i) => (
                  <li key={i} className={c.ok ? "" : "fail"}>
                    <span className="tl-dot" style={{ background: c.ok ? agentColor(c.client ?? "") : "var(--bad)" }} />
                    <div className="grow">
                      <div className="row small"><b>{c.display}</b><code className="chip">{c.tool}</code><span className="muted grow">{timeAgo(c.ts)}</span><span className="muted">{ms(c.ms)}</span></div>
                      {argText(c.args) && <code className="vm-arg">{argText(c.args)}</code>}
                      {c.error && <div className="small vm-bad">{c.error}</div>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <div className="stack" style={{ gap: 14 }}>
            <section className="tile">
              <div className="tile-head"><h2>Recent jobs</h2><span className="small muted">long commands run as jobs</span></div>
              <div className="vm-list">
                {(jobs.data ?? []).slice(0, 12).map((j) => (
                  <div key={j.id} className="vm-job">
                    <span className={`chip ${j.status === "done" ? (j.exit_code === 0 ? "good" : "bad") : "warn"}`}>
                      {j.status === "done" ? `exit ${j.exit_code}` : j.status === "timed out" ? "timed out" : "running"}
                    </span>
                    <code className="grow">{j.command ?? j.id}</code>
                    <span className="small muted">{j.seconds}s</span>
                  </div>
                ))}
                {jobs.data?.length === 0 && <p className="muted small">No jobs yet.</p>}
              </div>
            </section>

            <section className="tile">
              <div className="tile-head"><h2>Live previews</h2></div>
              {(previews.data ?? []).length === 0 ? <p className="muted small" style={{ margin: 0 }}>None. Agents create them with <code>vps_preview</code>.</p> :
                (previews.data ?? []).map((p) => (
                  <div key={p.name} className="row small" style={{ padding: "4px 0" }}><a href={p.url} target="_blank" rel="noreferrer" className="grow">{p.url}</a><span className="chip">:{p.port}</span></div>
                ))}
            </section>

            <section className="tile">
              <div className="tile-head"><h2>Refused requests</h2><span className="small muted">blocked agents, old tokens, strangers</span></div>
              {(refused.data ?? []).length === 0 ? <p className="muted small" style={{ margin: 0 }}>None recently.</p> : (
                <div className="vm-list">
                  {(refused.data ?? []).slice(0, 8).map((r, i) => <div key={i} className="row small"><Ban size={14} className="vm-bad" /><code className="grow">{r.ip}</code><span className="muted">{timeAgo(r.ts)}</span></div>)}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

function PairingTile({ p, url }: { p?: Pairing; url?: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [minutes, setMinutes] = useState(30);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!p?.active || !p.expires_at) { setLeft(0); return; }
    const tick = () => setLeft(Math.max(0, Math.round((Date.parse(p.expires_at!) - Date.now()) / 1000)));
    tick(); const t = setInterval(tick, 1000); return () => clearInterval(t);
  }, [p?.active, p?.expires_at]);
  const copy = (v: string) => navigator.clipboard.writeText(v).then(() => toast("Copied"), () => toast("Copy failed", { kind: "error" }));
  const refresh = () => qc.invalidateQueries({ queryKey: ["vps-mcp", "overview"] });
  const make = async () => {
    try { await api.post(`${BASE}/pairing`, { minutes }); refresh(); toast("New pairing code ready"); } catch (e) { toast(errorText(e), { kind: "error" }); }
  };
  const cancel = async () => {
    try { await api.post(`${BASE}/pairing/cancel`); refresh(); toast("Pairing code cancelled"); } catch (e) { toast(errorText(e), { kind: "error" }); }
  };
  const live = p?.active && left > 0;
  return (
    <section className="tile vm-pair">
      <div className="tile-head"><h2><KeyRound size={15} style={{ verticalAlign: -2, marginRight: 6 }} />Pairing code</h2>
        {live && <button className="btn ghost sm icon" title="Cancel this code" onClick={cancel}><X /></button>}</div>
      <AnimatePresence mode="wait">
        {live ? (
          <motion.div key={p!.code} variants={rise} initial="hidden" animate="show" exit={{ opacity: 0, y: -8 }}>
            <button className="vm-code" title="Copy" onClick={() => copy(p!.code!)}>{p!.code!.slice(0, 3)}<span>{p!.code!.slice(3)}</span></button>
            <div className="small muted">Single use · expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}{p!.failures ? ` · ${p!.failures} wrong tries` : ""}</div>
          </motion.div>
        ) : (
          <motion.div key="none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <p className="muted" style={{ margin: "6px 0 12px" }}>No active code. {p?.used_at ? `Last one was used ${timeAgo(p.used_at)}.` : ""} Make one when an agent asks for it during connect.</p>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="row" style={{ marginTop: 12 }}>
        <div className="seg">
          {[15, 30, 120].map((m) => <button key={m} className={minutes === m ? "on" : ""} onClick={() => setMinutes(m)}>{m < 60 ? `${m} min` : `${m / 60} h`}</button>)}
        </div>
        <button className="btn primary" onClick={make}><RefreshCw />{live ? "Replace code" : "New code"}</button>
      </div>
      {url && <div className="copy-row"><code>{url}</code><button className="btn sm" onClick={() => copy(url)}><Copy />Copy</button></div>}
    </section>
  );
}

function AgentTile({ a, onFilter }: { a: Agent; onFilter: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm } = useDialog();
  const color = agentColor(a.name);
  const live = isLive(a.last_seen);
  const act = async (action: "block" | "unblock" | "delete") => {
    if (action === "block" && !(await confirm(`Block ${a.display}?`, { body: "Its next call is refused. You can unblock it here any time; nothing else changes.", danger: true, confirm: "Block" }))) return;
    if (action === "delete" && !(await confirm(`Delete ${a.display}'s access?`, { body: "The token is erased for good. To come back it must pair again with a new code.", danger: true, confirm: "Delete" }))) return;
    try {
      await api.post(`${BASE}/agents/${encodeURIComponent(a.id)}/${action}`);
      qc.invalidateQueries({ queryKey: ["vps-mcp"] });
      toast(action === "block" ? `${a.display} blocked` : action === "unblock" ? `${a.display} allowed again` : `${a.display} deleted`);
    } catch (e) { toast(errorText(e), { kind: "error" }); }
  };
  return (
    <motion.article variants={rise} layout className={`tile agent-card ${a.blocked ? "paused" : ""}`} style={{ ["--agent" as string]: color }}>
      <div className="agent-top">
        <div className="avatar" aria-hidden>{a.display.slice(0, 1).toUpperCase()}{live && !a.blocked && <span className="live" />}</div>
        <div className="grow">
          <h2 className="agent-name">{a.display}</h2>
          <div className="small muted">
            {a.kind === "oauth" ? "OAuth" : "Paired token"} · {a.blocked ? `blocked ${timeAgo(a.blocked_at) || ""}` : live ? "active now" : a.last_seen ? `seen ${timeAgo(a.last_seen)}` : "not used yet"}
            {a.last_ip && <> · <code>{a.last_ip}</code></>}
          </div>
        </div>
        <button className={`switch ${a.blocked ? "" : "on"}`} role="switch" aria-checked={!a.blocked} title={a.blocked ? "Unblock" : "Block"}
          onClick={() => act(a.blocked ? "unblock" : "block")}><motion.span layout transition={{ type: "spring", stiffness: 600, damping: 32 }} /></button>
      </div>
      <div className="week">
        <div><CountUp value={a.calls_24h} className="num" /><span>calls today</span></div>
        <div><CountUp value={a.calls_7d} className="num" /><span>this week</span></div>
        <div><span className={`num ${a.errors_24h ? "vm-bad" : ""}`}>{a.errors_24h}</span><span>errors</span></div>
        <div><span className="num">{ms(a.median_ms)}</span><span>median</span></div>
      </div>
      {a.top_tools.length > 0 && <div className="row wrap">{a.top_tools.map(([t, n]) => <span key={t} className="chip"><code>{t}</code><b>{n}</b></span>)}</div>}
      <div className={`habit ${a.blocked ? "warn" : "good"}`}>
        {a.blocked ? <><TriangleAlert size={15} />Blocked. Every call it makes is refused.</> : <><ShieldCheck size={15} />Full root access{a.shared_usage ? " · shares a name with a newer token" : ""}</>}
      </div>
      <div className="agent-foot">
        <button className="btn sm ghost" onClick={onFilter}><ServerCog />What it ran</button>
        <span className="grow" />
        <span className="small muted" title={a.name} style={{ maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>since {timeAgo(a.created)}</span>
        <button className="btn sm ghost icon" title="Delete access" onClick={() => act("delete")}><Trash2 /></button>
      </div>
    </motion.article>
  );
}

function Bars({ data }: { data: number[] }) {
  const max = Math.max(1, ...data);
  return (
    <div className="vm-bars" aria-label="Requests per hour, last 24 hours">
      {data.map((v, i) => (
        <motion.span key={i} title={`${v} requests, ${23 - i}h ago`} initial={{ scaleY: 0 }} animate={{ scaleY: 1 }}
          transition={{ delay: i * 0.015, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          style={{ height: `${Math.max(4, (v / max) * 100)}%`, opacity: v ? 1 : 0.25 }} />
      ))}
    </div>
  );
}
