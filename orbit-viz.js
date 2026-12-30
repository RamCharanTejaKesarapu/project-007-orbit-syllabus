/**
 * OrbitSyllabus — Safe SVG Orbital Observatory & Era Timeline Renderer.
 * Zero innerHTML: every SVG and DOM node is built via createElementNS / createElement + textContent.
 */

import { RING_META } from "./curriculum.js";
import { computeOrbitalLayout, getDependencyChains } from "./engine.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  if (text !== null) node.textContent = String(text);
  return node;
}

const STATUS_STYLE = {
  mastered: { fill: "#13220b", stroke: "#b5f24e", glyph: "✓", glyphColor: "#b5f24e", aura: "#b5f24e" },
  studying: { fill: "#271b08", stroke: "#f7b94b", glyph: "◐", glyphColor: "#f7b94b", aura: "#f7b94b" },
  ready: { fill: "#081f29", stroke: "#48d6f7", glyph: "◇", glyphColor: "#48d6f7", aura: "#48d6f7" },
  locked: { fill: "#0e1420", stroke: "#4f5e78", glyph: "·", glyphColor: "#7a89a3", aura: "#4f5e78" },
};

/**
 * Generates deterministic background starfield points (zero Math.random flicker).
 */
function buildStarfield(viewSize) {
  const g = svgEl("g", { "aria-hidden": "true" });
  let seed = 7019;
  const mod = 0x7fffffff;
  const rand = () => {
    seed = (seed * 16807) % mod;
    return (seed - 1) / (mod - 1);
  };
  for (let i = 0; i < 68; i++) {
    const x = Math.round(rand() * viewSize);
    const y = Math.round(rand() * viewSize);
    const r = rand() > 0.85 ? 1.5 : 0.9;
    const op = (0.1 + rand() * 0.28).toFixed(2);
    g.appendChild(svgEl("circle", { cx: x, cy: y, r, fill: "#dbe7ff", opacity: op }));
  }
  return g;
}

/**
 * Computes a gentle celestial Bezier curve between two orbital nodes.
 */
function edgePathD(fromPos, toPos, cx, cy) {
  const mx = (fromPos.x + toPos.x) / 2;
  const my = (fromPos.y + toPos.y) / 2;
  // Pull control point slightly toward orbital center for graceful curved arcs.
  const pull = 0.22;
  const qx = mx + (cx - mx) * pull;
  const qy = my + (cy - my) * pull;
  return `M ${fromPos.x} ${fromPos.y} Q ${qx.toFixed(1)} ${qy.toFixed(1)} ${toPos.x} ${toPos.y}`;
}

export function renderOrbitSvg({
  svg,
  topics,
  statuses,
  telemetry,
  selectedId,
  hoveredId,
  ringFilter,
  showCritical,
  criticalPathSet,
  camera,
  onSelect,
  onHover,
}) {
  while (svg.firstChild) svg.removeChild(svg.firstChild);

  const viewSize = 1180;
  const layout = computeOrbitalLayout(topics, viewSize);
  const { cx, cy, positions } = layout;

  const activeFocusId = hoveredId || selectedId || null;
  const activeChains = activeFocusId ? getDependencyChains(topics, activeFocusId) : null;

  // Defs: subtle radial glow + arrowheads
  const defs = svgEl("defs");
  const coreGlow = svgEl("radialGradient", { id: "nucleus-glow", cx: "50%", cy: "50%", r: "50%" });
  coreGlow.appendChild(svgEl("stop", { offset: "0%", "stop-color": "#48d6f7", "stop-opacity": "0.18" }));
  coreGlow.appendChild(svgEl("stop", { offset: "55%", "stop-color": "#48d6f7", "stop-opacity": "0.04" }));
  coreGlow.appendChild(svgEl("stop", { offset: "100%", "stop-color": "#05070b", "stop-opacity": "0" }));
  defs.appendChild(coreGlow);

  const mkArrow = (id, color) => {
    const marker = svgEl("marker", {
      id,
      viewBox: "0 0 10 10",
      refX: "22",
      refY: "5",
      markerWidth: "5.5",
      markerHeight: "5.5",
      orient: "auto-start-reverse",
    });
    marker.appendChild(svgEl("path", { d: "M 0 1.5 L 8.5 5 L 0 8.5 z", fill: color }));
    return marker;
  };
  defs.appendChild(mkArrow("arr-up", "#f7b94b"));
  defs.appendChild(mkArrow("arr-down", "#b5f24e"));
  defs.appendChild(mkArrow("arr-crit", "#ff7680"));
  svg.appendChild(defs);

  // Camera root group
  const scene = svgEl("g", {
    id: "orbit-scene",
    transform: `translate(${camera.x.toFixed(1)} ${camera.y.toFixed(1)}) translate(${cx} ${cy}) scale(${camera.scale.toFixed(3)}) translate(${-cx} ${-cy})`,
  });
  scene.appendChild(buildStarfield(viewSize));

  // Crosshair observatory axis hairlines
  const axes = svgEl("g", { "aria-hidden": "true", opacity: "0.4" });
  axes.appendChild(svgEl("line", { x1: cx, y1: cy - 555, x2: cx, y2: cy + 555, stroke: "rgba(186,208,255,0.06)", "stroke-width": "1" }));
  axes.appendChild(svgEl("line", { x1: cx - 555, y1: cy, x2: cx + 555, y2: cy, stroke: "rgba(186,208,255,0.06)", "stroke-width": "1" }));
  scene.appendChild(axes);

  // Concentric orbital rings + radial tick marks + crisp masked tier labels
  const ringsG = svgEl("g", { "aria-hidden": "true" });
  for (const r of RING_META) {
    const dim = ringFilter !== null && ringFilter !== r.ring;
    const cls = `orbit-ring${dim ? " is-dimmed" : ""}${ringFilter === r.ring ? " is-highlight" : ""}`;
    ringsG.appendChild(svgEl("circle", { cx, cy, r: r.radius, class: cls }));
    if (r.ring === 2 || r.ring === 4) {
      ringsG.appendChild(svgEl("circle", { cx, cy, r: r.radius + 9, class: `orbit-ring-dash${dim ? " is-dimmed" : ""}` }));
    }
    // Position labels along an unobstructed diagonal corridor (~ -24 deg) with dark halo stroke
    const labelAngle = (-24 * Math.PI) / 180;
    const lx = cx + Math.cos(labelAngle) * (r.radius + (r.ring === 0 ? 12 : 4));
    const ly = cy + Math.sin(labelAngle) * (r.radius + (r.ring === 0 ? 12 : 4));
    ringsG.appendChild(
      svgEl(
        "text",
        {
          x: lx.toFixed(1),
          y: ly.toFixed(1),
          "text-anchor": "middle",
          class: `orbit-ring-label${dim ? " is-dimmed" : ""}`,
        },
        `${r.code} · ${r.label}`
      )
    );
  }
  // Degree calibration ticks on outer ring
  const outerR = RING_META[RING_META.length - 1].radius + 26;
  for (let deg = 0; deg < 360; deg += 15) {
    const rad = (deg * Math.PI) / 180;
    const inner = deg % 45 === 0 ? outerR - 8 : outerR - 4;
    ringsG.appendChild(
      svgEl("line", {
        x1: (cx + Math.cos(rad) * inner).toFixed(1),
        y1: (cy + Math.sin(rad) * inner).toFixed(1),
        x2: (cx + Math.cos(rad) * outerR).toFixed(1),
        y2: (cy + Math.sin(rad) * outerR).toFixed(1),
        stroke: deg % 45 === 0 ? "rgba(186,208,255,0.22)" : "rgba(186,208,255,0.09)",
        "stroke-width": deg % 45 === 0 ? "1.3" : "0.9",
      })
    );
  }
  scene.appendChild(ringsG);

  // Prerequisite edges
  const edgesG = svgEl("g", { class: "orbit-edges" });
  const activeEdges = [];
  for (const t of topics) {
    const toPos = positions.get(t.id);
    if (!toPos) continue;
    for (const p of t.prereqs) {
      const fromPos = positions.get(p);
      if (!fromPos) continue;

      let state = "rest";
      let marker = null;
      if (activeChains && !(showCritical && !hoveredId && !selectedId)) {
        const upEdge =
          (t.id === activeFocusId && activeChains.upstream.has(p)) ||
          (activeChains.upstream.has(t.id) && activeChains.upstream.has(p));
        const downEdge =
          (p === activeFocusId && activeChains.downstream.has(t.id)) ||
          (activeChains.downstream.has(p) && activeChains.downstream.has(t.id));
        if (upEdge) {
          state = "upstream";
          marker = "url(#arr-up)";
        } else if (downEdge) {
          state = "downstream";
          marker = "url(#arr-down)";
        } else {
          state = "dimmed";
        }
      } else if (showCritical && criticalPathSet.has(p) && criticalPathSet.has(t.id)) {
        state = "critical";
        marker = "url(#arr-crit)";
      } else if (ringFilter !== null && t.ring !== ringFilter && topics.find((x) => x.id === p)?.ring !== ringFilter) {
        state = "dimmed";
      }

      const d = edgePathD(fromPos, toPos, cx, cy);
      const path = svgEl("path", {
        d,
        "data-from": p,
        "data-to": t.id,
        class: `orbit-edge${state !== "rest" ? ` is-${state}` : ""}`,
        "marker-end": marker,
      });
      if (state === "upstream" || state === "downstream" || state === "critical") {
        activeEdges.push(path);
      } else {
        edgesG.appendChild(path);
      }
    }
  }
  for (const ae of activeEdges) edgesG.appendChild(ae);
  scene.appendChild(edgesG);

  // Central Observatory Nucleus Telemetry Core
  const nucleusG = svgEl("g", { class: "orbit-nucleus", "aria-hidden": "true" });
  nucleusG.appendChild(svgEl("circle", { cx, cy, r: 92, fill: "url(#nucleus-glow)" }));
  nucleusG.appendChild(svgEl("circle", { cx, cy, r: 58, fill: "#070b13", stroke: "rgba(186,208,255,0.18)", "stroke-width": "1.2" }));

  // Segmented radial mastery progress arc
  const arcR = 51;
  const circ = 2 * Math.PI * arcR;
  nucleusG.appendChild(
    svgEl("circle", {
      cx,
      cy,
      r: arcR,
      fill: "none",
      stroke: "rgba(186,208,255,0.09)",
      "stroke-width": "4.5",
    })
  );
  const pct = Math.max(0, Math.min(100, telemetry.percentMastered));
  if (pct > 0) {
    nucleusG.appendChild(
      svgEl("circle", {
        cx,
        cy,
        r: arcR,
        fill: "none",
        stroke: "#b5f24e",
        "stroke-width": "4.5",
        "stroke-linecap": "round",
        "stroke-dasharray": `${((circ * pct) / 100).toFixed(1)} ${circ.toFixed(1)}`,
        transform: `rotate(-90 ${cx} ${cy})`,
      })
    );
  }
  nucleusG.appendChild(svgEl("text", { x: cx, y: cy - 5, class: "nucleus-pct" }, `${pct}%`));
  nucleusG.appendChild(svgEl("text", { x: cx, y: cy + 17, class: "nucleus-sub" }, "MASTERED"));
  scene.appendChild(nucleusG);

  // Orbital topic nodes
  const nodesG = svgEl("g", { class: "orbit-nodes" });
  for (const t of topics) {
    const pos = positions.get(t.id);
    if (!pos) continue;
    const status = statuses.get(t.id) || "locked";
    const style = STATUS_STYLE[status] || STATUS_STYLE.locked;

    let dimmed = false;
    if (activeChains && activeFocusId !== t.id) {
      dimmed = !activeChains.upstream.has(t.id) && !activeChains.downstream.has(t.id);
    } else if (ringFilter !== null && t.ring !== ringFilter) {
      dimmed = true;
    }

    const isSelected = selectedId === t.id;
    const isCriticalNode = showCritical && criticalPathSet.has(t.id);
    const nodeCls = `orbit-node is-${status}${dimmed ? " is-dimmed" : ""}${isSelected ? " is-selected" : ""}`;
    const g = svgEl("g", {
      class: nodeCls,
      transform: `translate(${pos.x}, ${pos.y})`,
      role: "button",
      tabindex: "0",
      "data-node-id": t.id,
      "aria-label": `${t.title}, Ring ${t.ring}, status ${status}, ${t.hours} hours`,
    });

    // Aura glow
    g.appendChild(svgEl("circle", { r: 24, fill: style.aura, opacity: status === "ready" ? "0.2" : status === "mastered" ? "0.14" : "0.08", class: "node-aura" }));
    // Selected reticle
    g.appendChild(svgEl("circle", { r: 23, class: "node-reticle" }));
    // Critical ring
    if (isCriticalNode) {
      g.appendChild(svgEl("circle", { r: 20, class: "node-critical-ring" }));
    }
    // Main node sphere
    g.appendChild(svgEl("circle", { r: 15, fill: style.fill, stroke: style.stroke, "stroke-width": isSelected ? "2.4" : "1.7", class: "node-body" }));
    // Status glyph
    g.appendChild(svgEl("text", { x: 0, y: 0.5, fill: style.glyphColor, class: "node-glyph" }, style.glyph));

    // Crisp pill label positioned cleanly below/above depending on hemisphere
    const labelOffsetY = Math.sin(pos.angle) < -0.25 ? -36 : 24;
    const textStr = t.shortTitle || t.title;
    const pillW = Math.max(78, textStr.length * 6.9 + 20);
    const pillH = 22;
    g.appendChild(
      svgEl("rect", {
        x: (-pillW / 2).toFixed(1),
        y: labelOffsetY - 4,
        width: pillW.toFixed(1),
        height: pillH,
        rx: 6,
        class: "node-label-bg",
      })
    );
    g.appendChild(
      svgEl(
        "text",
        {
          x: 0,
          y: labelOffsetY + 10.5,
          "text-anchor": "middle",
          class: "node-label-text",
        },
        textStr
      )
    );

    g.addEventListener("click", (e) => {
      e.stopPropagation();
      onSelect(t.id);
    });
    g.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onSelect(t.id);
      }
    });
    g.addEventListener("pointerenter", (e) => onHover(t.id, e, "enter"));
    g.addEventListener("pointermove", (e) => onHover(t.id, e, "move"));
    g.addEventListener("pointerleave", () => onHover(null, null, "leave"));

    nodesG.appendChild(g);
  }
  scene.appendChild(nodesG);
  svg.appendChild(scene);
}

/**
 * In-place 60fps hover/selection class updater (never destroys DOM nodes under the pointer!).
 */
export function applyOrbitHighlight({
  svg,
  topics,
  selectedId,
  hoveredId,
  ringFilter,
  showCritical,
  criticalPathSet,
}) {
  const activeFocusId = hoveredId || selectedId || null;
  const activeChains = activeFocusId ? getDependencyChains(topics, activeFocusId) : null;
  const byId = new Map(topics.map((t) => [t.id, t]));
  const edgesGroup = svg.querySelector(".orbit-edges");
  const promoted = [];

  svg.querySelectorAll(".orbit-edge").forEach((edge) => {
    const p = edge.getAttribute("data-from");
    const tId = edge.getAttribute("data-to");
    edge.classList.remove("is-dimmed", "is-upstream", "is-downstream", "is-critical");
    edge.removeAttribute("marker-end");

    if (activeChains) {
      const upEdge =
        (tId === activeFocusId && activeChains.upstream.has(p)) ||
        (activeChains.upstream.has(tId) && activeChains.upstream.has(p));
      const downEdge =
        (p === activeFocusId && activeChains.downstream.has(tId)) ||
        (activeChains.downstream.has(p) && activeChains.downstream.has(tId));
      if (upEdge) {
        edge.classList.add("is-upstream");
        edge.setAttribute("marker-end", "url(#arr-up)");
        promoted.push(edge);
      } else if (downEdge) {
        edge.classList.add("is-downstream");
        edge.setAttribute("marker-end", "url(#arr-down)");
        promoted.push(edge);
      } else {
        edge.classList.add("is-dimmed");
      }
    } else if (showCritical && criticalPathSet.has(p) && criticalPathSet.has(tId)) {
      edge.classList.add("is-critical");
      edge.setAttribute("marker-end", "url(#arr-crit)");
      promoted.push(edge);
    } else if (ringFilter !== null && byId.get(tId)?.ring !== ringFilter && byId.get(p)?.ring !== ringFilter) {
      edge.classList.add("is-dimmed");
    }
  });
  if (edgesGroup) {
    for (const elNode of promoted) edgesGroup.appendChild(elNode);
  }

  svg.querySelectorAll(".orbit-node").forEach((node) => {
    const id = node.getAttribute("data-node-id");
    let dimmed = false;
    if (activeChains && activeFocusId !== id) {
      dimmed = !activeChains.upstream.has(id) && !activeChains.downstream.has(id);
    } else if (ringFilter !== null && byId.get(id)?.ring !== ringFilter) {
      dimmed = true;
    }
    node.classList.toggle("is-dimmed", dimmed);
    node.classList.toggle("is-selected", selectedId === id);
  });
}

/**
 * Computes responsive initial camera framing so the full R0–R4 constellation stays dramatic & unobstructed.
 */
export function computeDefaultCamera(wrapRect, hasInspector = false) {
  const w = Math.max(320, wrapRect.width || 1280);
  const h = Math.max(360, wrapRect.height || 720);
  if (w >= 1024) {
    const hudReserve = 270;
    const inspReserve = hasInspector ? 392 : 0;
    const usableW = Math.max(460, w - hudReserve - inspReserve);
    const fitScale = Math.min(usableW / 1080, (h - 76) / 1080, 1.08);
    const scale = Math.max(0.68, fitScale);
    // Keep viewBox origin shifted cleanly right of the desktop HUD rail and left of the Inspector drawer.
    const xShift = hasInspector ? 96 : 165;
    return { x: xShift, y: -14, scale };
  }
  return { x: 0, y: 0, scale: w < 560 ? 0.88 : 0.96 };
}
