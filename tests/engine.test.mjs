import assert from "node:assert/strict";
import test from "node:test";
import { CORE_TOPICS, TRACKS } from "../curriculum.js";
import {
  buildEraTimeline,
  computeCriticalPath,
  computeNodeStatuses,
  computeOrbitalLayout,
  computeTelemetry,
  csvEscapeCell,
  decodePlanFromHash,
  encodePlanToHash,
  exportSyllabusCsv,
  exportSyllabusIcs,
  exportSyllabusMarkdown,
  filterTopicsForTrack,
  getAllTopics,
  getDependencyChains,
  getRecommendedNext,
  sanitizeHttpsUrl,
  topologicalSort,
  validateImportBundle,
  wouldCreateCycle,
} from "../engine.js";

test("Core CS curriculum DAG is completely acyclic with valid prerequisite IDs", () => {
  const all = getAllTopics();
  assert.ok(all.length >= 20, "Should ship at least 20 CS topics");
  const ids = new Set(all.map((t) => t.id));
  for (const t of all) {
    for (const p of t.prereqs) {
      assert.ok(ids.has(p), `Missing prerequisite ${p} referenced by ${t.id}`);
    }
    for (const r of t.resources) {
      assert.ok(r.url.startsWith("https://"), `Resource must use HTTPS: ${r.url}`);
      assert.ok(!r.url.includes("awwwards.com"), "Must never reference awwwards.com");
    }
  }
  const res = topologicalSort(all);
  assert.equal(res.hasCycle, false, `Cycle detected: ${res.cycleNodeIds.join(", ")}`);
  assert.equal(res.sortedIds.length, all.length);
});

test("Every career track produces a valid acyclic subgraph", () => {
  const all = getAllTopics();
  for (const tr of TRACKS) {
    const sub = filterTopicsForTrack(all, tr.id);
    assert.ok(sub.length >= 10, `Track ${tr.id} too small`);
    const topo = topologicalSort(sub);
    assert.equal(topo.hasCycle, false, `Track ${tr.id} contains a cycle`);
  }
});

test("Cycle detection rejects circular custom prerequisite edges", () => {
  const existing = getAllTopics();
  // Create a cycle: custom-a -> cs-foundations is fine; cs-foundations depending on transformers-llm creates cycle
  assert.equal(
    wouldCreateCycle(existing, { ...existing[0], id: "cs-foundations", prereqs: ["transformers-llm"] }),
    true
  );
  // Valid custom frontier topic
  assert.equal(
    wouldCreateCycle(existing, {
      id: "custom-diffusion",
      title: "Diffusion Models",
      prereqs: ["machine-learning", "linear-algebra"],
      isCustom: true,
    }),
    false
  );
});

test("Transitive upstream prerequisites and downstream unlocks resolve accurately", () => {
  const all = getAllTopics();
  const chains = getDependencyChains(all, "transformers-llm");
  assert.ok(chains.upstream.has("machine-learning"));
  assert.ok(chains.upstream.has("linear-algebra"));
  assert.ok(chains.upstream.has("discrete-math"));
  assert.ok(chains.downstream.has("agentic-systems"));
  assert.ok(chains.downstream.has("ai-safety-evals"));
});

test("Status derivation and recommender surface unlocked frontier cleanly", () => {
  const all = getAllTopics();
  const prog = { "cs-foundations": "mastered", "discrete-math": "mastered" };
  const { statuses, missingPrereqs } = computeNodeStatuses(all, prog);
  assert.equal(statuses.get("cs-foundations"), "mastered");
  assert.equal(statuses.get("data-structures"), "ready");
  assert.equal(statuses.get("probability-stats"), "ready");
  assert.equal(statuses.get("algorithms"), "locked");
  assert.deepEqual(missingPrereqs.get("algorithms"), ["data-structures"]);

  const recs = getRecommendedNext(all, prog, 4);
  assert.ok(recs.length === 4);
  assert.ok(recs.every((r) => r.status === "ready"));
});

test("Critical path and Era Timeline compute valid non-decreasing week spans", () => {
  const aiTopics = filterTopicsForTrack(getAllTopics(), "ai-llm");
  const cpm = computeCriticalPath(aiTopics, {});
  assert.ok(cpm.pathIds.length >= 4);
  assert.ok(cpm.totalHours > 100);

  const tl = buildEraTimeline(aiTopics, { "cs-foundations": "mastered" }, 12);
  assert.ok(tl.eras.length >= 4);
  assert.ok(tl.totalWeeks > 0);
  let prevEnd = 0;
  for (const era of tl.eras) {
    if (era.durationWeeks > 0) {
      assert.ok(era.startWeek >= prevEnd);
      prevEnd = era.endWeek;
    }
  }
});

test("Polar orbital layout assigns unique finite coordinates within viewBox", () => {
  const all = getAllTopics();
  const layout = computeOrbitalLayout(all, 1180);
  assert.equal(layout.positions.size, all.length);
  const posArr = Array.from(layout.positions.values());
  for (const p of posArr) {
    assert.ok(Number.isFinite(p.x) && p.x > 40 && p.x < 1140);
    assert.ok(Number.isFinite(p.y) && p.y > 40 && p.y < 1140);
  }
  for (let i = 0; i < posArr.length; i++) {
    for (let j = i + 1; j < posArr.length; j++) {
      const dist = Math.hypot(posArr[i].x - posArr[j].x, posArr[i].y - posArr[j].y);
      assert.ok(dist > 45, `Nodes ${posArr[i].id} and ${posArr[j].id} too close: ${dist}`);
    }
  }
});

test("Shareable URL hash codec round-trips safely and neutralizes prototype pollution", () => {
  const encoded = encodePlanToHash({
    trackId: "ai-llm",
    hoursPerWeek: 15,
    progress: { "cs-foundations": "mastered", "data-structures": "studying" },
    customTopics: [{ id: "custom-robotics", title: "Embodied AI", ring: 4, hours: 28, prereqs: ["agentic-systems"] }],
  });
  const decoded = decodePlanFromHash(`#${encoded}`);
  assert.ok(decoded);
  assert.equal(decoded.trackId, "ai-llm");
  assert.equal(decoded.hoursPerWeek, 15);
  assert.equal(decoded.progress["cs-foundations"], "mastered");
  assert.equal(decoded.progress["data-structures"], "studying");
  assert.equal(decoded.customTopics.length, 1);

  assert.equal(decodePlanFromHash("#plan=not-valid-base64!!!"), null);
});

test("CSV, Markdown, ICS exports and JSON import validator guard against injection & invalid graphs", () => {
  assert.equal(csvEscapeCell("=SUM(A1:A2)"), "'=SUM(A1:A2)");
  assert.equal(csvEscapeCell("+1+1"), "'+1+1");
  assert.equal(sanitizeHttpsUrl("javascript:alert(1)"), "");

  const topics = filterTopicsForTrack(getAllTopics(), "backend-arch");
  const csv = exportSyllabusCsv(topics, { "cs-foundations": "mastered" }, 10);
  assert.ok(csv.startsWith("Code,Topic,Ring,Domain,Era,Status"));

  const md = exportSyllabusMarkdown(topics, { "cs-foundations": "mastered" }, "Backend Architect", 10);
  assert.ok(md.includes("- [x] **CS Foundations**"));

  const ics = exportSyllabusIcs(topics, {}, 10, new Date(2027, 0, 1));
  assert.ok(ics.includes("BEGIN:VCALENDAR") && ics.includes("BEGIN:VEVENT") && ics.includes("END:VCALENDAR"));

  const badJson = validateImportBundle("{not json");
  assert.equal(badJson.ok, false);

  const cycleJson = validateImportBundle({
    customTopics: [
      { id: "a", title: "A", prereqs: ["b"] },
      { id: "b", title: "B", prereqs: ["a"] },
    ],
  });
  assert.equal(cycleJson.ok, false);

  const goodJson = validateImportBundle({
    trackId: "ai-llm",
    hoursPerWeek: 12,
    progress: { "cs-foundations": "mastered", __proto__: "mastered" },
    notes: { "cs-foundations": "Solid foundation." },
  });
  assert.equal(goodJson.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(goodJson.state.progress, "__proto__"), false);
  const telem = computeTelemetry(CORE_TOPICS, goodJson.state.progress);
  assert.equal(telem.mastered, 1);
});
