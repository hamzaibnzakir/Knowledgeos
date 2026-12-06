import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { BellRing, Eye, EyeOff, FileKey2, KeyRound, LockKeyhole, Plus, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { rise } from "../components/motion";
import { errorText, Modal, timeAgo, useDialog, useToast } from "../components/ui";

interface Target { file: string; key: string | null }
interface Secret {
  name: string; description: string; by: string | null; created: number; updated: number; hint: string | null; length: number;
  targets: Target[]; uses: number; last_used: number | null; last_used_by: string | null;
}
interface Req { name: string; by: string; why: string; target: Target | null; created: number; replaces: boolean }
interface SecretEvent { ts: string; action: string; name: string; by: string; file?: string }
interface SecretsData { secrets: Secret[]; requests: Req[]; events: SecretEvent[] }

const BASE = "/api/vps-mcp/secrets";
const ago = (t?: number | null) => (t ? timeAgo(new Date(t * 1000).toISOString()) : "never");
const nice = (n?: string | null) => (!n ? "someone" : n.includes("claude.ai") ? "Claude" : n.toLowerCase().includes("chatgpt") ? "ChatGPT" : n);
const VERB: Record<string, string> = { set: "saved", get: "read", run: "used", write: "wrote", delete: "deleted", request: "asked for" };

export default function SecretsSection() {
  const q = useQuery({ queryKey: ["vps-mcp", "secrets"], queryFn: () => api.get<SecretsData>(BASE), refetchInterval: 8_000 });
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm } = useDialog();
  const [fill, setFill] = useState<{ name: string; why?: string; target?: Target | null; isNew?: boolean } | null>(null);

  const remove = async (name: string, pending: boolean) => {
    if (!(await confirm(pending ? `Dismiss the request for ${name}?` : `Delete ${name}?`, {
      body: pending ? "The agent will see it was not filled." : "It is removed from the store. Env files it was written to keep their copy.", danger: true, confirm: pending ? "Dismiss" : "Delete",
    }))) return;
    try { await api.post(`${BASE}/${name}/delete`); qc.invalidateQueries({ queryKey: ["vps-mcp", "secrets"] }); toast(`${name} ${pending ? "dismissed" : "deleted"}`); }
    catch (e) { toast(errorText(e), { kind: "error" }); }
  };

  const d = q.data;
  return (
    <section className="tile vm-secrets">
      <div className="tile-head">
        <h2><LockKeyhole size={15} style={{ verticalAlign: -2, marginRight: 6 }} />Secrets</h2>
        <button className="btn sm" onClick={() => setFill({ name: "", isNew: true })}><Plus />Add secret</button>
      </div>
      <p className="small muted" style={{ marginTop: 0 }}>Encrypted on the VPS and never shown again after you save. Agents use them with <code>vps-secret run</code> without seeing them in chat.</p>

      <AnimatePresence initial={false}>
        {(d?.requests ?? []).map((r) => (
          <motion.div key={`r-${r.name}`} className="vm-request" variants={rise} initial="hidden" animate="show" exit={{ opacity: 0, height: 0 }}>
            <BellRing size={18} />
            <div className="grow">
              <div><b>{nice(r.by)}</b> needs <code>{r.name}</code>{r.replaces && <span className="chip warn" style={{ marginLeft: 6 }}>replaces current</span>}</div>
              <div className="small muted">{r.why}{r.target && <> · goes into <code>{r.target.file}</code></>} · {ago(r.created)}</div>
            </div>
            <button className="btn primary sm" onClick={() => setFill({ name: r.name, why: r.why, target: r.target })}><KeyRound />Fill in</button>
            <button className="btn ghost sm icon" title="Dismiss" onClick={() => remove(r.name, true)}><Trash2 /></button>
          </motion.div>
        ))}
      </AnimatePresence>

      {q.isLoading ? <div className="muted small">Loading…</div> : (d?.secrets.length ?? 0) === 0 && (d?.requests.length ?? 0) === 0 ? (
        <p className="muted small">No secrets yet. Add one, or an agent can ask with <code>vps-secret request NAME --why "..."</code>.</p>
      ) : (
        <div className="vm-secret-list">
          {(d?.secrets ?? []).map((s) => (
            <div key={s.name} className="vm-secret">
              <FileKey2 size={18} className="muted" />
              <div className="grow">
                <div className="row wrap"><code className="vm-secret-name">{s.name}</code><span className="chip">{s.hint ?? "…"} · {s.length} chars</span></div>
                <div className="small muted">
                  {s.description && <>{s.description} · </>}saved by {nice(s.by)} {ago(s.updated)} · used {s.uses}×{s.last_used ? ` (last by ${nice(s.last_used_by)} ${ago(s.last_used)})` : ""}
                </div>
                {s.targets.length > 0 && <div className="small muted">→ {s.targets.map((t) => <code key={t.file} style={{ marginRight: 6 }}>{t.file}{t.key && t.key !== s.name ? `:${t.key}` : ""}</code>)}</div>}
              </div>
              <button className="btn ghost sm" onClick={() => setFill({ name: s.name, why: s.description })}>Replace</button>
              <button className="btn ghost sm icon" title="Delete" onClick={() => remove(s.name, false)}><Trash2 /></button>
            </div>
          ))}
        </div>
      )}

      {(d?.events.length ?? 0) > 0 && (
        <details className="removed" style={{ marginTop: 12 }}>
          <summary>Secret activity</summary>
          {d!.events.slice(0, 30).map((e, i) => (
            <div key={i} className="small muted">{nice(e.by)} {VERB[e.action] ?? e.action} <code>{e.name}</code>{e.file ? <> into <code>{e.file}</code></> : null} · {timeAgo(e.ts)}</div>
          ))}
        </details>
      )}

      <AnimatePresence>{fill && <FillSheet init={fill} onClose={() => setFill(null)} />}</AnimatePresence>
    </section>
  );
}

function FillSheet({ init, onClose }: { init: { name: string; why?: string; target?: Target | null; isNew?: boolean }; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(init.name);
  const [value, setValue] = useState("");
  const [desc, setDesc] = useState(init.isNew ? "" : init.why ?? "");
  const [target, setTarget] = useState(init.target ? `${init.target.file}${init.target.key ? `:${init.target.key}` : ""}` : "");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ name: string; written_to: { file: string; ok: boolean; error?: string }[] }>(BASE,
        { name: name.trim().toUpperCase(), value, description: desc.trim() || undefined, target: target.trim() || undefined });
      setValue("");
      qc.invalidateQueries({ queryKey: ["vps-mcp", "secrets"] });
      const failed = r.written_to.filter((w) => !w.ok);
      toast(failed.length ? `${r.name} saved, but not written to ${failed[0].file}: ${failed[0].error}` : `${r.name} saved${r.written_to.length ? ` and written to ${r.written_to.length} file${r.written_to.length > 1 ? "s" : ""}` : ""}`,
        { kind: failed.length ? "error" : "info" });
      onClose();
    } catch (e) { toast(errorText(e), { kind: "error" }); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={init.isNew ? "Add a secret" : `Fill in ${init.name}`} onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy || !name.trim() || !value} onClick={save}><LockKeyhole />Save securely</button>
      </>
    }>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (name.trim() && value) save(); }} autoComplete="off">
        {init.why && !init.isNew && <p className="muted small" style={{ margin: 0 }}>Why: {init.why}</p>}
        <label className="small muted">Name
          <input className="input" value={name} disabled={!init.isNew} placeholder="OPENAI_API_KEY" spellCheck={false}
            onChange={(e) => setName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))} />
        </label>
        <label className="small muted">Value
          <div className="row">
            <input className="input" type={show ? "text" : "password"} autoFocus={!init.isNew} value={value} spellCheck={false}
              autoComplete="new-password" placeholder="Paste the key" onChange={(e) => setValue(e.target.value)} />
            <button type="button" className="btn ghost icon" title={show ? "Hide" : "Show"} onClick={() => setShow((v) => !v)}>{show ? <EyeOff /> : <Eye />}</button>
          </div>
        </label>
        <label className="small muted">Description (optional)
          <input className="input" value={desc} placeholder="What it is for" onChange={(e) => setDesc(e.target.value)} />
        </label>
        <label className="small muted">Also write into an env file (optional)
          <input className="input" value={target} placeholder="/opt/myapp/.env" spellCheck={false} onChange={(e) => setTarget(e.target.value)} />
        </label>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
