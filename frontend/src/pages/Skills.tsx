import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { BookMarked, Check, Copy, FileText, FolderInput, Library, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { renderMarkdown } from "../lib/markdown";
import { Cascade, rise } from "../components/motion";
import { errorText, Modal, timeAgo, useDialog, useToast } from "../components/ui";

interface LibSkill {
  slug: string; name: string; description: string; files: number; source: string | null;
  added_by: string | null; added_at: number | null; updated_by: string | null; updated_at: number | null;
}
interface Found {
  path: string; paths: string[]; name: string; description: string; agents: string[]; bundled: boolean;
  status: "new" | "differs" | "in_library"; slug: string | null;
}
interface SkillEvent { ts: string; action: string; skill: string; by: string; source?: string; imported?: string[] }
interface Overview { library: LibSkill[]; found: Found[]; events: SkillEvent[]; shared_to: { name: string; how: string }[] }
interface DetailResp { slug: string; name: string; description: string; content: string; path: string; source?: string; origin?: string; added_by?: string; updated_at?: number; files: { path: string; size: number }[] }

const BASE = "/api/vps-mcp/skills";
const KEY = ["vps-mcp", "skills"];
const ago = (t?: number | null) => (t ? timeAgo(new Date(t * 1000).toISOString()) : "");
const nice = (n?: string | null) => (!n ? "someone" : n.includes("claude.ai") ? "Claude" : n.toLowerCase().includes("chatgpt") ? "ChatGPT" : n);
const stripFm = (s: string) => (s.startsWith("---") ? s.slice((s.indexOf("\n---", 3) + 4) || 0).replace(/^\n+/, "") : s);
const VERB: Record<string, string> = { add: "added", replace: "updated", delete: "deleted", sync: "synced" };
const TEMPLATE = `---
name: my-skill
description: Use this skill when ... (say when an agent should reach for it)
---

# My skill

1. First step
2. Second step
`;

export default function SkillsPage() {
  const q = useQuery({ queryKey: KEY, queryFn: () => api.get<Overview>(BASE), refetchInterval: 30_000 });
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm } = useDialog();
  const [term, setTerm] = useState("");
  const [agent, setAgent] = useState("");
  const [builtins, setBuiltins] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const d = q.data;

  const match = (s: { name: string; description: string }) => !term || `${s.name} ${s.description}`.toLowerCase().includes(term.toLowerCase());
  const lib = useMemo(() => (d?.library ?? []).filter(match), [d, term]);
  const pending = useMemo(() => (d?.found ?? []).filter((f) => f.status !== "in_library" && (builtins || !f.bundled)), [d, builtins]);
  const agentCounts = useMemo(() => {
    const c: Record<string, number> = {};
    pending.forEach((f) => f.agents.forEach((a) => (c[a] = (c[a] ?? 0) + 1)));
    return Object.entries(c).sort((a, b) => b[1] - a[1]);
  }, [pending]);
  const shown = pending.filter((f) => match(f) && (!agent || f.agents.includes(agent)));
  const inLib = (d?.found ?? []).filter((f) => f.status === "in_library").length;
  const hiddenBuiltins = (d?.found ?? []).filter((f) => f.status !== "in_library" && f.bundled).length;

  const refresh = async () => {
    setBusy("sync");
    try {
      const r = await api.post<{ linked: string[]; imported: string[]; vault_written: string[] }>(`${BASE}/sync`);
      await qc.invalidateQueries({ queryKey: KEY });
      const n = r.linked.length + r.imported.length + r.vault_written.length;
      toast(n ? `Synced: ${n} change${n > 1 ? "s" : ""} shared with agents` : "Everything is already in sync");
    } catch (e) { toast(errorText(e), { kind: "error" }); }
    finally { setBusy(null); }
  };
  const importOne = async (f: Found) => {
    if (f.status === "differs" && !(await confirm(`Replace the library copy of ${f.slug}?`, {
      body: `The version from ${f.agents.join(", ")} becomes the shared one. The current library copy is kept as a backup.`, confirm: "Replace",
    }))) return;
    setBusy(f.path);
    try {
      const r = await api.post<{ skill: string; replaced: boolean }>(`${BASE}/import`, { path: f.path, replace: f.status === "differs" });
      await qc.invalidateQueries({ queryKey: KEY });
      toast(`${r.skill} ${r.replaced ? "updated" : "added"}. Every agent can use it now.`);
    } catch (e) { toast(errorText(e), { kind: "error" }); }
    finally { setBusy(null); }
  };

  return (
    <div className="page">
      <div className="agents">
        <header className="mem-head">
          <div>
            <h1 className="title">Skills</h1>
            <p className="muted" style={{ margin: 0 }}>One library for every agent. A skill added here, by an agent or by you, reaches all of them.</p>
          </div>
          <div className="row">
            <button className="btn" disabled={busy === "sync"} onClick={refresh}><RefreshCw className={busy === "sync" ? "spin" : ""} />Sync now</button>
            <button className="btn primary" onClick={() => setWriting(true)}><Plus />New skill</button>
          </div>
        </header>

        <div className="sk-shared">
          <span className="small muted">Shared with</span>
          {(d?.shared_to ?? []).map((s) => <span key={s.name} className="chip" title={s.how}><Check size={12} />{s.name}</span>)}
        </div>

        <label className="sk-search">
          <Search size={16} />
          <input className="input" value={term} placeholder="Search skills" onChange={(e) => setTerm(e.target.value)} />
        </label>

        <section className="tile">
          <div className="tile-head">
            <h2><Library size={15} style={{ verticalAlign: -2, marginRight: 6 }} />Library <span className="muted small">{d ? d.library.length : ""}</span></h2>
          </div>
          {q.isLoading ? <div className="muted small">Loading…</div> : lib.length === 0 ? (
            <p className="muted small">{term ? "No library skill matches." : "Empty. Add skills from the agents below, write one, or let an agent run `vps-skill add`."}</p>
          ) : (
            <Cascade className="sk-grid">
              {lib.map((s) => (
                <motion.button key={s.slug} variants={rise} className="sk-card" onClick={() => setOpen(s.slug)}>
                  <div className="sk-name"><BookMarked size={15} />{s.name}</div>
                  <div className="sk-desc">{s.description}</div>
                  <div className="small muted">
                    {s.source ? `from ${s.source}` : "library"}{s.files > 1 ? ` · ${s.files} files` : ""} · {nice(s.updated_by ?? s.added_by)} {ago(s.updated_at ?? s.added_at)}
                  </div>
                </motion.button>
              ))}
            </Cascade>
          )}
        </section>

        <section className="tile" style={{ marginTop: 14 }}>
          <div className="tile-head">
            <h2><FolderInput size={15} style={{ verticalAlign: -2, marginRight: 6 }} />Found on agents <span className="muted small">{pending.length}</span></h2>
            <label className="small muted row" style={{ gap: 6 }}>
              <input type="checkbox" checked={builtins} onChange={(e) => setBuiltins(e.target.checked)} />Hermes built-ins ({hiddenBuiltins})
            </label>
          </div>
          <p className="small muted" style={{ marginTop: 0 }}>Skills that live in one agent's own folder. Add one and every agent gets it. {inLib > 0 && `${inLib} already match the library.`}</p>
          <div className="sk-filters">
            <button className={`chip ${agent === "" ? "accent" : ""}`} onClick={() => setAgent("")}>All</button>
            {agentCounts.map(([a, n]) => <button key={a} className={`chip ${agent === a ? "accent" : ""}`} onClick={() => setAgent(agent === a ? "" : a)}>{a} {n}</button>)}
          </div>
          <div className="sk-found">
            <AnimatePresence initial={false}>
              {shown.slice(0, 200).map((f) => (
                <motion.div key={f.path} className="sk-row" layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }}>
                  <div className="grow">
                    <div className="row wrap" style={{ gap: 6 }}>
                      <b>{f.name}</b>
                      {f.status === "differs" && <span className="chip warn">different from library</span>}
                      {f.bundled && <span className="chip">built-in</span>}
                      {f.agents.map((a) => <span key={a} className="chip">{a}</span>)}
                    </div>
                    <div className="sk-desc small muted">{f.description}</div>
                    <code className="small muted sk-path">{f.path}{f.paths.length > 1 ? ` (+${f.paths.length - 1} identical)` : ""}</code>
                  </div>
                  <button className={`btn sm ${f.status === "new" ? "primary" : ""}`} disabled={!!busy} onClick={() => importOne(f)}>
                    {busy === f.path ? <RefreshCw className="spin" /> : <Plus />}{f.status === "new" ? "Add to library" : "Update library"}
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
            {shown.length === 0 && !q.isLoading && <p className="muted small">Nothing new here.</p>}
            {shown.length > 200 && <p className="muted small">Showing 200 of {shown.length}. Search or pick an agent to narrow it down.</p>}
          </div>
        </section>

        {(d?.events.length ?? 0) > 0 && (
          <details className="removed" style={{ marginTop: 14 }}>
            <summary>Skill activity</summary>
            {d!.events.slice(0, 40).map((e, i) => (
              <div key={i} className="small muted">
                {nice(e.by)} {VERB[e.action] ?? e.action} {e.skill === "*" ? (e.imported?.length ? `(imported ${e.imported.join(", ")})` : "the library") : <code>{e.skill}</code>}
                {e.source && e.action !== "sync" ? ` from ${e.source}` : ""} · {timeAgo(e.ts)}
              </div>
            ))}
          </details>
        )}
      </div>

      <AnimatePresence>
        {open && <SkillSheet slug={open} onClose={() => setOpen(null)} />}
        {writing && <WriteSheet onClose={() => setWriting(false)} />}
      </AnimatePresence>
    </div>
  );
}

function SkillSheet({ slug, onClose }: { slug: string; onClose: () => void }) {
  const q = useQuery({ queryKey: [...KEY, slug], queryFn: () => api.get<DetailResp>(`${BASE}/${slug}`) });
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm } = useDialog();
  const s = q.data;
  const html = useMemo(() => (s ? renderMarkdown(stripFm(s.content)) : ""), [s]);
  const del = async () => {
    if (!(await confirm(`Delete ${slug} from the library?`, {
      body: "Agents lose the shared copy on the next sync. Their own folders are not touched, and a backup is kept.", danger: true, confirm: "Delete",
    }))) return;
    try { await api.post(`${BASE}/${slug}/delete`); qc.invalidateQueries({ queryKey: KEY }); toast(`${slug} deleted`); onClose(); }
    catch (e) { toast(errorText(e), { kind: "error" }); }
  };
  const copy = (v: string) => navigator.clipboard.writeText(v).then(() => toast("Copied"), () => toast("Copy failed", { kind: "error" }));
  return (
    <Modal wide title={s?.name ?? slug} onClose={onClose} footer={
      <>
        <button className="btn danger" onClick={del}><Trash2 />Delete</button>
        <span className="grow" />
        <button className="btn" onClick={onClose}>Close</button>
      </>
    }>
      {!s ? <div className="muted small">Loading…</div> : (
        <div className="stack">
          <div className="small muted">
            {s.source ? `From ${s.source}` : "Library"}{s.added_by ? ` · added by ${nice(s.added_by)}` : ""}{s.updated_at ? ` · updated ${ago(s.updated_at)}` : ""}
          </div>
          <button className="sk-pathbtn" title="Copy path" onClick={() => copy(s.path)}><code>{s.path}</code><Copy size={13} /></button>
          {s.files.length > 1 && (
            <div className="row wrap" style={{ gap: 6 }}>
              {s.files.map((f) => <span key={f.path} className="chip"><FileText size={12} />{f.path}</span>)}
            </div>
          )}
          <article className="prose sk-prose" dangerouslySetInnerHTML={{ __html: html }} />
        </div>
      )}
    </Modal>
  );
}

function WriteSheet({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState("");
  const [content, setContent] = useState(TEMPLATE);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const body = content.replace(/^name:.*$/m, `name: ${name}`);
      const r = await api.post<{ skill: string }>(BASE, { name, content: body });
      qc.invalidateQueries({ queryKey: KEY });
      toast(`${r.skill} added. Every agent can use it now.`);
      onClose();
    } catch (e) { toast(errorText(e), { kind: "error" }); }
    finally { setBusy(false); }
  };
  return (
    <Modal wide title="New skill" onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy || name.length < 2 || !content.trim()} onClick={save}><Plus />Add to library</button>
      </>
    }>
      <div className="stack">
        <label className="small muted">Name
          <input className="input" value={name} placeholder="nigeria-paystack-setup" spellCheck={false} autoFocus
            onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"))} />
        </label>
        <label className="small muted">SKILL.md
          <textarea className="input sk-text" value={content} spellCheck={false} onChange={(e) => setContent(e.target.value)} />
        </label>
        <p className="small muted" style={{ margin: 0 }}>The description decides when agents use it, so say clearly when it applies. For skills with scripts, an agent can run <code>vps-skill add /path/to/folder</code>.</p>
      </div>
    </Modal>
  );
}
