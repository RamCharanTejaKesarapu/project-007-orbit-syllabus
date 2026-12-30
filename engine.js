/**
 * OrbitSyllabus — Pure DAG, Critical-Path, Layout, Scheduling, Codec & Export Engine.
 * Zero DOM dependencies: fully unit-testable via Node.js (`node --test`).
 */

import { CORE_TOPICS, RING_META, TRACKS } from "./curriculum.js";

const VALID_URL_RE = /^https:\/\//i;
const FORMULA_START_RE = /^[=+\-@\t\r]/;
const ALLOWED_STATUSES = new Set(["not_started", "studying", "mastered"]);

export function sanitizeHttpsUrl(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || !VALID_URL_RE.test(trimmed)) return "";
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}

export function slugifyId(input) {
  return String(input || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function getAllTopics(customTopics = []) {
  const seen = new Set();
  const out = [];
  for (const t of [...CORE_TOPICS, ...(Array.isArray(customTopics) ? customTopics : [])]) {
    if (!t || typeof t.id !== "string" || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push({
      ...t,
      prereqs: Array.isArray(t.prereqs) ? [...new Set(t.prereqs.filter((id) => typeof id === "string" && id !== t.id))] : [],
      milestones: Array.isArray(t.milestones) ? t.milestones.filter((m) => typeof m === "string") : [],
      resources: Array.isArray(t.resources)
        ? t.resources
            .map((r) => ({ title: String(r?.title || "Resource").slice(0, 80), url: sanitizeHttpsUrl(r?.url) }))
            .filter((r) => r.url)
        : [],
      ring: Math.max(0, Math.min(4, Number.isFinite(Number(t.ring)) ? Math.round(Number(t.ring)) : 2)),
      difficulty: Math.max(1, Math.min(5, Number.isFinite(Number(t.difficulty)) ? Math.round(Number(t.difficulty)) : 3)),
      hours: Math.max(4, Math.min(200, Number.isFinite(Number(t.hours)) ? Math.round(Number(t.hours)) : 24)),
      domain: String(t.domain || "Custom").slice(0, 24),
      code: String(t.code || "CUS-100").slice(0, 12),
      shortTitle: String(t.shortTitle || t.title || t.id).slice(0, 16),
      isCustom: Boolean(t.isCustom),
    });
  }
  const validIds = new Set(out.map((t) => t.id));
  return out.map((t) => ({ ...t, prereqs: t.prereqs.filter((id) => validIds.has(id)) }));
}

export function getActiveTrack(trackId) {
  return TRACKS.find((tr) => tr.id === trackId) || TRACKS[0];
}

export function filterTopicsForTrack(allTopics, trackId) {
  const track = getActiveTrack(trackId);
  const included = new Set(track.nodeIds);
  // Always keep custom topics visible so user-authored nodes are never hidden.
  const filtered = allTopics.filter((t) => included.has(t.id) || t.isCustom);
  const activeIds = new Set(filtered.map((t) => t.id));
  return filtered.map((t) => ({
    ...t,
    prereqs: t.prereqs.filter((pid) => activeIds.has(pid)),
  }));
}

/**
 * Kahn's topological sort + cycle detector.
 * Returns { sortedIds, hasCycle, cycleNodeIds, dependentsMap, byId }.
 */
export function topologicalSort(topics) {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const inDegree = new Map();
  const dependentsMap = new Map();
  for (const t of topics) {
    inDegree.set(t.id, 0);
    dependentsMap.set(t.id, []);
  }
  for (const t of topics) {
    for (const p of t.prereqs) {
      if (!byId.has(p)) continue;
      inDegree.set(t.id, (inDegree.get(t.id) || 0) + 1);
      dependentsMap.get(p).push(t.id);
    }
  }
  const queue = [];
  for (const t of topics) {
    if (inDegree.get(t.id) === 0) queue.push(t.id);
  }
  // Stable ordering: ring -> difficulty -> title
  const cmp = (a, b) => {
    const ta = byId.get(a);
    const tb = byId.get(b);
    return ta.ring - tb.ring || ta.difficulty - tb.difficulty || ta.title.localeCompare(tb.title);
  };
  queue.sort(cmp);

  const sortedIds = [];
  while (queue.length > 0) {
    const curr = queue.shift();
    sortedIds.push(curr);
    for (const dep of dependentsMap.get(curr) || []) {
      const nextDeg = (inDegree.get(dep) || 0) - 1;
      inDegree.set(dep, nextDeg);
      if (nextDeg === 0) {
        queue.push(dep);
        queue.sort(cmp);
      }
    }
  }

  const cycleNodeIds = topics.map((t) => t.id).filter((id) => !sortedIds.includes(id));
  return {
    sortedIds,
    hasCycle: cycleNodeIds.length > 0,
    cycleNodeIds,
    dependentsMap,
    byId,
  };
}

/**
 * Checks whether adding/updating `candidate` introduces a cycle.
 */
export function wouldCreateCycle(existingTopics, candidateTopic) {
  const base = existingTopics.filter((t) => t && t.id !== candidateTopic.id);
  const combined = [...base, candidateTopic];
  const validIds = new Set(combined.map((t) => t.id));
  const normalized = combined.map((t) => ({
    ...t,
    prereqs: Array.isArray(t.prereqs)
      ? [...new Set(t.prereqs.filter((id) => typeof id === "string" && id !== t.id && validIds.has(id)))]
      : [],
  }));
  return topologicalSort(normalized).hasCycle;
}

/**
 * Computes transitive upstream prerequisites and downstream unlocked topics for `nodeId`.
 */
export function getDependencyChains(topics, nodeId) {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const dependents = new Map(topics.map((t) => [t.id, []]));
  for (const t of topics) {
    for (const p of t.prereqs) {
      if (byId.has(p)) dependents.get(p).push(t.id);
    }
  }

  const upstream = new Set();
  const upStack = [...(byId.get(nodeId)?.prereqs || [])];
  while (upStack.length > 0) {
    const id = upStack.pop();
    if (upstream.has(id) || id === nodeId || !byId.has(id)) continue;
    upstream.add(id);
    for (const p of byId.get(id).prereqs) upStack.push(p);
  }

  const downstream = new Set();
  const downStack = [...(dependents.get(nodeId) || [])];
  while (downStack.length > 0) {
    const id = downStack.pop();
    if (downstream.has(id) || id === nodeId || !byId.has(id)) continue;
    downstream.add(id);
    for (const d of dependents.get(id) || []) downStack.push(d);
  }

  return {
    directPrereqs: (byId.get(nodeId)?.prereqs || []).filter((p) => byId.has(p)),
    directUnlocks: dependents.get(nodeId) || [],
    upstream,
    downstream,
  };
}

/**
 * Derives effective node status (`mastered` | `studying` | `ready` | `locked`).
 */
export function computeNodeStatuses(topics, progressMap = {}) {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const statuses = new Map();
  const missingPrereqs = new Map();

  for (const t of topics) {
    const saved = progressMap?.[t.id];
    const validSaved = ALLOWED_STATUSES.has(saved) ? saved : "not_started";
    const missing = t.prereqs.filter((pid) => byId.has(pid) && progressMap?.[pid] !== "mastered");
    missingPrereqs.set(t.id, missing);

    if (validSaved === "mastered") {
      statuses.set(t.id, "mastered");
    } else if (validSaved === "studying") {
      statuses.set(t.id, "studying");
    } else if (missing.length === 0) {
      statuses.set(t.id, "ready");
    } else {
      statuses.set(t.id, "locked");
    }
  }
  return { statuses, missingPrereqs };
}

/**
 * Critical Path Method (CPM) over remaining (or full) DAG weighted by hours.
 * Returns { pathIds, pathSet, totalHours }.
 */
export function computeCriticalPath(topics, progressMap = null) {
  const topo = topologicalSort(topics);
  if (topo.hasCycle || topo.sortedIds.length === 0) {
    return { pathIds: [], pathSet: new Set(), totalHours: 0 };
  }
  const dist = new Map();
  const prev = new Map();

  for (const id of topo.sortedIds) {
    const t = topo.byId.get(id);
    const weight = progressMap && progressMap[id] === "mastered" ? 0 : t.hours;
    let bestPred = null;
    let bestDist = 0;
    for (const p of t.prereqs) {
      if (!dist.has(p)) continue;
      if (dist.get(p) > bestDist) {
        bestDist = dist.get(p);
        bestPred = p;
      }
    }
    dist.set(id, bestDist + weight);
    prev.set(id, bestPred);
  }

  let endId = topo.sortedIds[0];
  let maxHours = -1;
  for (const [id, d] of dist.entries()) {
    if (d > maxHours) {
      maxHours = d;
      endId = id;
    }
  }
  const pathIds = [];
  let cursor = endId;
  while (cursor) {
    pathIds.unshift(cursor);
    cursor = prev.get(cursor);
  }
  return {
    pathIds,
    pathSet: new Set(pathIds),
    totalHours: Math.max(0, Math.round(maxHours)),
  };
}

/**
 * Ranks currently `ready` (and `studying`) topics by leverage: downstream unlocks + critical-path membership.
 */
export function getRecommendedNext(topics, progressMap = {}, limit = 5) {
  const { statuses } = computeNodeStatuses(topics, progressMap);
  const cpm = computeCriticalPath(topics, progressMap);
  const candidates = [];

  for (const t of topics) {
    const st = statuses.get(t.id);
    if (st !== "ready" && st !== "studying") continue;
    const chains = getDependencyChains(topics, t.id);
    const onCritical = cpm.pathSet.has(t.id);
    const score =
      (st === "studying" ? 18 : 0) +
      chains.downstream.size * 5 +
      (onCritical ? 12 : 0) -
      t.ring * 1.5;
    candidates.push({
      topic: t,
      status: st,
      unlockCount: chains.downstream.size,
      onCritical,
      score: Math.round(score * 10) / 10,
    });
  }
  candidates.sort((a, b) => b.score - a.score || a.topic.difficulty - b.topic.difficulty);
  return candidates.slice(0, limit);
}

/**
 * Computes topological Era Timeline bins and week-by-week schedule estimates.
 */
export function buildEraTimeline(topics, progressMap = {}, hoursPerWeek = 10) {
  const pace = Math.max(2, Math.min(60, Number(hoursPerWeek) || 10));
  const topo = topologicalSort(topics);
  if (topo.hasCycle) {
    return { eras: [], totalWeeks: 0, remainingHours: 0, pace, criticalPath: new Set() };
  }
  const { statuses, missingPrereqs } = computeNodeStatuses(topics, progressMap);
  const cpm = computeCriticalPath(topics, progressMap);

  const eraLevel = new Map();
  for (const id of topo.sortedIds) {
    const t = topo.byId.get(id);
    let maxP = -1;
    for (const p of t.prereqs) {
      if (eraLevel.has(p)) maxP = Math.max(maxP, eraLevel.get(p));
    }
    eraLevel.set(id, maxP + 1);
  }

  const maxEra = Math.max(0, ...Array.from(eraLevel.values(), (v) => v));
  const eraLabels = ["Foundation", "Structures", "Systems", "Architecture", "Frontier", "Mastery"];
  const eras = [];
  let runningWeek = 1;
  let totalRemainingHours = 0;

  for (let lvl = 0; lvl <= maxEra; lvl++) {
    const items = topo.sortedIds
      .filter((id) => eraLevel.get(id) === lvl)
      .map((id) => {
        const topic = topo.byId.get(id);
        const status = statuses.get(id);
        const remaining = status === "mastered" ? 0 : topic.hours;
        return {
          topic,
          status,
          remainingHours: remaining,
          missingPrereqs: missingPrereqs.get(id) || [],
          onCritical: cpm.pathSet.has(id),
        };
      });
    if (items.length === 0) continue;
    const eraTotalHours = items.reduce((s, it) => s + it.topic.hours, 0);
    const eraRemainingHours = items.reduce((s, it) => s + it.remainingHours, 0);
    const eraWeeks = eraRemainingHours > 0 ? Math.max(1, Math.ceil(eraRemainingHours / pace)) : 0;
    const startWeek = runningWeek;
    const endWeek = eraWeeks > 0 ? runningWeek + eraWeeks - 1 : runningWeek;
    if (eraWeeks > 0) runningWeek += eraWeeks;
    totalRemainingHours += eraRemainingHours;

    eras.push({
      level: lvl,
      title: `Era ${lvl + 1} · ${eraLabels[lvl] || `Tier ${lvl + 1}`}`,
      items,
      totalHours: eraTotalHours,
      remainingHours: eraRemainingHours,
      masteredCount: items.filter((it) => it.status === "mastered").length,
      startWeek,
      endWeek,
      durationWeeks: eraWeeks,
    });
  }

  return {
    eras,
    totalWeeks: runningWeek - 1,
    remainingHours: totalRemainingHours,
    pace,
    criticalPath: cpm.pathSet,
    criticalHours: cpm.totalHours,
  };
}

/**
 * Deterministic polar orbital layout solver.
 * Places nodes on concentric rings R0..R4 with angular staggering to minimize label overlap & edge crossings.
 */
export function computeOrbitalLayout(topics, viewSize = 1180) {
  const cx = viewSize / 2;
  const cy = viewSize / 2;
  const positions = new Map();
  const byRing = new Map(RING_META.map((r) => [r.ring, []]));

  for (const t of topics) {
    const bucket = byRing.get(t.ring) || byRing.get(2);
    bucket.push(t);
  }

  // Order R0 nodes deterministically, then place outer rings near average angle of prerequisites.
  const angleById = new Map();

  for (const meta of RING_META) {
    const group = byRing.get(meta.ring) || [];
    if (group.length === 0) continue;

    if (meta.ring === 0) {
      group.sort((a, b) => a.code.localeCompare(b.code));
    } else {
      group.sort((a, b) => {
        const avgA = averageAngle(a.prereqs, angleById, 0);
        const avgB = averageAngle(b.prereqs, angleById, 0);
        return avgA - avgB || a.code.localeCompare(b.code);
      });
    }

    const offsetAngle = -Math.PI / 2 + meta.ring * 0.28 + (group.length % 2 === 0 ? Math.PI / (group.length * 2) : 0);
    group.forEach((t, idx) => {
      const angle = offsetAngle + (idx / group.length) * Math.PI * 2;
      const r = meta.radius;
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r;
      angleById.set(t.id, angle);
      positions.set(t.id, {
        id: t.id,
        x: Math.round(x * 100) / 100,
        y: Math.round(y * 100) / 100,
        ring: meta.ring,
        radius: r,
        angle,
      });
    });
  }

  return { cx, cy, viewSize, positions };
}

function averageAngle(prereqs, angleById, fallback) {
  const angles = prereqs.map((id) => angleById.get(id)).filter((v) => typeof v === "number");
  if (angles.length === 0) return fallback;
  const sinSum = angles.reduce((s, a) => s + Math.sin(a), 0);
  const cosSum = angles.reduce((s, a) => s + Math.cos(a), 0);
  return Math.atan2(sinSum, cosSum);
}

/**
 * Generates aggregate telemetry summary metrics.
 */
export function computeTelemetry(topics, progressMap = {}, loggedMinutesMap = {}) {
  const { statuses } = computeNodeStatuses(topics, progressMap);
  const total = topics.length;
  let mastered = 0;
  let studying = 0;
  let ready = 0;
  let locked = 0;
  let totalHours = 0;
  let completedHours = 0;
  let loggedMinutes = 0;

  for (const t of topics) {
    const st = statuses.get(t.id);
    totalHours += t.hours;
    loggedMinutes += Math.max(0, Number(loggedMinutesMap?.[t.id] || 0));
    if (st === "mastered") {
      mastered += 1;
      completedHours += t.hours;
    } else if (st === "studying") {
      studying += 1;
    } else if (st === "ready") {
      ready += 1;
    } else {
      locked += 1;
    }
  }

  return {
    total,
    mastered,
    studying,
    ready,
    locked,
    percentMastered: total > 0 ? Math.round((mastered / total) * 100) : 0,
    totalHours,
    completedHours,
    remainingHours: Math.max(0, totalHours - completedHours),
    loggedHours: Math.round((loggedMinutes / 60) * 10) / 10,
  };
}

/**
 * Shareable URL hash codec (`#plan=<base64url>`). Safe against prototype pollution and bad JSON.
 */
export function encodePlanToHash(state) {
  const compact = {
    v: 1,
    t: String(state.trackId || "full-cs"),
    p: Math.max(2, Math.min(60, Number(state.hoursPerWeek) || 10)),
    m: Object.entries(state.progress || {})
      .filter(([, s]) => s === "mastered")
      .map(([id]) => id),
    s: Object.entries(state.progress || {})
      .filter(([, s]) => s === "studying")
      .map(([id]) => id),
    c: (state.customTopics || []).map((n) => ({
      id: n.id,
      title: n.title,
      shortTitle: n.shortTitle,
      code: n.code,
      ring: n.ring,
      hours: n.hours,
      difficulty: n.difficulty,
      domain: n.domain,
      summary: String(n.summary || "").slice(0, 200),
      prereqs: n.prereqs || [],
      isCustom: true,
    })),
  };
  const json = JSON.stringify(compact);
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  const b64 = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `plan=${b64}`;
}

export function decodePlanFromHash(hashString) {
  if (typeof hashString !== "string") return null;
  const match = hashString.match(/(?:^#|&)plan=([A-Za-z0-9_-]+)/);
  if (!match) return null;
  try {
    const padded = match[1].replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + "=".repeat(padLen));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (!data || typeof data !== "object" || data.v !== 1) return null;
    const progress = {};
    if (Array.isArray(data.m)) {
      for (const id of data.m) {
        if (typeof id === "string" && id !== "__proto__" && id !== "constructor") progress[id] = "mastered";
      }
    }
    if (Array.isArray(data.s)) {
      for (const id of data.s) {
        if (typeof id === "string" && id !== "__proto__" && id !== "constructor" && !progress[id]) {
          progress[id] = "studying";
        }
      }
    }
    const customTopics = Array.isArray(data.c)
      ? data.c
          .filter((n) => n && typeof n.id === "string" && typeof n.title === "string")
          .slice(0, 30)
          .map((n) => ({
            id: slugifyId(n.id),
            title: String(n.title).slice(0, 60),
            shortTitle: String(n.shortTitle || n.title).slice(0, 16),
            code: String(n.code || "CUS-100").slice(0, 12),
            ring: Math.max(0, Math.min(4, Number(n.ring) || 2)),
            hours: Math.max(4, Math.min(200, Number(n.hours) || 24)),
            difficulty: Math.max(1, Math.min(5, Number(n.difficulty) || 3)),
            domain: String(n.domain || "Custom").slice(0, 24),
            summary: String(n.summary || "Custom learner-added topic.").slice(0, 220),
            prereqs: Array.isArray(n.prereqs) ? n.prereqs.filter((p) => typeof p === "string") : [],
            milestones: [],
            resources: [],
            isCustom: true,
          }))
      : [];
    return {
      trackId: getActiveTrack(data.t).id,
      hoursPerWeek: Math.max(2, Math.min(60, Number(data.p) || 10)),
      progress,
      customTopics,
    };
  } catch {
    return null;
  }
}

/**
 * Formula-injection-safe CSV cell escaping.
 */
export function csvEscapeCell(val) {
  let s = String(val ?? "").replace(/\r?\n/g, " ");
  if (FORMULA_START_RE.test(s)) s = `'${s}`;
  if (/[",]/.test(s)) return `"${s.replaceAll('"', '""')}"`;
  return s;
}

export function exportSyllabusCsv(topics, progressMap = {}, hoursPerWeek = 10) {
  const timeline = buildEraTimeline(topics, progressMap, hoursPerWeek);
  const eraById = new Map();
  for (const era of timeline.eras) {
    for (const item of era.items) {
      eraById.set(item.topic.id, { eraTitle: era.title, startWeek: era.startWeek, endWeek: era.endWeek, status: item.status, onCritical: item.onCritical });
    }
  }
  const header = ["Code", "Topic", "Ring", "Domain", "Era", "Status", "Hours", "Difficulty", "CriticalPath", "Prerequisites", "TargetWeeks"];
  const rows = [header.map(csvEscapeCell).join(",")];
  for (const t of topics) {
    const info = eraById.get(t.id) || { eraTitle: "", startWeek: 0, endWeek: 0, status: "locked", onCritical: false };
    rows.push(
      [
        t.code,
        t.title,
        `R${t.ring}`,
        t.domain,
        info.eraTitle,
        info.status,
        t.hours,
        `${t.difficulty}/5`,
        info.onCritical ? "yes" : "no",
        t.prereqs.join(" | "),
        info.status === "mastered" ? "Done" : `W${info.startWeek}-W${info.endWeek}`,
      ]
        .map(csvEscapeCell)
        .join(",")
    );
  }
  return rows.join("\n") + "\n";
}

export function exportSyllabusMarkdown(topics, progressMap = {}, trackName = "Full CS Core", hoursPerWeek = 10) {
  const timeline = buildEraTimeline(topics, progressMap, hoursPerWeek);
  const telem = computeTelemetry(topics, progressMap);
  const lines = [
    `# OrbitSyllabus — ${trackName}`,
    "",
    `> Progress: **${telem.mastered}/${telem.total} topics (${telem.percentMastered}%)** · Remaining: **${telem.remainingHours}h** · Pace: **${timeline.pace}h/week** (~${timeline.totalWeeks} weeks)`,
    "",
  ];
  for (const era of timeline.eras) {
    const span = era.durationWeeks > 0 ? `Weeks ${era.startWeek}–${era.endWeek}` : "Complete";
    lines.push(`## ${era.title} (${span})`);
    for (const item of era.items) {
      const box = item.status === "mastered" ? "x" : " ";
      const badge = item.onCritical ? " · _critical path_" : "";
      const prereqNote = item.topic.prereqs.length ? ` (prereqs: ${item.topic.prereqs.join(", ")})` : "";
      lines.push(`- [${box}] **${item.topic.title}** \`${item.topic.code}\` — ${item.topic.hours}h${badge}${prereqNote}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function icsEscape(str) {
  return String(str || "")
    .replaceAll("\\", "\\\\")
    .replaceAll(";", "\\;")
    .replaceAll(",", "\\,")
    .replace(/\r?\n/g, "\\n");
}

function formatIcsDate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

export function exportSyllabusIcs(topics, progressMap = {}, hoursPerWeek = 10, startDate = new Date()) {
  const timeline = buildEraTimeline(topics, progressMap, hoursPerWeek);
  const base = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Project 365 Studio//OrbitSyllabus//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:OrbitSyllabus Study Plan",
  ];
  let seq = 0;
  for (const era of timeline.eras) {
    if (era.remainingHours <= 0) continue;
    const evStart = new Date(base);
    evStart.setDate(evStart.getDate() + (era.startWeek - 1) * 7);
    const evEnd = new Date(evStart);
    evEnd.setDate(evEnd.getDate() + era.durationWeeks * 7);
    const pendingTitles = era.items
      .filter((it) => it.status !== "mastered")
      .map((it) => `${it.topic.title} (${it.topic.hours}h)`)
      .join(", ");
    seq += 1;
    lines.push(
      "BEGIN:VEVENT",
      `UID:orbitsyllabus-era-${era.level}-${seq}@project365.invalid`,
      `DTSTAMP:${formatIcsDate(base)}T090000Z`,
      `DTSTART;VALUE=DATE:${formatIcsDate(evStart)}`,
      `DTEND;VALUE=DATE:${formatIcsDate(evEnd)}`,
      `SUMMARY:${icsEscape(`OrbitSyllabus: ${era.title}`)}`,
      `DESCRIPTION:${icsEscape(`${era.remainingHours}h remaining at ${timeline.pace}h/week. Topics: ${pendingTitles}`)}`,
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR", "");
  return lines.join("\r\n");
}

export function validateImportBundle(rawJson) {
  let data;
  try {
    data = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
  } catch {
    return { ok: false, error: "Invalid JSON syntax." };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "Backup file must be a JSON object." };
  }
  const progress = {};
  if (data.progress && typeof data.progress === "object") {
    for (const [k, v] of Object.entries(data.progress)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      if (ALLOWED_STATUSES.has(v)) progress[k] = v;
    }
  }
  const customTopics = Array.isArray(data.customTopics)
    ? data.customTopics
        .filter((t) => t && typeof t.id === "string" && typeof t.title === "string")
        .slice(0, 50)
        .map((t) => ({ ...t, isCustom: true }))
    : [];
  const combined = getAllTopics(customTopics);
  if (topologicalSort(combined).hasCycle) {
    return { ok: false, error: "Imported custom topics introduce a prerequisite cycle." };
  }
  const notes = {};
  if (data.notes && typeof data.notes === "object") {
    for (const [k, v] of Object.entries(data.notes)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      if (typeof v === "string") notes[k] = v.slice(0, 4000);
    }
  }
  const milestonesDone = {};
  if (data.milestonesDone && typeof data.milestonesDone === "object") {
    for (const [k, arr] of Object.entries(data.milestonesDone)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      if (Array.isArray(arr)) milestonesDone[k] = arr.filter((i) => Number.isInteger(i) && i >= 0 && i < 20);
    }
  }
  const loggedMinutes = {};
  if (data.loggedMinutes && typeof data.loggedMinutes === "object") {
    for (const [k, v] of Object.entries(data.loggedMinutes)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      if (Number.isFinite(Number(v)) && Number(v) >= 0) loggedMinutes[k] = Math.min(100000, Math.round(Number(v)));
    }
  }
  return {
    ok: true,
    state: {
      trackId: getActiveTrack(data.trackId).id,
      hoursPerWeek: Math.max(2, Math.min(60, Number(data.hoursPerWeek) || 10)),
      progress,
      customTopics,
      notes,
      milestonesDone,
      loggedMinutes,
    },
  };
}
