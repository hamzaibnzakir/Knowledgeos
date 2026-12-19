import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import cytoscape, { type Core } from "cytoscape";
import { ExternalLink, Eye, EyeOff, Maximize, X } from "lucide-react";
import { api, noteHref, qs } from "../lib/api";
import type { GraphData, GraphNode } from "../lib/types";
import { folderColor } from "../lib/colors";
import { useTheme } from "../components/ui";
import Islands from "../components/Islands";
import { usePhone } from "../lib/hooks";
import { AnimatePresence, motion } from "motion/react";
import { Link } from "react-router-dom";

const topFolder = (n: GraphNode) => ((n.folder ?? "").split("/")[0] || "(root)");
const isLog = (n: GraphNode) => /^\d{4}-\d{2}-\d{2}/.test(n.label);
const DEFAULT_HIDDEN = ["Archive", "Attachments"];

function DesktopGraph() {
  const [params, setParams] = useSearchParams();
  const focus = params.get("focus") ?? "";
  const [depth, setDepth] = useState(2);
  const [tags, setTags] = useState(false);
  const [unresolved, setUnresolved] = useState(false);
  const [filter, setFilter] = useState("");
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(DEFAULT_HIDDEN));
  const [showLogs, setShowLogs] = useState(false);
  const [showLoose, setShowLoose] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const nav = useNavigate();
  const [theme] = useTheme();
  const box = useRef<HTMLDivElement>(null);
  const cy = useRef<Core | null>(null);

  const data = useQuery({
    queryKey: ["graph", focus, depth, tags, unresolved],
    queryFn: () => focus
      ? api.get<GraphData>(`/api/graph/local${qs({ path: focus, depth, tags })}`)
      : api.get<GraphData>(`/api/graph${qs({ tags, unresolved })}`),
  });

  // Everything the person can switch on or off is applied here, so the layout is recomputed for what is visible.
  const view = useMemo(() => {
    const all = data.data;
    if (!all) return null;
    const notes = all.nodes.filter((n) => n.type === "note");
    const folderCounts: Record<string, number> = {};
    for (const n of notes) folderCounts[topFolder(n)] = (folderCounts[topFolder(n)] ?? 0) + 1;
    const folders = Object.entries(folderCounts).sort((a, b) => b[1] - a[1]);
    const local = !!focus;
    const keep = (n: GraphNode) => {
      if (n.type !== "note") return true;
      if (local) return true;
      if (hidden.has(topFolder(n))) return false;
      if (!showLogs && isLog(n)) return false;
      if (!showLoose && n.degree === 0) return false;
      return true;
    };
    const nodes = all.nodes.filter(keep);
    const ids = new Set(nodes.map((n) => n.id));
    const edges = all.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
    const loose = notes.filter((n) => n.degree === 0 && !hidden.has(topFolder(n)) && (showLogs || !isLog(n)));
    const hiddenCount = notes.length - nodes.filter((n) => n.type === "note").length;
    return { nodes, edges, folders, loose, hiddenCount, total: notes.length };
  }, [data.data, hidden, showLogs, showLoose, focus]);

  const byId = useMemo(() => new Map((view?.nodes ?? []).map((n) => [n.id, n])), [view]);
  const neighbours = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const e of view?.edges ?? []) {
      if (!m.has(e.source)) m.set(e.source, new Set());
      if (!m.has(e.target)) m.set(e.target, new Set());
      m.get(e.source)!.add(e.target); m.get(e.target)!.add(e.source);
    }
    return m;
  }, [view]);

  useEffect(() => {
    if (!box.current || !view) return;
    const css = getComputedStyle(document.documentElement);
    const ink = css.getPropertyValue("--ink").trim();
    const muted = css.getPropertyValue("--muted").trim();
    const line = css.getPropertyValue("--line-2").trim();
    const accent = css.getPropertyValue("--accent").trim();
    const panel = css.getPropertyValue("--panel").trim();
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const maxDeg = Math.max(1, ...view.nodes.map((n) => n.degree));
    const labelAt = Math.max(5, Math.round(maxDeg * 0.4));
    const local = !!focus;

    const usedFolders = new Set(view.nodes.filter((n) => n.type === "note" && n.degree > 0).map(topFolder));
    const hubs = local ? [] : [...usedFolders].map((f) => ({
      data: { id: `hub:${f}`, label: f === "(root)" ? "Vault" : f, type: "hub", color: folderColor(f === "(root)" ? "" : f), size: 76 },
    }));
    const hubEdges = local ? [] : view.nodes
      .filter((n) => n.type === "note" && n.degree > 0)
      .map((n, i) => ({ data: { id: `h${i}`, source: `hub:${topFolder(n)}`, target: n.id, type: "hub", color: folderColor(topFolder(n) === "(root)" ? "" : topFolder(n)) } }));

    const elements = [
      ...hubs,
      ...view.nodes.map((n) => ({
        data: {
          id: n.id, label: n.label, type: n.type,
          color: n.type === "tag" ? muted : n.type === "missing" ? line : folderColor(n.folder || ""),
          size: n.type === "tag" ? 9 : n.degree === 0 ? 6 : 8 + 28 * Math.sqrt(n.degree / maxDeg),
        },
        classes: n.degree >= labelAt || local ? "lab" : "",
      })),
      ...view.edges.map((e, i) => {
        const s = view.nodes.find((n) => n.id === e.source);
        return { data: { id: `e${i}`, source: e.source, target: e.target, type: e.type, color: s?.type === "note" ? folderColor(s.folder || "") : muted } };
      }),
      ...hubEdges,
    ];
    cy.current?.destroy();
    const font = "Instrument Sans Variable, sans-serif";
    const inst = cytoscape({
      container: box.current,
      elements,
      minZoom: 0.1,
      maxZoom: 3.5,
      wheelSensitivity: 0.25,
      style: [
        { selector: "node", style: { "background-color": "data(color)", width: "data(size)", height: "data(size)", label: "", "font-size": 11, color: ink, "text-valign": "bottom", "text-margin-y": 5, "text-max-width": "130px", "text-wrap": "ellipsis", "min-zoomed-font-size": 8, "border-width": 2, "border-color": panel, "font-family": font, "font-weight": 600, "text-outline-color": panel, "text-outline-width": 3 } },
        { selector: "node.lab, node.show, node:selected", style: { label: "data(label)" } },
        { selector: "node[type='hub']", style: { "background-opacity": 0.1, "border-width": 1.5, "border-color": "data(color)", "border-opacity": 0.55, label: "data(label)", "text-valign": "center", "text-margin-y": 0, "font-size": 15, "font-weight": 700, color: "data(color)", "text-transform": "uppercase", "min-zoomed-font-size": 0, "text-outline-width": 0, events: "no" } },
        { selector: "node[type='tag']", style: { shape: "round-rectangle", "font-size": 9, color: muted } },
        { selector: "node[type='missing']", style: { "border-width": 1, "border-style": "dashed", "border-color": muted, "background-opacity": 0.2, color: muted } },
        { selector: "edge", style: { width: 1, "line-color": "data(color)", "curve-style": "haystack", "haystack-radius": 0.2, opacity: 0.38 } },
        { selector: "edge[type='hub']", style: { width: 0.6, opacity: 0.1, events: "no" } },
        { selector: "edge[type='tag']", style: { "line-style": "dotted" } },
        { selector: "edge[type='unresolved']", style: { "line-style": "dashed" } },
        { selector: ".faded", style: { opacity: 0.08 } },
        { selector: "edge.hot", style: { opacity: 0.95, width: 2 } },
        { selector: ".hl", style: { "border-width": 3, "border-color": accent } },
        { selector: "node:selected", style: { "border-width": 4, "border-color": accent, "overlay-opacity": 0 } },
        { selector: `node[id = ${JSON.stringify(focus)}]`, style: { "border-width": 3, "border-color": accent } },
      ],
      layout: {
        name: "cose", animate: !calm, animationDuration: 900, animationEasing: "ease-out-quint", animationThreshold: 0, fit: true, padding: 50,
        nodeRepulsion: () => 70000, idealEdgeLength: (e: cytoscape.EdgeSingular) => (e.data("type") === "hub" ? 45 : 120),
        edgeElasticity: (e: cytoscape.EdgeSingular) => (e.data("type") === "hub" ? 60 : 100),
        gravity: 0.35, numIter: 2500, componentSpacing: 90, nestingFactor: 1.2,
      } as cytoscape.LayoutOptions,
    });

    inst.on("tap", "node", (evt) => {
      const n = evt.target;
      if (n.data("type") === "tag") { nav(`/search${qs({ tag: String(n.data("label")).replace(/^#/, "") })}`); return; }
      if (n.data("type") === "note") setSel(n.id());
    });
    inst.on("dbltap", "node[type='note']", (evt) => nav(noteHref(evt.target.id())));
    inst.on("tap", (evt) => { if (evt.target === inst) setSel(null); });
    inst.on("mouseover", "node", (evt) => {
      const n = evt.target;
      if (n.data("type") === "hub") return;
      const hood = n.closedNeighborhood().filter((x: cytoscape.SingularElementArgument) => x.data("type") !== "hub");
      inst.elements().not(hood).addClass("faded");
      hood.nodes().addClass("show");
      n.connectedEdges().addClass("hot");
    });
    inst.on("mouseout", "node", () => inst.elements().removeClass("faded show hot"));
    cy.current = inst;
    return () => { inst.destroy(); if (cy.current === inst) cy.current = null; };
  }, [view, nav, theme, focus]);

  // selection: select in the canvas, centre on it
  useEffect(() => {
    const inst = cy.current;
    if (!inst) return;
    inst.nodes().unselect();
    if (!sel) return;
    const n = inst.getElementById(sel);
    if (n.empty()) return;
    n.select();
    inst.animate({ center: { eles: n }, zoom: Math.max(inst.zoom(), 1) }, { duration: 350 });
  }, [sel, view]);

  useEffect(() => {
    const inst = cy.current;
    if (!inst) return;
    inst.nodes().removeClass("hl faded");
    const f = filter.trim().toLowerCase();
    if (!f) return;
    const hits = inst.nodes("[type != 'hub']").filter((n) => String(n.data("label")).toLowerCase().includes(f));
    inst.nodes().not(hits).addClass("faded");
    hits.addClass("hl show");
    if (hits.length) inst.animate({ fit: { eles: hits, padding: 90 }, }, { duration: 300 });
  }, [filter, view]);

  const toggleFolder = (f: string) => setHidden((h) => { const x = new Set(h); if (x.has(f)) x.delete(f); else x.add(f); return x; });
  const selNode = sel ? byId.get(sel) : undefined;
  const selLinks = sel ? [...(neighbours.get(sel) ?? [])].map((id) => byId.get(id)).filter((n): n is GraphNode => !!n && n.type === "note").sort((a, b) => b.degree - a.degree) : [];
  const top = useMemo(() => (view?.nodes ?? []).filter((n) => n.type === "note").sort((a, b) => b.degree - a.degree).slice(0, 8), [view]);
  const shownNotes = view?.nodes.filter((n) => n.type === "note").length ?? 0;

  return (
    <div className="page" style={{ overflow: "hidden" }}>
      <div className="graph-wrap">
        <div className="graph-controls">
          <input className="input" style={{ width: 200, height: 32 }} placeholder="Find a note…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {focus ? (
            <>
              <span className="chip accent" style={{ height: 32 }}>Around {focus.replace(/\.md$/, "").split("/").pop()}
                <button className="btn ghost sm icon" style={{ height: 18, width: 18 }} onClick={() => setParams({})}><X size={12} /></button></span>
              <div className="seg">{[1, 2, 3].map((d) => <button key={d} className={depth === d ? "on" : ""} onClick={() => setDepth(d)}>{d} hop{d > 1 ? "s" : ""}</button>)}</div>
            </>
          ) : (
            <>
              <button className={`btn sm ${showLogs ? "primary" : ""}`} onClick={() => setShowLogs((v) => !v)} title="Daily log notes such as 2026-12-19">Daily logs</button>
              <button className={`btn sm ${unresolved ? "primary" : ""}`} onClick={() => setUnresolved((v) => !v)} title="Links that point to notes that do not exist yet">Missing notes</button>
            </>
          )}
          <button className={`btn sm ${tags ? "primary" : ""}`} onClick={() => setTags((v) => !v)}>Tags</button>
          <button className="btn sm icon" title="Fit" onClick={() => cy.current?.fit(undefined, 50)}><Maximize /></button>
        </div>
        <div ref={box} className="graph-canvas" />

        <aside className="graph-panel card">
          {selNode ? (
            <>
              <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                <div>
                  <div className="small" style={{ color: folderColor(selNode.folder || ""), fontWeight: 700 }}>{topFolder(selNode)}</div>
                  <div style={{ fontWeight: 650, fontSize: 15, lineHeight: 1.25 }}>{selNode.label}</div>
                  <div className="small muted">{selNode.degree} link{selNode.degree === 1 ? "" : "s"}</div>
                </div>
                <button className="btn ghost sm icon" onClick={() => setSel(null)} title="Close"><X size={14} /></button>
              </div>
              <button className="btn sm primary" style={{ margin: "10px 0" }} onClick={() => nav(noteHref(selNode.id))}><ExternalLink size={13} /> Open note</button>
              <div className="graph-panel-list">
                {selLinks.length === 0 && <div className="small muted">No visible links.</div>}
                {selLinks.map((n) => (
                  <button key={n.id} className="graph-item" onClick={() => setSel(n.id)}><i style={{ background: folderColor(n.folder || "") }} />{n.label}</button>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="small muted" style={{ marginBottom: 6 }}>Most connected</div>
              <div className="graph-panel-list">
                {top.map((n) => <button key={n.id} className="graph-item" onClick={() => setSel(n.id)}><i style={{ background: folderColor(n.folder || "") }} />{n.label}<span className="muted small">{n.degree}</span></button>)}
              </div>
              <div className="small muted" style={{ marginTop: 10, lineHeight: 1.4 }}>Hover to see a note's links. Click to select. Double-click to open.</div>
            </>
          )}
        </aside>

        <div className="graph-legend card card-pad" style={{ padding: "10px 12px" }}>
          <div className="small muted" style={{ marginBottom: 6 }}>
            Showing {shownNotes} of {view?.total ?? 0} notes · {view?.edges.length ?? 0} links
          </div>
          {!focus && (
            <div className="row wrap" style={{ gap: 6, maxWidth: 420 }}>
              {(view?.folders ?? []).map(([f, c]) => {
                const off = hidden.has(f);
                return (
                  <button key={f} className="graph-chip" style={{ opacity: off ? 0.45 : 1 }} onClick={() => toggleFolder(f)} title={off ? "Show this folder" : "Hide this folder"}>
                    <i style={{ background: folderColor(f === "(root)" ? "" : f) }} />{f}<span className="muted"> {c}</span>
                    {off ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                );
              })}
            </div>
          )}
          {!focus && (view?.loose.length ?? 0) > 0 && (
            <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setShowLoose((v) => !v)}>
              {showLoose ? "Hide" : "Show"} {view!.loose.length} notes with no links
            </button>
          )}
        </div>
        {data.data && shownNotes === 0 && <div className="empty" style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>Nothing to show with these filters. Turn a folder back on below.</div>}
      </div>
    </div>
  );
}

export default function GraphPage() {
  const phone = usePhone();
  const [params] = useSearchParams();
  return phone && !params.get("focus") ? <PhoneGraph /> : <DesktopGraph />;
}

/** On a phone a force graph is a smudge; islands read well, and tapping one lists its notes. */
function PhoneGraph() {
  const data = useQuery({
    queryKey: ["graph", "phone"],
    queryFn: async () => {
      const g = await api.get<GraphData>("/api/graph");
      const keep = new Set(g.nodes.filter((n) => !/^(Memory|Agents|Archive)\//.test(n.id)).map((n) => n.id));
      return { nodes: g.nodes.filter((n) => keep.has(n.id)), edges: g.edges.filter((e) => keep.has(e.source) && keep.has(e.target)) };
    },
  });
  const [picked, setPicked] = useState<string | null>(null);
  const notes = (data.data?.nodes ?? []).filter((n) => n.type === "note" && ((n.folder || "").split("/")[0] || "Vault") === picked)
    .sort((a, b) => b.degree - a.degree);
  return (
    <div className="page">
      <div className="mem">
        <header className="mem-head"><div><h1 className="title">Graph</h1><p className="muted" style={{ margin: 0 }}>Tap an island to see its notes.</p></div></header>
        <section className="tile" style={{ padding: 14 }}><Islands data={data.data} picked={picked} onIsland={(n) => setPicked((p) => (p === n ? null : n))} /></section>
        <AnimatePresence mode="wait">
          {picked && (
            <motion.section key={picked} className="tile" style={{ marginTop: 12 }} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}
              transition={{ type: "spring", stiffness: 380, damping: 32 }}>
              <div className="tile-head"><h2 style={{ color: folderColor(picked) }}>{picked}</h2><span className="small muted">{notes.length} notes</span></div>
              <div className="inbox-list">
                {notes.map((n) => <Link key={n.id} to={noteHref(n.id)}>{n.label}<span className="small muted"> · {n.degree} link{n.degree === 1 ? "" : "s"}</span></Link>)}
              </div>
            </motion.section>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
