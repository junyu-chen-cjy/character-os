"use strict";

const { createHash } = require("node:crypto");
const { boundedString: text, fail, subset } = require("./domain");
const { scopePaths } = require("../agent-integration/goal-evidence");

const protocols = ["independent", "debate", "peer-review", "adversarial", "synthesis"];
const sources = ["observation", "computation", "external", "hypothesis", "judgment", "inference"];
const actions = ["ask", "challenge", "counterexample", "evidence", "review", "reply", "revise", "dissent"];
const requestKinds = ["collect", "experiment", "inspect", "implement", "verify", "repair"];

function count(n, min, max) {
  if (!Number.isSafeInteger(n) || n < min || n > max) fail("SOCIETY_LIMIT");
  return n;
}

function policyFor(spec, scope) {
  const modes = subset(spec.protocols ?? ["independent", "debate"], protocols);
  const audit = modes.includes("peer-review");
  if (spec.stage && !["before-plan", "after-work"].includes(spec.stage)) fail("SOCIETY_INPUT");
  if (spec.choices) count(spec.choices.length, 1, 12);
  const seats = spec.participants;
  if (!Array.isArray(seats) || !modes.length) fail("SOCIETY_INPUT");
  count(seats.length, audit ? 2 : 1, 10);
  const participants = seats.map(p => ({
    role: text(p.role, 90), mission: text(p.mission, 600), brief: text(p.brief ?? "", 800, true),
    group: text(p.group ?? "main", 50), invite: p.invite !== false, request: p.request !== false,
  }));
  const topology = spec.topology ?? "direct";
  if (!["central", "direct", "plenary", "panels"].includes(topology)) fail("SOCIETY_INPUT");
  const catalog = (spec.catalog ?? []).map(item => {
    const paths = scopePaths(item.paths);
    const read = !["implement", "repair"].includes(item.kind);
    if (!requestKinds.includes(item.kind) || !scope.nativeClients.includes(item.client) || !paths.length || paths.length > 2) fail("PERMISSION_SCOPE");
    subset(paths, read ? scope.verifyPaths : scope.writePaths);
    return { kind: item.kind, client: item.client, paths, read, instruction: text(item.instruction, 1000) };
  });
  count(catalog.length, 0, 6);
  if (new Set(catalog.map(item => item.kind)).size !== catalog.length) fail("SOCIETY_INPUT");
  return {
    choices: (audit ? ["pass", "fail", "unknown"] : spec.choices ?? []).map(value => text(value, 100)),
    topic: text(spec.topic ?? scope.objective, 1200), protocols: modes, participants, audit, topology, catalog,
    crossGroup: spec.crossGroup === true, values: spec.values === true,
    maxParticipants: count(spec.maxParticipants ?? seats.length + 2, seats.length, 12),
    maxTopics: count(spec.maxTopics ?? 2, 0, 5), maxRounds: count(spec.maxRounds ?? 4, 1, 8),
    maxRequests: count(spec.maxRequests ?? (catalog.length || scope.maxRevisions), 0, 6),
    validator: text(spec.validator ?? scope.verifier, 80),
  };
}

function evidenceRows(rows) {
  if (!Array.isArray(rows) || rows.length > 16) fail("INVALID_EVIDENCE");
  const ids = new Set();
  return rows.map(row => {
    const id = text(row.id, 64);
    if (ids.has(id) || !sources.includes(row.kind)) fail("INVALID_EVIDENCE");
    ids.add(id);
    return { id, source: text(row.source, 240), kind: row.kind, text: text(row.text, 3200),
      ...(row.artifact ? { artifact: { locator: text(row.artifact.locator, 240), digest: text(row.artifact.digest, 128) } } : {}) };
  });
}

function findingFor(item, member, claim) {
  if (!["blocker", "issue", "suggestion", "risk"].includes(item.severity)) fail("RESULT_REJECTED");
  const finding = { author: member.id, claim: claim.id, severity: item.severity, blocking: item.severity === "blocker",
    refs: claim.evidence };
  for (const key of ["issue", "location", "reproduce", "evidence", "impact", "fix"]) finding[key] = text(item[key], 400);
  return finding;
}

function compact(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function latest(s, member) {
  return s.claims.findLast(c => c.author === member.id);
}

function readClaim(api, s, member, value, input, taskId) {
  const packet = input.discussion;
  const previous = latest(s, member);
  const answer = text(value.answer, 240).trim();
  if (packet.choices.length && !packet.choices.includes(answer)) fail("RESULT_REJECTED");
  const reason = text(value.reason, 700);
  const allowed = packet.evidence.map(e => e.id);
  if (packet.check) allowed.push(packet.check.ref, "check");
  const refs = subset(value.refs ?? [], allowed);
  if (value.target && !packet.peers.some(p => p.claim === value.target)) fail("PERMISSION_SCOPE");
  const related = packet.peers.filter(peer => peer.claim && peer.claim === value.target);
  const claim = {
    id: "c" + (s.claims.length + 1), author: member.id, source: taskId, topic: member.topic, round: s.round,
    answer, reason, kind: ["judgment", "hypothesis"].includes(value.kind) ? value.kind : "inference",
    evidence: refs, verificationScope: "answer-only", assumption: compact(value.assumption, 250), question: compact(value.question, 250),
    risk: compact(value.risk, 250), next: compact(value.next, 250),
    supports: related.filter(peer => peer.answer === answer).map(peer => peer.claim),
    rebuts: related.filter(peer => peer.answer !== answer).map(peer => peer.claim),
    messages: input.messages.map(m => m.id), checkRef: packet.check?.ref ?? null,
    previous: previous?.id ?? null, current: true, verification: "unverified",
  };
  const boardRefs = [...new Set([...input.messages.flatMap(m => m.refs), ...related.map(p => p.ref),
    ...(claim.checkRef ? [claim.checkRef] : [])])];
  claim.ref = api.publish({ type: "hypothesis", claim: "inference", body: JSON.stringify({ answer, reason, refs }),
    refs: boardRefs, supersedes: previous?.ref });
  if (previous) {
    previous.current = false;
    if (previous.answer !== answer && (packet.choices.length || value.changed === true)) {
      const change = { author: member.id, from: previous.id, to: claim.id, reason, refs: boardRefs, round: s.round };
      s.revisions.push(change);
      api.event("revision", { sessionId: s.id, from: previous.id, to: claim.id });
    }
  }
  s.claims.push(claim);
  api.event("claim", { sessionId: s.id, claimId: claim.id, ref: claim.ref, round: s.round });
  if (s.audit && (packet.stage === "independent" || value.findings?.length)) {
    if (!["pass", "fail", "unknown"].includes(answer) || !refs.length || !Array.isArray(value.findings)
        || value.findings.length > 4 || (answer === "fail" && !value.findings.length)) fail("RESULT_REJECTED");
    if (packet.stage === "independent" && packet.evidence.some(e => e.artifact && !refs.includes(e.id))) fail("RESULT_REJECTED");
    for (const item of value.findings) s.findings.push(findingFor(item, member, claim));
  }
  if (value.request && member.request && requestKinds.includes(value.request) && packet.requests.includes(value.request)
      && !s.requests.some(r => r.kind === value.request)) {
    s.requests.push({ kind: value.request, claim: claim.id, author: member.id, state: "proposed" });
    api.event("request", { sessionId: s.id, kind: value.request, claim: claim.id });
  }
  if (member.invite && compact(value.invite, 180) && packet.mayInvite) {
    s.invitations.push({ by: member.id, subject: compact(value.invite, 180), replace: value.leave === true, claim: claim.id });
  }
  if (value.leave === true && !s.audit) member.leaving = true;
  api.remember(JSON.stringify({ answer, note: compact(value.note, 300), question: claim.question }).slice(0, 800));
  return claim;
}

function transmit(api, s, member, claim, action, input) {
  const { peers, broadcast } = input.discussion;
  if (!action || !peers.length || !actions.includes(action.type)) return;
  const targets = action.to === "all" && broadcast ? peers : peers.filter(peer => peer.key === action.to);
  if (!targets.length) fail("PERMISSION_SCOPE");
  const message = text(action.text, 540);
  const signature = createHash("sha256").update(
    [member.id, action.to, action.type, claim.answer, message].join("|").toLowerCase().replace(/\s+/g, " ")).digest("hex");
  if (s.exchanges.some(row => row.signature === signature)) return;
  const type = ["ask", "review"].includes(action.type) ? "information-request"
    : ["challenge", "counterexample", "dissent"].includes(action.type) ? "critique"
      : action.type === "reply" ? "task-response" : "evidence";
  const replyTo = targets.length === 1 ? input.messages.find(m => m.sender === targets[0].id)?.id : null;
  const addressed = targets.map(peer => peer.claim).filter(Boolean);
  const id = api.send({ type, to: action.to === "all" ? "group" : targets[0].id,
    key: claim.id, refs: [claim.ref], replyTo,
    body: JSON.stringify({ from: member.key, action: action.type, claim: claim.id, target: addressed, text: message }) });
  s.exchanges.push({ id, signature, round: s.round, from: member.id, to: targets.map(t => t.id),
    action: action.type, claim: claim.id, addressed, replyTo: replyTo ?? null });
}

function judgment(s, check, policy) {
  const current = s.claims.filter(c => c.current && !c.synthesis);
  const positions = [...new Set(current.map(c => c.answer))];
  const initial = s.claims.filter(c => c.round === 1);
  const agreement = initial.length > 1 && initial.every(c => c.answer === initial[0].answer);
  const verdicts = check.unavailable ? [] : [...new Set(check.facts.map(row => row.answer))];
  const objective = verdicts.length === 1 ? verdicts[0] : null;
  for (const c of s.claims) {
    c.verification = !objective ? "unverified" : c.answer === objective ? "verified" : "rejected";
    if (objective) c.verifiedBy = check.ref;
  }
  const conflicting = verdicts.length > 1;
  const missing = initial.length < s.minimum || s.failed.length > 0;
  const blocking = s.findings.filter(f => f.blocking);
  const split = positions.length > 1;
  const dissent = current.filter(c => objective ? c.answer !== objective : split);
  const consensus = agreement && objective && initial[0].answer !== objective ? "false-consensus"
    : conflicting ? "conflicting-evidence" : split ? policy.values ? "value-disagreement" : "investigable-disagreement"
      : objective && positions[0] === objective && current.length > 1 ? "supported-consensus"
        : current.length > 1 ? "tentative-consensus" : "individual";
  let outcome;
  if (missing) outcome = "execution-failed";
  else if (check.unavailable) outcome = "external-unavailable";
  else if (conflicting) outcome = "major-disagreement";
  else if (s.audit && blocking.length && objective === "pass") outcome = "major-disagreement";
  else if (s.audit && (blocking.length || objective === "fail")) outcome = "defect";
  else if (s.audit && (objective !== "pass" || current.some(c => c.answer !== "pass"))) outcome = "insufficient-evidence";
  else if (objective) outcome = "completed";
  else if (split && !policy.values) outcome = "major-disagreement";
  else outcome = policy.values && current.length ? "conditional" : "insufficient-evidence";
  const conclusion = objective ?? (outcome === "conditional" ? s.synthesis?.answer ?? (!split ? positions[0] : null) : null);
  const predictions = claims => claims.map(c => ({ claim: c.id, correct: objective ? c.answer === objective : null }));
  return { outcome, conclusion, consensus, initialAgreement: agreement, objective, keyEvidence: [check.ref],
    evaluation: { initial: predictions(initial), beforeCheck: predictions(s.claims.filter(c => !c.checkRef
      && !s.claims.some(other => !other.checkRef && other.previous === c.id))), final: predictions(current) },
    rejected: s.claims.filter(c => c.verification === "rejected").map(c => c.id),
    unverified: s.claims.filter(c => c.verification === "unverified").map(c => c.id),
    assumptions: s.claims.filter(c => c.assumption).map(c => ({ claim: c.id, text: c.assumption })),
    dissent: dissent.map(c => ({ author: c.author, claim: c.id, answer: c.answer })),
    risks: [...new Set(current.map(c => c.risk).filter(Boolean))],
    nextChecks: [...new Set(current.flatMap(c => [c.next, c.question]).filter(Boolean))],
    tasks: s.requests, findings: s.findings, synthesis: s.synthesis ?? null };
}

module.exports = { policyFor, evidenceRows, readClaim, transmit, latest, judgment };
