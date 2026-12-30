/**
 * OrbitSyllabus — Main Application Controller.
 * Strict CSP-compliant (zero inline handlers, zero innerHTML), localStorage-persisted, keyboard-first.
 */

import { DIAGNOSTIC_PROFILES, RING_META, TRACKS } from "./curriculum.js";
import {
  buildEraTimeline,
  computeCriticalPath,
  computeNodeStatuses,
  computeTelemetry,
  decodePlanFromHash,
  encodePlanToHash,
  exportSyllabusCsv,
  exportSyllabusIcs,
  exportSyllabusMarkdown,
  filterTopicsForTrack,
  getActiveTrack,
  getAllTopics,
  getDependencyChains,
  getRecommendedNext,
  slugifyId,
  validateImportBundle,
  wouldCreateCycle,
} from "./engine.js";
import { applyOrbitHighlight, computeDefaultCamera, renderOrbitSvg } from "./orbit-viz.js";

const STORAGE_KEY = "orbitsyllabus_state_v1";
const HINT_KEY = "orbitsyllabus_hint_dismissed_v1";

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = String(v);
    else if (k === "dataset" && typeof v === "object") {
      for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = String(dv);
    } else if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v === true) {
      node.setAttribute(k, "");
    } else {
      node.setAttribute(k, String(v));
    }
  }
  const kids = Array.isArray(children) ? children : [children];
  for (const child of kids) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function defaultState() {
  return {
    trackId: "ai-llm",
    view: "orbit",
    hoursPerWeek: 10,
    progress: {
      "cs-foundations": "mastered",
      "discrete-math": "mastered",
      "data-structures": "studying",
    },
    customTopics: [],
    notes: {},
    milestonesDone: {},
    loggedMinutes: {},
    ringFilter: null,
    showCritical: false,
    soundEnabled: true,
    matrixStatus: "all",
    matrixSearch: "",
    matrixSort: "ring",
    selectedId: null,
  };
}

function loadState() {
  const base = defaultState();
  // 1. Check URL share hash first (does not permanently overwrite local until edited, or hydrates seamlessly)
  const fromHash = decodePlanFromHash(window.location.hash);
  if (fromHash) {
    return {
      ...base,
      trackId: fromHash.trackId,
      hoursPerWeek: fromHash.hoursPerWeek,
      progress: fromHash.progress,
      customTopics: fromHash.customTopics,
    };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return base;
    return {
      ...base,
      trackId: getActiveTrack(parsed.trackId).id,
      hoursPerWeek: Math.max(2, Math.min(60, Number(parsed.hoursPerWeek) || 10)),
      progress: parsed.progress && typeof parsed.progress === "object" ? parsed.progress : base.progress,
      customTopics: Array.isArray(parsed.customTopics) ? parsed.customTopics : [],
      notes: parsed.notes && typeof parsed.notes === "object" ? parsed.notes : {},
      milestonesDone: parsed.milestonesDone && typeof parsed.milestonesDone === "object" ? parsed.milestonesDone : {},
      loggedMinutes: parsed.loggedMinutes && typeof parsed.loggedMinutes === "object" ? parsed.loggedMinutes : {},
      soundEnabled: parsed.soundEnabled !== false,
    };
  } catch {
    return base;
  }
}

let state = loadState();
let hoveredId = null;
let camera = { x: 135, y: -12, scale: 0.72 };
let cameraInitialized = false;
let undoSnapshot = null;
let toastTimer = null;
let cmdItems = [];
let cmdActiveIdx = 0;

// Calibrate modal draft state
let draftMastered = new Set();
let draftStudying = new Set();
let draftProfileId = null;

// Focus Timer state
let timerSeconds = 25 * 60;
let timerInitialSeconds = 25 * 60;
let timerInterval = null;
let timerRunning = false;
let timerTopicId = null;

// DOM refs
const workspace = document.querySelector(".workspace");
const orbitSvg = document.getElementById("orbit-svg");
const orbitCanvasWrap = document.getElementById("orbit-canvas-wrap");
const orbitTooltip = document.getElementById("orbit-tooltip");
const inspectorEl = document.getElementById("inspector");
const toastEl = document.getElementById("toast");
const toastMsgEl = document.getElementById("toast-msg");
const toastUndoBtn = document.getElementById("btn-toast-undo");

function persist() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        trackId: state.trackId,
        hoursPerWeek: state.hoursPerWeek,
        progress: state.progress,
        customTopics: state.customTopics,
        notes: state.notes,
        milestonesDone: state.milestonesDone,
        loggedMinutes: state.loggedMinutes,
        soundEnabled: state.soundEnabled,
      })
    );
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function getWorkingTopics() {
  const all = getAllTopics(state.customTopics);
  return filterTopicsForTrack(all, state.trackId);
}

function showToast(msg, undoState = null) {
  toastMsgEl.textContent = msg;
  undoSnapshot = undoState;
  toastUndoBtn.hidden = !undoState;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
    undoSnapshot = null;
  }, undoState ? 6000 : 3200);
}

function cloneUndoState() {
  return JSON.stringify({
    trackId: state.trackId,
    hoursPerWeek: state.hoursPerWeek,
    progress: state.progress,
    customTopics: state.customTopics,
    notes: state.notes,
    milestonesDone: state.milestonesDone,
    loggedMinutes: state.loggedMinutes,
  });
}

function applyUndo() {
  if (!undoSnapshot) return;
  try {
    const snap = JSON.parse(undoSnapshot);
    state = { ...state, ...snap };
    persist();
    renderAll();
    toastEl.hidden = true;
    undoSnapshot = null;
    showToast("Changes undone.");
  } catch {
    undoSnapshot = null;
  }
}

function playFocusChime() {
  if (!state.soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [528, 792].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.14);
      gain.gain.setValueAtTime(0.0001, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.09, now + i * 0.14 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.14 + 1.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 1.25);
    });
  } catch {
    // Ignore autoplay restriction errors
  }
}

function downloadBlob(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function statusLabel(st) {
  if (st === "mastered") return "✓ Mastered";
  if (st === "studying") return "◐ Studying";
  if (st === "ready") return "◇ Ready";
  return "· Locked";
}

function difficultyStars(d) {
  return "●".repeat(d) + "○".repeat(Math.max(0, 5 - d));
}

function resetCamera() {
  const rect = orbitCanvasWrap.getBoundingClientRect();
  camera = computeDefaultCamera(rect, Boolean(state.selectedId));
  cameraInitialized = true;
  renderOrbit();
}

function setView(viewName) {
  if (!["orbit", "timeline", "matrix"].includes(viewName)) return;
  state.view = viewName;
  document.querySelectorAll(".view-tab").forEach((btn) => {
    const active = btn.dataset.view === viewName;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  document.getElementById("view-orbit").hidden = viewName !== "orbit";
  document.getElementById("view-timeline").hidden = viewName !== "timeline";
  document.getElementById("view-matrix").hidden = viewName !== "matrix";
  if (viewName === "orbit") {
    requestAnimationFrame(() => {
      if (!cameraInitialized) resetCamera();
      else renderOrbit();
    });
  } else if (viewName === "timeline") {
    renderTimeline();
  } else {
    renderMatrix();
  }
}

function setTopicStatus(topicId, nextStatus, { silent = false } = {}) {
  const prev = cloneUndoState();
  if (nextStatus === "not_started") {
    delete state.progress[topicId];
  } else {
    state.progress[topicId] = nextStatus;
  }
  persist();
  renderAll();
  if (!silent) {
    const topic = getAllTopics(state.customTopics).find((t) => t.id === topicId);
    const label = nextStatus === "mastered" ? "mastered" : nextStatus === "studying" ? "studying" : "not started";
    showToast(`${topic?.title || topicId} marked ${label}.`, prev);
  }
}

function selectTopic(topicId, { openInspector = true } = {}) {
  state.selectedId = topicId;
  hoveredId = null;
  orbitTooltip.hidden = true;
  const hasInsp = Boolean(topicId && openInspector);
  inspectorEl.hidden = !hasInsp;
  workspace.classList.toggle("has-inspector", hasInsp);
  if (hasInsp) {
    document.getElementById("onboarding-chip").hidden = true;
    if (!timerRunning) {
      timerTopicId = topicId;
    }
    renderInspector();
  }
  renderOrbit();
  if (state.view === "timeline") renderTimeline();
  if (state.view === "matrix") renderMatrix();
}

function renderTrackBar(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;
  while (container.firstChild) container.removeChild(container.firstChild);
  for (const tr of TRACKS) {
    const active = state.trackId === tr.id;
    const pill = el(
      "button",
      {
        type: "button",
        class: `track-pill${active ? " is-active" : ""}`,
        "aria-pressed": active ? "true" : "false",
        onClick: () => {
          state.trackId = tr.id;
          const valid = new Set(getWorkingTopics().map((t) => t.id));
          if (state.selectedId && !valid.has(state.selectedId)) {
            selectTopic(null, { openInspector: false });
          }
          persist();
          renderAll();
          showToast(`Switched track to ${tr.name}.`);
        },
      },
      [
        el("span", { text: tr.name }),
        tr.id === "ai-llm" ? el("span", { class: "pill-tag", text: "HOT" }) : null,
      ]
    );
    container.appendChild(pill);
  }
}

function renderRingFilters() {
  const wrap = document.getElementById("ring-filters");
  while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
  wrap.appendChild(
    el("button", {
      type: "button",
      class: `ring-btn${state.ringFilter === null ? " is-active" : ""}`,
      text: "All Rings",
      onClick: () => {
        state.ringFilter = null;
        renderRingFilters();
        renderOrbit();
      },
    })
  );
  for (const r of RING_META) {
    wrap.appendChild(
      el("button", {
        type: "button",
        class: `ring-btn${state.ringFilter === r.ring ? " is-active" : ""}`,
        title: r.label,
        text: r.code,
        onClick: () => {
          state.ringFilter = state.ringFilter === r.ring ? null : r.ring;
          renderRingFilters();
          renderOrbit();
        },
      })
    );
  }
}

function renderHudMetrics(topics, telemetry) {
  const timeline = buildEraTimeline(topics, state.progress, state.hoursPerWeek);
  document.getElementById("stat-mastered").textContent = `${telemetry.mastered}/${telemetry.total}`;
  document.getElementById("stat-ready").textContent = `${telemetry.ready}`;
  document.getElementById("stat-hours").textContent = `${telemetry.remainingHours}h`;
  document.getElementById("stat-eta").textContent = timeline.totalWeeks > 0 ? `${timeline.totalWeeks}w` : "Done";
  document.getElementById("btn-zoom-reset").textContent = `${Math.round(camera.scale * 100)}%`;
  const critBtn = document.getElementById("btn-critical-toggle");
  critBtn.setAttribute("aria-pressed", state.showCritical ? "true" : "false");
}

function handleOrbitHover(nodeId, event, phase = "enter") {
  const topics = getWorkingTopics();
  const cpm = computeCriticalPath(topics, state.progress);

  if (!nodeId || !event || phase === "leave") {
    if (hoveredId !== null) {
      hoveredId = null;
      orbitTooltip.hidden = true;
      applyOrbitHighlight({
        svg: orbitSvg,
        topics,
        selectedId: state.selectedId,
        hoveredId: null,
        ringFilter: state.ringFilter,
        showCritical: state.showCritical,
        criticalPathSet: cpm.pathSet,
      });
    }
    return;
  }

  const tx = Math.min(window.innerWidth - 280, Math.max(12, event.clientX + 16));
  const ty = Math.min(window.innerHeight - 110, Math.max(66, event.clientY + 14));
  orbitTooltip.style.left = `${tx}px`;
  orbitTooltip.style.top = `${ty}px`;

  if (phase === "move" && hoveredId === nodeId) {
    return;
  }

  hoveredId = nodeId;
  const topic = topics.find((t) => t.id === nodeId);
  if (!topic) return;
  const { statuses } = computeNodeStatuses(topics, state.progress);
  const chains = getDependencyChains(topics, nodeId);
  const st = statuses.get(nodeId);

  while (orbitTooltip.firstChild) orbitTooltip.removeChild(orbitTooltip.firstChild);
  orbitTooltip.appendChild(
    el("div", { class: "tt-top" }, [
      el("span", { class: "tt-code", text: `${topic.code} · R${topic.ring}` }),
      el("span", { class: `status-badge is-${st}`, text: statusLabel(st) }),
    ])
  );
  orbitTooltip.appendChild(el("p", { class: "tt-title", text: topic.title }));
  orbitTooltip.appendChild(
    el("div", {
      class: "tt-meta",
      text: `${topic.hours}h · ${chains.directPrereqs.length} prereqs · unlocks ${chains.downstream.size}`,
    })
  );
  orbitTooltip.hidden = false;
  applyOrbitHighlight({
    svg: orbitSvg,
    topics,
    selectedId: state.selectedId,
    hoveredId,
    ringFilter: state.ringFilter,
    showCritical: state.showCritical,
    criticalPathSet: cpm.pathSet,
  });
}

function renderOrbit() {
  const topics = getWorkingTopics();
  const { statuses } = computeNodeStatuses(topics, state.progress);
  const telemetry = computeTelemetry(topics, state.progress, state.loggedMinutes);
  const cpm = computeCriticalPath(topics, state.progress);
  renderTrackBar("track-pills");
  renderRingFilters();
  renderHudMetrics(topics, telemetry);

  renderOrbitSvg({
    svg: orbitSvg,
    topics,
    statuses,
    telemetry,
    selectedId: state.selectedId,
    hoveredId,
    ringFilter: state.ringFilter,
    showCritical: state.showCritical,
    criticalPathSet: cpm.pathSet,
    camera,
    onSelect: (id) => selectTopic(id, { openInspector: true }),
    onHover: handleOrbitHover,
  });
}

function renderTimeline() {
  renderTrackBar("timeline-track-bar");
  const topics = getWorkingTopics();
  const timeline = buildEraTimeline(topics, state.progress, state.hoursPerWeek);
  const track = getActiveTrack(state.trackId);

  document.getElementById("pace-slider").value = String(state.hoursPerWeek);
  document.getElementById("pace-value").textContent = `${state.hoursPerWeek}h / week`;
  document.querySelectorAll(".mini-pill").forEach((b) => {
    b.classList.toggle("is-active", Number(b.dataset.pace) === state.hoursPerWeek);
  });

  document.getElementById("timeline-summary").textContent =
    timeline.remainingHours > 0
      ? `${track.name}: ${timeline.remainingHours}h remaining (~${timeline.totalWeeks} weeks at ${timeline.pace}h/wk). Critical path spine: ${timeline.criticalHours}h.`
      : `${track.name}: All scheduled topics are mastered!`;

  const strip = document.getElementById("timeline-strip");
  while (strip.firstChild) strip.removeChild(strip.firstChild);

  for (const era of timeline.eras) {
    const pct = era.totalHours > 0 ? Math.round(((era.totalHours - era.remainingHours) / era.totalHours) * 100) : 100;
    const weekLabel =
      era.durationWeeks > 0
        ? `Week ${era.startWeek}${era.endWeek > era.startWeek ? `–${era.endWeek}` : ""} · ${era.durationWeeks}w`
        : "Completed";

    const cards = era.items.map((item) => {
      const cls = `era-card${item.onCritical ? " is-critical" : ""}${state.selectedId === item.topic.id ? " is-selected" : ""}`;
      return el(
        "button",
        {
          type: "button",
          class: cls,
          onClick: () => selectTopic(item.topic.id, { openInspector: true }),
        },
        [
          el("div", { class: "era-card-top" }, [
            el("span", { class: "era-card-code", text: `${item.topic.code} · R${item.topic.ring}` }),
            el("span", { class: `status-badge is-${item.status}`, text: statusLabel(item.status) }),
          ]),
          el("div", { class: "era-card-title", text: item.topic.title }),
          el("div", { class: "era-card-foot" }, [
            el("span", { text: `${item.topic.hours}h · Diff ${item.topic.difficulty}/5` }),
            item.onCritical ? el("span", { class: "crit-tag", text: "Critical" }) : null,
          ]),
        ]
      );
    });

    strip.appendChild(
      el("div", { class: "era-col" }, [
        el("div", { class: "era-head" }, [
          el("div", { class: "era-weeks", text: weekLabel }),
          el("h3", { class: "era-title", text: era.title }),
          el("div", { class: "era-meta", text: `${era.masteredCount}/${era.items.length} mastered · ${era.remainingHours}h left` }),
          el("div", { class: "era-bar" }, [el("div", { class: "era-bar-fill", style: `width:${pct}%` })]),
        ]),
        ...cards,
      ])
    );
  }
}

function renderMatrix() {
  const topics = getWorkingTopics();
  const { statuses, missingPrereqs } = computeNodeStatuses(topics, state.progress);
  const recommended = getRecommendedNext(topics, state.progress, 4);

  const nextDeck = document.getElementById("next-deck");
  while (nextDeck.firstChild) nextDeck.removeChild(nextDeck.firstChild);
  if (recommended.length === 0) {
    nextDeck.appendChild(
      el("div", { class: "next-card" }, [
        el("div", { class: "next-card-eyebrow", text: "TRACK COMPLETE" }),
        el("div", { class: "next-card-title", text: "Every topic in this track is mastered." }),
        el("div", { class: "next-card-meta", text: "Switch tracks or add a custom frontier topic." }),
      ])
    );
  } else {
    for (const rec of recommended) {
      nextDeck.appendChild(
        el(
          "button",
          {
            type: "button",
            class: "next-card",
            onClick: () => selectTopic(rec.topic.id, { openInspector: true }),
          },
          [
            el("div", { class: "next-card-eyebrow" }, [
              el("span", { text: rec.status === "studying" ? "In Progress" : "Ready Now" }),
              el("span", { text: rec.onCritical ? "Critical Path" : `R${rec.topic.ring}` }),
            ]),
            el("div", { class: "next-card-title", text: rec.topic.title }),
            el("div", { class: "next-card-meta", text: `${rec.topic.hours}h · unlocks ${rec.unlockCount} topic${rec.unlockCount === 1 ? "" : "s"}` }),
          ]
        )
      );
    }
  }

  // Filter & sort table
  const q = state.matrixSearch.trim().toLowerCase();
  let rows = topics.map((t) => ({
    topic: t,
    status: statuses.get(t.id),
    missing: missingPrereqs.get(t.id) || [],
    unlocks: getDependencyChains(topics, t.id).downstream.size,
  }));

  if (state.matrixStatus !== "all") {
    rows = rows.filter((r) => r.status === state.matrixStatus);
  }
  if (q) {
    rows = rows.filter(
      (r) =>
        r.topic.title.toLowerCase().includes(q) ||
        r.topic.code.toLowerCase().includes(q) ||
        r.topic.domain.toLowerCase().includes(q) ||
        r.topic.prereqs.some((p) => p.toLowerCase().includes(q))
    );
  }
  rows.sort((a, b) => {
    if (state.matrixSort === "leverage") return b.unlocks - a.unlocks || a.topic.ring - b.topic.ring;
    if (state.matrixSort === "hours") return a.topic.hours - b.topic.hours;
    if (state.matrixSort === "difficulty") return b.topic.difficulty - a.topic.difficulty;
    return a.topic.ring - b.topic.ring || a.topic.code.localeCompare(b.topic.code);
  });

  const tbody = document.getElementById("matrix-tbody");
  while (tbody.firstChild) tbody.removeChild(tbody.firstChild);
  document.getElementById("matrix-empty").hidden = rows.length > 0;

  for (const row of rows) {
    const t = row.topic;
    const isMastered = row.status === "mastered";
    tbody.appendChild(
      el("tr", {}, [
        el("td", {}, [
          el(
            "button",
            {
              type: "button",
              class: "tbl-topic-btn",
              onClick: () => selectTopic(t.id, { openInspector: true }),
            },
            [
              el("span", { text: t.title }),
              el("span", { class: "tbl-code", text: `${t.code} · ${t.domain}` }),
            ]
          ),
        ]),
        el("td", { class: "mono-cell", text: `R${t.ring}` }),
        el("td", {}, [el("span", { class: `status-badge is-${row.status}`, text: statusLabel(row.status) })]),
        el("td", {
          class: "mono-cell",
          text: t.prereqs.length === 0 ? "None" : row.missing.length === 0 ? `${t.prereqs.length}/${t.prereqs.length} met` : `${row.missing.length} missing`,
        }),
        el("td", { class: "mono-cell", text: `${row.unlocks}` }),
        el("td", { class: "mono-cell", text: `${t.hours}h` }),
        el("td", {}, [
          el("button", {
            type: "button",
            class: `btn btn-sm ${isMastered ? "btn-ghost" : "btn-primary"}`,
            text: isMastered ? "Undo" : "Master",
            onClick: () => setTopicStatus(t.id, isMastered ? "not_started" : "mastered"),
          }),
        ]),
      ])
    );
  }
}

function renderInspector() {
  const allTopics = getAllTopics(state.customTopics);
  const workingTopics = getWorkingTopics();
  const topic = allTopics.find((t) => t.id === state.selectedId);
  if (!topic) {
    inspectorEl.hidden = true;
    workspace.classList.remove("has-inspector");
    return;
  }
  const { statuses } = computeNodeStatuses(workingTopics, state.progress);
  const chains = getDependencyChains(workingTopics, topic.id);
  const cpm = computeCriticalPath(workingTopics, state.progress);
  const savedStatus = state.progress[topic.id] || "not_started";
  const effectiveStatus = statuses.get(topic.id) || savedStatus;

  const metaEl = document.getElementById("insp-meta");
  while (metaEl.firstChild) metaEl.removeChild(metaEl.firstChild);
  metaEl.appendChild(el("span", { text: `${topic.code} · R${topic.ring} · ${topic.domain}` }));
  metaEl.appendChild(el("span", { class: `status-badge is-${effectiveStatus}`, text: statusLabel(effectiveStatus) }));
  if (cpm.pathSet.has(topic.id)) {
    metaEl.appendChild(el("span", { class: "crit-tag", text: "Critical Path" }));
  }

  document.getElementById("insp-title").textContent = topic.title;
  document.getElementById("insp-summary").textContent = topic.summary;

  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.setStatus === savedStatus);
  });

  const kpisEl = document.getElementById("insp-kpis");
  while (kpisEl.firstChild) kpisEl.removeChild(kpisEl.firstChild);
  const kpis = [
    ["Est. Hours", `${topic.hours}h`],
    ["Difficulty", difficultyStars(topic.difficulty)],
    ["Unlocks", `${chains.downstream.size} topics`],
  ];
  for (const [k, v] of kpis) {
    kpisEl.appendChild(
      el("div", { class: "insp-kpi" }, [
        el("div", { class: "insp-kpi-label", text: k }),
        el("div", { class: "insp-kpi-val", text: v }),
      ])
    );
  }

  // Prerequisites
  const prereqsEl = document.getElementById("insp-prereqs");
  while (prereqsEl.firstChild) prereqsEl.removeChild(prereqsEl.firstChild);
  document.getElementById("insp-prereq-count").textContent = String(chains.directPrereqs.length);
  if (chains.directPrereqs.length === 0) {
    prereqsEl.appendChild(el("span", { class: "chip-empty", text: "No prerequisites — start anytime." }));
  } else {
    for (const pid of chains.directPrereqs) {
      const pTopic = allTopics.find((t) => t.id === pid);
      if (!pTopic) continue;
      const done = state.progress[pid] === "mastered";
      prereqsEl.appendChild(
        el("button", {
          type: "button",
          class: `nav-chip ${done ? "is-done" : "is-missing"}`,
          text: `${done ? "✓" : "○"} ${pTopic.title}`,
          onClick: () => selectTopic(pid, { openInspector: true }),
        })
      );
    }
  }

  // Unlocks
  const unlocksEl = document.getElementById("insp-unlocks");
  while (unlocksEl.firstChild) unlocksEl.removeChild(unlocksEl.firstChild);
  document.getElementById("insp-unlock-count").textContent = String(chains.directUnlocks.length);
  if (chains.directUnlocks.length === 0) {
    unlocksEl.appendChild(el("span", { class: "chip-empty", text: "Frontier capstone topic." }));
  } else {
    for (const uid of chains.directUnlocks) {
      const uTopic = allTopics.find((t) => t.id === uid);
      if (!uTopic) continue;
      unlocksEl.appendChild(
        el("button", {
          type: "button",
          class: "nav-chip",
          text: `→ ${uTopic.title}`,
          onClick: () => selectTopic(uid, { openInspector: true }),
        })
      );
    }
  }

  // Milestones
  const mWrap = document.getElementById("insp-milestones-wrap");
  const mList = document.getElementById("insp-milestones");
  while (mList.firstChild) mList.removeChild(mList.firstChild);
  const doneSet = new Set(state.milestonesDone[topic.id] || []);
  mWrap.hidden = topic.milestones.length === 0;
  document.getElementById("insp-milestone-count").textContent = `${doneSet.size}/${topic.milestones.length}`;
  topic.milestones.forEach((m, idx) => {
    const checked = doneSet.has(idx);
    const cb = el("input", {
      type: "checkbox",
      checked,
      onChange: () => {
        const cur = new Set(state.milestonesDone[topic.id] || []);
        if (cb.checked) cur.add(idx);
        else cur.delete(idx);
        state.milestonesDone[topic.id] = Array.from(cur);
        persist();
        renderInspector();
      },
    });
    mList.appendChild(el("li", { class: `milestone-item${checked ? " is-done" : ""}` }, [el("label", {}, [cb, el("span", { text: m })])]));
  });

  // Timer readout
  renderTimerUi();

  // Resources
  const rWrap = document.getElementById("insp-resources-wrap");
  const rList = document.getElementById("insp-resources");
  while (rList.firstChild) rList.removeChild(rList.firstChild);
  rWrap.hidden = topic.resources.length === 0;
  for (const res of topic.resources) {
    rList.appendChild(
      el(
        "a",
        {
          href: res.url,
          target: "_blank",
          rel: "noopener noreferrer",
          class: "resource-link",
        },
        [el("span", { text: res.title }), el("span", { class: "resource-arrow", text: "↗" })]
      )
    );
  }

  // Notes
  document.getElementById("insp-notes").value = state.notes[topic.id] || "";
  document.getElementById("insp-custom-actions").hidden = !topic.isCustom;
}

function formatClock(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function renderTimerUi() {
  const clock = formatClock(timerSeconds);
  document.getElementById("timer-display").textContent = clock;
  document.getElementById("btn-timer-start").textContent = timerRunning ? "Pause" : "Start";
  const soundBtn = document.getElementById("btn-sound-toggle");
  soundBtn.textContent = state.soundEnabled ? "Chime On" : "Muted";
  soundBtn.setAttribute("aria-pressed", state.soundEnabled ? "true" : "false");

  const activeId = state.selectedId || timerTopicId;
  const mins = Math.max(0, Number(state.loggedMinutes[activeId] || 0));
  document.getElementById("timer-logged").textContent = `${mins}m logged on this topic`;

  const pill = document.getElementById("floating-timer-pill");
  const showPill = timerRunning || (timerSeconds < timerInitialSeconds && timerSeconds > 0);
  pill.hidden = !showPill;
  document.getElementById("floating-timer-text").textContent = clock;
}

function toggleTimer() {
  if (timerRunning) {
    clearInterval(timerInterval);
    timerRunning = false;
    renderTimerUi();
    return;
  }
  timerTopicId = state.selectedId || timerTopicId || getWorkingTopics()[0]?.id || null;
  timerRunning = true;
  timerInterval = setInterval(() => {
    timerSeconds = Math.max(0, timerSeconds - 1);
    if (timerSeconds === 0) {
      clearInterval(timerInterval);
      timerRunning = false;
      const loggedMin = Math.round(timerInitialSeconds / 60);
      if (timerTopicId) {
        state.loggedMinutes[timerTopicId] = (state.loggedMinutes[timerTopicId] || 0) + loggedMin;
        persist();
      }
      playFocusChime();
      showToast(`Focus session complete! Logged ${loggedMin}m.`);
      timerSeconds = timerInitialSeconds;
    }
    renderTimerUi();
  }, 1000);
  renderTimerUi();
}

function renderAll() {
  if (state.view === "orbit") renderOrbit();
  if (state.view === "timeline") renderTimeline();
  if (state.view === "matrix") renderMatrix();
  if (state.selectedId && !inspectorEl.hidden) renderInspector();
}

/* ---------- MODALS ---------- */
let lastFocusedBeforeModal = null;

function openModal(id) {
  closeAllModals(false);
  lastFocusedBeforeModal = document.activeElement;
  document.getElementById(id).hidden = false;
}

function closeAllModals(restoreFocus = true) {
  document.querySelectorAll(".modal-backdrop").forEach((m) => {
    m.hidden = true;
  });
  if (restoreFocus && lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === "function") {
    lastFocusedBeforeModal.focus();
  }
}

/* Command Palette */
function buildCmdEntries(query) {
  const q = query.trim().toLowerCase();
  const topics = getAllTopics(state.customTopics);
  const actions = [
    { label: "Switch View: Orbit Observatory", sub: "View", run: () => setView("orbit") },
    { label: "Switch View: Era Timeline Strip", sub: "View", run: () => setView("timeline") },
    { label: "Switch View: Focus Matrix Ledger", sub: "View", run: () => setView("matrix") },
    { label: "Calibrate Prior Knowledge", sub: "Wizard", run: openCalibrateModal },
    { label: "Add Custom Topic & Prerequisites", sub: "DAG", run: () => openTopicModal(null) },
    { label: "Share & Export Syllabus", sub: "Export", run: openExportModal },
    { label: "Toggle Critical Path Spine", sub: "C", run: toggleCritical },
    { label: "Jump to Highest-Leverage Ready Topic", sub: "Next", run: jumpToNextReady },
    { label: "Reset Orbital Camera", sub: "R", run: resetCamera },
  ];
  const trackEntries = TRACKS.map((tr) => ({
    label: `Track: ${tr.name}`,
    sub: tr.tag,
    run: () => {
      state.trackId = tr.id;
      persist();
      renderAll();
    },
  }));
  const topicEntries = topics.map((t) => ({
    label: `${t.title} (${t.code})`,
    sub: `R${t.ring} · ${t.hours}h`,
    run: () => {
      if (!getWorkingTopics().some((x) => x.id === t.id)) state.trackId = "full-cs";
      selectTopic(t.id, { openInspector: true });
      renderAll();
    },
  }));

  const combined = [...topicEntries, ...actions, ...trackEntries];
  return q ? combined.filter((e) => e.label.toLowerCase().includes(q) || e.sub.toLowerCase().includes(q)).slice(0, 14) : combined.slice(0, 12);
}

function renderCmdList() {
  const list = document.getElementById("cmd-list");
  while (list.firstChild) list.removeChild(list.firstChild);
  cmdItems.forEach((item, idx) => {
    const btn = el(
      "button",
      {
        type: "button",
        class: `cmd-item${idx === cmdActiveIdx ? " is-active" : ""}`,
        role: "option",
        onClick: () => {
          closeAllModals(false);
          item.run();
        },
      },
      [el("span", { text: item.label }), el("span", { class: "cmd-item-sub", text: item.sub })]
    );
    list.appendChild(el("li", {}, [btn]));
  });
  if (cmdItems.length === 0) {
    list.appendChild(el("li", { class: "chip-empty", style: "padding:16px;text-align:center;", text: "No matching topics or commands." }));
  }
}

function openCmdPalette() {
  openModal("modal-cmd");
  const input = document.getElementById("cmd-input");
  input.value = "";
  cmdActiveIdx = 0;
  cmdItems = buildCmdEntries("");
  renderCmdList();
  input.focus();
}

/* Calibrate Modal */
function openCalibrateModal() {
  draftMastered = new Set(Object.entries(state.progress).filter(([, s]) => s === "mastered").map(([id]) => id));
  draftStudying = new Set(Object.entries(state.progress).filter(([, s]) => s === "studying").map(([id]) => id));
  draftProfileId = null;
  renderCalibrateUi();
  openModal("modal-calibrate");
}

function renderCalibrateUi() {
  const pg = document.getElementById("profile-grid");
  while (pg.firstChild) pg.removeChild(pg.firstChild);
  for (const prof of DIAGNOSTIC_PROFILES) {
    pg.appendChild(
      el(
        "button",
        {
          type: "button",
          class: `profile-card${draftProfileId === prof.id ? " is-active" : ""}`,
          onClick: () => {
            draftProfileId = prof.id;
            draftMastered = new Set(prof.mastered);
            draftStudying = new Set(prof.studying);
            renderCalibrateUi();
          },
        },
        [el("strong", { text: prof.label }), el("span", { text: prof.detail })]
      )
    );
  }

  const ft = document.getElementById("foundation-toggles");
  while (ft.firstChild) ft.removeChild(ft.firstChild);
  const core = getAllTopics([]).filter((t) => t.ring <= 2);
  for (const t of core) {
    const on = draftMastered.has(t.id);
    ft.appendChild(
      el("button", {
        type: "button",
        class: `toggle-chip${on ? " is-on" : ""}`,
        text: `${on ? "✓" : "+"} ${t.shortTitle}`,
        onClick: () => {
          draftProfileId = null;
          if (draftMastered.has(t.id)) draftMastered.delete(t.id);
          else {
            draftMastered.add(t.id);
            draftStudying.delete(t.id);
          }
          renderCalibrateUi();
        },
      })
    );
  }

  document.getElementById("calibrate-preview").textContent = `${draftMastered.size} topic${draftMastered.size === 1 ? "" : "s"} marked mastered`;
}

/* Custom Topic Modal */
function openTopicModal(editTopicId = null) {
  const all = getAllTopics(state.customTopics);
  const existing = editTopicId ? state.customTopics.find((t) => t.id === editTopicId) : null;
  document.getElementById("topic-modal-title").textContent = existing ? "Edit Custom Topic" : "Add Custom Topic";
  document.getElementById("topic-edit-id").value = existing ? existing.id : "";
  document.getElementById("topic-title").value = existing ? existing.title : "";
  document.getElementById("topic-short").value = existing ? existing.shortTitle : "";
  document.getElementById("topic-code").value = existing ? existing.code : "AI-510";
  document.getElementById("topic-ring").value = String(existing ? existing.ring : 4);
  document.getElementById("topic-hours").value = String(existing ? existing.hours : 32);
  document.getElementById("topic-domain").value = existing ? existing.domain : "AI";
  document.getElementById("topic-difficulty").value = String(existing ? existing.difficulty : 3);
  document.getElementById("topic-summary").value = existing ? existing.summary : "";
  const errEl = document.getElementById("topic-form-error");
  errEl.hidden = true;

  const picker = document.getElementById("topic-prereq-picker");
  while (picker.firstChild) picker.removeChild(picker.firstChild);
  const preSet = new Set(existing ? existing.prereqs : []);
  for (const t of all) {
    if (existing && t.id === existing.id) continue;
    picker.appendChild(
      el("label", { class: "prereq-opt" }, [
        el("input", { type: "checkbox", name: "prereq", value: t.id, checked: preSet.has(t.id) }),
        el("span", { text: `${t.shortTitle} (R${t.ring})` }),
      ])
    );
  }
  openModal("modal-topic");
  document.getElementById("topic-title").focus();
}

/* Share & Export Modal */
function openExportModal() {
  const hash = encodePlanToHash({
    trackId: state.trackId,
    hoursPerWeek: state.hoursPerWeek,
    progress: state.progress,
    customTopics: state.customTopics,
  });
  const base = window.location.href.split("#")[0];
  document.getElementById("share-url-input").value = `${base}#${hash}`;
  document.getElementById("export-error").hidden = true;
  openModal("modal-export");
}

function toggleCritical() {
  state.showCritical = !state.showCritical;
  if (state.showCritical && state.selectedId) {
    // Let the full critical-path spine shine cleanly across the constellation
    selectTopic(null, { openInspector: false });
  } else {
    renderAll();
  }
  showToast(state.showCritical ? "Critical path spine highlighted." : "Critical path overlay hidden.");
}

function jumpToNextReady() {
  const recs = getRecommendedNext(getWorkingTopics(), state.progress, 1);
  if (recs.length === 0) {
    showToast("No pending topics — track complete!");
    return;
  }
  selectTopic(recs[0].topic.id, { openInspector: true });
}

/* ---------- EVENT WIRING ---------- */
document.getElementById("btn-brand-reset").addEventListener("click", () => {
  state.ringFilter = null;
  setView("orbit");
  resetCamera();
});

document.querySelectorAll(".view-tab").forEach((btn) => {
  btn.addEventListener("click", () => setView(btn.dataset.view));
});

document.getElementById("btn-cmd").addEventListener("click", openCmdPalette);
document.getElementById("btn-calibrate").addEventListener("click", openCalibrateModal);
document.getElementById("btn-add-topic").addEventListener("click", () => openTopicModal(null));
document.getElementById("btn-matrix-add").addEventListener("click", () => openTopicModal(null));
document.getElementById("btn-export").addEventListener("click", openExportModal);
document.getElementById("btn-shortcuts").addEventListener("click", () => openModal("modal-shortcuts"));
document.getElementById("btn-close-inspector").addEventListener("click", () => selectTopic(null, { openInspector: false }));
document.getElementById("btn-toast-undo").addEventListener("click", applyUndo);

document.getElementById("btn-zoom-in").addEventListener("click", () => {
  camera.scale = Math.min(2.1, camera.scale + 0.14);
  renderOrbit();
});
document.getElementById("btn-zoom-out").addEventListener("click", () => {
  camera.scale = Math.max(0.45, camera.scale - 0.14);
  renderOrbit();
});
document.getElementById("btn-zoom-reset").addEventListener("click", resetCamera);
document.getElementById("btn-critical-toggle").addEventListener("click", toggleCritical);
document.getElementById("btn-next-ready").addEventListener("click", jumpToNextReady);

document.getElementById("btn-dismiss-hint").addEventListener("click", () => {
  document.getElementById("onboarding-chip").hidden = true;
  try {
    localStorage.setItem(HINT_KEY, "1");
  } catch {
    // ignore
  }
});

// Inspector controls
document.querySelectorAll(".seg-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (!state.selectedId) return;
    setTopicStatus(state.selectedId, btn.dataset.setStatus);
  });
});

document.getElementById("btn-timer-start").addEventListener("click", toggleTimer);
document.getElementById("btn-timer-reset").addEventListener("click", () => {
  clearInterval(timerInterval);
  timerRunning = false;
  timerSeconds = timerInitialSeconds;
  renderTimerUi();
});
document.getElementById("timer-preset").addEventListener("change", (e) => {
  clearInterval(timerInterval);
  timerRunning = false;
  timerInitialSeconds = Number(e.target.value) * 60;
  timerSeconds = timerInitialSeconds;
  renderTimerUi();
});
document.getElementById("btn-sound-toggle").addEventListener("click", () => {
  state.soundEnabled = !state.soundEnabled;
  persist();
  renderTimerUi();
});
document.getElementById("floating-timer-pill").addEventListener("click", () => {
  if (timerTopicId) selectTopic(timerTopicId, { openInspector: true });
});

let notesSaveTimer = null;
document.getElementById("insp-notes").addEventListener("input", (e) => {
  if (!state.selectedId) return;
  const ind = document.getElementById("notes-save-indicator");
  ind.textContent = "Saving…";
  clearTimeout(notesSaveTimer);
  const val = e.target.value.slice(0, 4000);
  notesSaveTimer = setTimeout(() => {
    state.notes[state.selectedId] = val;
    persist();
    ind.textContent = "Saved locally";
  }, 220);
});

document.getElementById("btn-edit-custom").addEventListener("click", () => {
  if (state.selectedId) openTopicModal(state.selectedId);
});
document.getElementById("btn-delete-custom").addEventListener("click", () => {
  const id = state.selectedId;
  if (!id) return;
  const prev = cloneUndoState();
  state.customTopics = state.customTopics.filter((t) => t.id !== id);
  state.customTopics = state.customTopics.map((t) => ({ ...t, prereqs: (t.prereqs || []).filter((p) => p !== id) }));
  delete state.progress[id];
  selectTopic(null, { openInspector: false });
  persist();
  renderAll();
  showToast("Custom topic removed.", prev);
});

// Timeline controls
document.getElementById("pace-slider").addEventListener("input", (e) => {
  state.hoursPerWeek = Math.max(3, Math.min(40, Number(e.target.value) || 10));
  persist();
  renderTimeline();
  renderHudMetrics(getWorkingTopics(), computeTelemetry(getWorkingTopics(), state.progress, state.loggedMinutes));
});
document.querySelectorAll(".mini-pill").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.hoursPerWeek = Number(btn.dataset.pace) || 10;
    persist();
    renderTimeline();
  });
});

document.getElementById("btn-tl-prev").addEventListener("click", () => {
  document.getElementById("timeline-strip").scrollBy({ left: -320, behavior: "smooth" });
});
document.getElementById("btn-tl-next").addEventListener("click", () => {
  document.getElementById("timeline-strip").scrollBy({ left: 320, behavior: "smooth" });
});

// Matrix controls
document.getElementById("matrix-search").addEventListener("input", (e) => {
  state.matrixSearch = e.target.value;
  renderMatrix();
});
document.getElementById("matrix-sort").addEventListener("change", (e) => {
  state.matrixSort = e.target.value;
  renderMatrix();
});
document.querySelectorAll("#matrix-status-filters .filter-pill").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.matrixStatus = btn.dataset.status;
    document.querySelectorAll("#matrix-status-filters .filter-pill").forEach((b) => b.classList.toggle("is-active", b === btn));
    renderMatrix();
  });
});
document.getElementById("btn-clear-filters").addEventListener("click", () => {
  state.matrixSearch = "";
  state.matrixStatus = "all";
  document.getElementById("matrix-search").value = "";
  document.querySelectorAll("#matrix-status-filters .filter-pill").forEach((b) => b.classList.toggle("is-active", b.dataset.status === "all"));
  renderMatrix();
});
document.getElementById("btn-matrix-reset").addEventListener("click", () => {
  const prev = cloneUndoState();
  state.progress = {};
  persist();
  renderAll();
  showToast("Progress reset for all topics.", prev);
});

// Modal closers
document.querySelectorAll("[data-close-modal]").forEach((btn) => {
  btn.addEventListener("click", () => closeAllModals());
});
document.querySelectorAll(".modal-backdrop").forEach((bd) => {
  bd.addEventListener("click", (e) => {
    if (e.target === bd) closeAllModals();
  });
});

// Command Palette keyboard navigation
document.getElementById("cmd-input").addEventListener("input", (e) => {
  cmdActiveIdx = 0;
  cmdItems = buildCmdEntries(e.target.value);
  renderCmdList();
});
document.getElementById("cmd-input").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    cmdActiveIdx = Math.min(Math.max(0, cmdItems.length - 1), cmdActiveIdx + 1);
    renderCmdList();
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    cmdActiveIdx = Math.max(0, cmdActiveIdx - 1);
    renderCmdList();
  } else if (e.key === "Enter" && cmdItems[cmdActiveIdx]) {
    e.preventDefault();
    const chosen = cmdItems[cmdActiveIdx];
    closeAllModals(false);
    chosen.run();
  }
});

// Apply Calibration
document.getElementById("btn-apply-calibrate").addEventListener("click", () => {
  const prev = cloneUndoState();
  const nextProg = {};
  for (const id of draftMastered) nextProg[id] = "mastered";
  for (const id of draftStudying) if (!nextProg[id]) nextProg[id] = "studying";
  state.progress = nextProg;
  persist();
  closeAllModals(false);
  setView("orbit");
  renderAll();
  resetCamera();
  showToast(`Frontier calibrated (${draftMastered.size} mastered).`, prev);
});

// Custom Topic Form Submit (Cycle-Safe Validation)
document.getElementById("form-topic").addEventListener("submit", (e) => {
  e.preventDefault();
  const errEl = document.getElementById("topic-form-error");
  const title = document.getElementById("topic-title").value.trim();
  if (!title) {
    errEl.textContent = "Please provide a topic title.";
    errEl.hidden = false;
    return;
  }
  const editId = document.getElementById("topic-edit-id").value;
  const id = editId || `custom-${slugifyId(title) || Date.now()}`;
  const prereqs = Array.from(document.querySelectorAll('#topic-prereq-picker input[name="prereq"]:checked')).map((c) => c.value);
  const candidate = {
    id,
    title,
    shortTitle: (document.getElementById("topic-short").value.trim() || title).slice(0, 16),
    code: (document.getElementById("topic-code").value.trim() || "CUS-100").slice(0, 12),
    ring: Number(document.getElementById("topic-ring").value),
    hours: Math.max(4, Math.min(200, Number(document.getElementById("topic-hours").value) || 24)),
    difficulty: Number(document.getElementById("topic-difficulty").value),
    domain: (document.getElementById("topic-domain").value.trim() || "Custom").slice(0, 24),
    summary: document.getElementById("topic-summary").value.trim() || "Custom learner-defined topic.",
    prereqs,
    milestones: [],
    resources: [],
    isCustom: true,
  };

  if (wouldCreateCycle(getAllTopics(state.customTopics), candidate)) {
    errEl.textContent = "Invalid dependency: those prerequisites would create a circular cycle.";
    errEl.hidden = false;
    return;
  }

  if (editId) {
    state.customTopics = state.customTopics.map((t) => (t.id === editId ? candidate : t));
  } else {
    state.customTopics = [...state.customTopics, candidate];
  }
  persist();
  closeAllModals(false);
  selectTopic(id, { openInspector: true });
  renderAll();
  showToast(editId ? `Updated ${title}.` : `Added ${title} to Orbit.`);
});

// Share & Exports
document.getElementById("btn-copy-share").addEventListener("click", async () => {
  const val = document.getElementById("share-url-input").value;
  try {
    await navigator.clipboard.writeText(val);
    showToast("Shareable roadmap link copied!");
  } catch {
    document.getElementById("share-url-input").select();
    showToast("Link selected — press Ctrl/Cmd+C to copy.");
  }
});
document.getElementById("btn-exp-ics").addEventListener("click", () => {
  downloadBlob(exportSyllabusIcs(getWorkingTopics(), state.progress, state.hoursPerWeek), "orbitsyllabus-schedule.ics", "text/calendar;charset=utf-8");
  showToast("Exported RFC 5545 calendar schedule (.ics).");
});
document.getElementById("btn-exp-md").addEventListener("click", async () => {
  const md = exportSyllabusMarkdown(getWorkingTopics(), state.progress, getActiveTrack(state.trackId).name, state.hoursPerWeek);
  try {
    await navigator.clipboard.writeText(md);
    showToast("Markdown checklist copied to clipboard!");
  } catch {
    downloadBlob(md, "orbitsyllabus-checklist.md", "text/markdown;charset=utf-8");
    showToast("Downloaded Markdown checklist.");
  }
});
document.getElementById("btn-exp-csv").addEventListener("click", () => {
  downloadBlob(exportSyllabusCsv(getWorkingTopics(), state.progress, state.hoursPerWeek), "orbitsyllabus-syllabus.csv", "text/csv;charset=utf-8");
  showToast("Downloaded formula-safe CSV export.");
});
document.getElementById("btn-exp-json").addEventListener("click", () => {
  const bundle = JSON.stringify(
    {
      version: 1,
      trackId: state.trackId,
      hoursPerWeek: state.hoursPerWeek,
      progress: state.progress,
      customTopics: state.customTopics,
      notes: state.notes,
      milestonesDone: state.milestonesDone,
      loggedMinutes: state.loggedMinutes,
    },
    null,
    2
  );
  downloadBlob(bundle + "\n", "orbitsyllabus-backup.json", "application/json");
  showToast("Downloaded JSON backup.");
});
document.getElementById("btn-exp-print").addEventListener("click", () => {
  closeAllModals(false);
  setView("timeline");
  setTimeout(() => window.print(), 120);
});
document.getElementById("input-import-json").addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const errEl = document.getElementById("export-error");
  const reader = new FileReader();
  reader.onload = () => {
    const res = validateImportBundle(String(reader.result || ""));
    if (!res.ok) {
      errEl.textContent = res.error;
      errEl.hidden = false;
      return;
    }
    const prev = cloneUndoState();
    state = { ...state, ...res.state };
    persist();
    closeAllModals();
    renderAll();
    showToast("Backup restored cleanly.", prev);
  };
  reader.readAsText(file);
  e.target.value = "";
});

// Pointer pan & wheel zoom on Orbital canvas
let drag = null;
orbitCanvasWrap.addEventListener("pointerdown", (e) => {
  if (e.target.closest(".orbit-node")) return;
  drag = { startX: e.clientX, startY: e.clientY, camX: camera.x, camY: camera.y };
  orbitCanvasWrap.classList.add("is-dragging");
  orbitCanvasWrap.setPointerCapture(e.pointerId);
});
orbitCanvasWrap.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const rect = orbitCanvasWrap.getBoundingClientRect();
  const unitPerPx = 1180 / Math.max(300, Math.min(rect.width, rect.height));
  camera.x = drag.camX + (e.clientX - drag.startX) * unitPerPx;
  camera.y = drag.camY + (e.clientY - drag.startY) * unitPerPx;
  renderOrbit();
});
const endDrag = () => {
  drag = null;
  orbitCanvasWrap.classList.remove("is-dragging");
};
orbitCanvasWrap.addEventListener("pointerup", endDrag);
orbitCanvasWrap.addEventListener("pointercancel", endDrag);
orbitCanvasWrap.addEventListener("click", (e) => {
  if (!e.target.closest(".orbit-node") && state.selectedId) {
    selectTopic(null, { openInspector: false });
  }
});
orbitCanvasWrap.addEventListener(
  "wheel",
  (e) => {
    if (!e.ctrlKey && !e.metaKey && state.view === "orbit") {
      // Gentle scroll zoom inside orbit stage
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.07 : 0.07;
      camera.scale = Math.max(0.45, Math.min(2.1, camera.scale + delta));
      renderOrbit();
    }
  },
  { passive: false }
);

// Global Keyboard Shortcuts
document.addEventListener("keydown", (e) => {
  const tag = (document.activeElement?.tagName || "").toLowerCase();
  const typing = tag === "input" || tag === "textarea" || tag === "select";

  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    openCmdPalette();
    return;
  }
  if (e.key === "Escape") {
    const anyModalOpen = Array.from(document.querySelectorAll(".modal-backdrop")).some((m) => !m.hidden);
    if (anyModalOpen) closeAllModals();
    else if (state.selectedId) selectTopic(null, { openInspector: false });
    return;
  }
  if (typing) return;

  if (e.key === "/") {
    e.preventDefault();
    openCmdPalette();
  } else if (e.key === "?") {
    e.preventDefault();
    const m = document.getElementById("modal-shortcuts");
    if (m.hidden) openModal("modal-shortcuts");
    else closeAllModals();
  } else if (e.key.toLowerCase() === "g") {
    const order = ["orbit", "timeline", "matrix"];
    setView(order[(order.indexOf(state.view) + 1) % order.length]);
  } else if (e.key.toLowerCase() === "r" && state.view === "orbit") {
    resetCamera();
  } else if (e.key.toLowerCase() === "c") {
    toggleCritical();
  } else if (e.key.toLowerCase() === "m" && state.selectedId) {
    setTopicStatus(state.selectedId, state.progress[state.selectedId] === "mastered" ? "not_started" : "mastered");
  } else if (e.key.toLowerCase() === "s" && state.selectedId) {
    setTopicStatus(state.selectedId, "studying");
  } else if (e.key === "0") {
    state.ringFilter = null;
    renderAll();
  } else if (["1", "2", "3", "4", "5"].includes(e.key)) {
    state.ringFilter = Number(e.key) - 1;
    renderAll();
  }
});

// Resize listener keeps camera responsive
let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (state.view === "orbit") resetCamera();
  }, 150);
});

// Initial boot
try {
  if (localStorage.getItem(HINT_KEY) === "1") {
    document.getElementById("onboarding-chip").hidden = true;
  }
} catch {
  // ignore
}

resetCamera();
setView("orbit");
if (window.location.hash.includes("plan=")) {
  showToast("Loaded shared roadmap from URL link.");
}
