"use strict";

const { TASK_TYPES, STRATEGIES, CAUSES } = require("./experience-core");
const str = { type: "string" };
const choice = options => ({ type: "string", enum: options });
const fail = error => ({ status: "error", error });

function createExperienceTools({ experience, memory, store, getLang }) {
  const tools = {};
  const zh = () => /^zh/i.test(getLang?.() || "");
  function tool(name, description, properties, required, execute, prepareConfirmation) {
    tools[name] = { name, description,
      parameters: { type: "object", properties, required, additionalProperties: false },
      execute, ...(prepareConfirmation ? { prepareConfirmation, persistedConfirmation: true } : {}),
    };
  }
  function change(name, description, properties, required, prepare, apply) {
    tool(name, description, properties, required, (_args, ctx) => {
      if (ctx.chatMemoryDisabled || ctx.chatOrigin?.experienceAllowed === false) return fail("Experience is disabled in this chat.");
      const item = ctx.confirmation?.experienceChange;
      if (ctx.confirmation?.action !== "experience_change" || item?.operation !== name) return fail("Confirm the exact experience change.");
      ctx.signal?.throwIfAborted();
      try { return apply(item, ctx); } catch (err) { return fail(err.message); }
    }, async (args, ctx) => {
      if (ctx.chatMemoryDisabled) return fail("Experience is disabled in this chat.");
      try {
        const { preview, ...item } = prepare(args, ctx);
        return { confirm: { action: "experience_change", message: preview, experienceChange: { ...item, operation: name } } };
      } catch (err) { return fail(err.message); }
    });
  }

  change("record_task_feedback", "Record an explicit result rating, rework or failure-cause correction for an exact task. If no ID is given, only a unique completed task in the current chat may be selected. A reply alone is not proof of completion.",
    { task_id: str, verdict: choice(["accepted", "rejected"]), cause: choice(CAUSES), task_type: choice(TASK_TYPES),
      rework: { type: "boolean" } }, [], (args, ctx) => {
      const local = store.list().map(t => store.get(t.taskId)).filter(t => t.client
        && t.chatOrigin?.sessionId === ctx.sessionId && ["completed", "failed", "interrupted", "quota_exhausted"].includes(t.stage));
      const target = args.task_id ? store.get(args.task_id) : local.length === 1 ? local[0] : null;
      if (!target || !target.client || target.chatOrigin?.experienceAllowed === false || (target.chatOrigin?.sessionId !== ctx.sessionId
          && !ctx.originalRequest?.includes(target.taskId))) {
        throw new Error("Specify the exact task ID. No unambiguous eligible task was selected.");
      }
      const { verdict, cause, task_type: taskType, rework } = args;
      const feedback = { ...(verdict ? { verdict } : {}), ...(cause ? { cause } : {}),
        ...(taskType ? { taskType } : {}), ...(typeof rework === "boolean" ? { rework } : {}) };
      if (!Object.keys(feedback).length) throw new Error("Specify the rating or correction.");
      if (verdict === "accepted" && !(target.stage === "completed" && target.result && target.turnId)) {
        throw new Error("This task has no verified completed result.");
      }
      return { taskId: target.taskId, expected: target.experienceFeedback?.at,
        feedback, preview: [zh() ? "记录明确的任务反馈" : "Record task feedback", target.taskId, target.client,
          target.stage, ...Object.entries(feedback).map(([key, value]) => key + " · " + value)].join("\n") };
    }, item => {
      if (store.get(item.taskId)?.experienceFeedback?.at !== item.expected) return fail("Feedback changed after preview. Review it again.");
      experience.feedbackFor(item.taskId, item.feedback);
      return { status: "ok", message: zh() ? "任务反馈已保存。" : "Task feedback saved." };
    });

  change("save_work_strategy", "Save an explicit long-term preference, workflow, planning or recovery experience. Use prefer/avoid only for an exact scoped client and optionally model/pool. Reference-only guidance never becomes an execution rule.",
    { category: choice(STRATEGIES), client: choice(["codex", "antigravity"]), model: str,
      task_type: choice(TASK_TYPES), direction: choice(["prefer", "avoid", "reference"]), pool: str, note: str,
      pinned: { type: "boolean" } }, ["category", "task_type", "direction", "note"], args => {
      if (typeof args.note !== "string" || !args.note.trim() || args.note.length > 500
          || (args.model && args.model.length > 64)) throw new Error("Use a short, exact work strategy.");
      if (args.pool && !["codex", "antigravity-gemini", "antigravity-claude-gpt"].includes(args.pool)) throw new Error("Use a known quota pool.");
      const { category, client, model, task_type: taskType, direction, pool, note, pinned } = args;
      return { strategy: { category, client, model, taskType, direction, pool, note, pinned },
        preview: [zh() ? "保存本地工作经验" : "Save a local work strategy", note,
          [category, taskType, direction, client, model, pool].filter(Boolean).join(" · ")].join("\n\n") };
    }, item => {
      const result = experience.saveStrategy(item.strategy);
      if (result.status !== "ok") return fail(result.error || "The work strategy could not be stored.");
      return { status: "ok", message: zh() ? `已保存工作经验 ${result.memory.id}。` : `Work strategy saved (${result.memory.id}).` };
    });

  change("manage_experience", "Disable, enable, edit, pin, unpin, or delete an exact Memory experience ID. This immediately controls its future influence.",
    { experience_id: str, operation: choice(["disable", "enable", "edit", "pin", "unpin", "delete"]), note: str },
    ["experience_id", "operation"], args => {
      const row = memory.getMemory(args.experience_id, { includeRevisions: false }).memory;
      if (!experience.isExperience(row) || row.status === "deleted") throw new Error("Experience ID not found.");
      const operations = ["disable", "enable", "edit", "pin", "unpin", "delete"];
      if (!operations.includes(args.operation) || (args.operation === "edit"
          && (typeof args.note !== "string" || !args.note.trim() || args.note.length > 500))) throw new Error("Invalid experience edit.");
      return { id: row.id, version: row.version, command: args.operation, note: args.note,
        preview: [args.operation, row.id, ...(args.note ? [args.note] : [])].join(" · ") };
    }, item => {
      const row = memory.getMemory(item.id, { includeRevisions: false }).memory;
      if (!experience.isExperience(row) || row.version !== item.version) return fail("This experience changed. Review the new version.");
      const changes = { disable: { status: "archived" }, enable: { status: "active" }, edit: { summary: item.note, content: item.note },
        pin: { pinned: true }, unpin: { pinned: false }, delete: { status: "deleted" } };
      const result = memory.updateMemory(row.id, changes[item.command], { reason: "experience_user_control" });
      return result.status === "ok" ? { status: "ok", message: zh() ? "经验已更新。" : "Experience updated." } : fail(result.error);
    });

  tool("list_experiences", "Read actual local work experiences, evidence IDs, quality feedback and current status. The app displays the result locally without sending it to the configured model.",
    { query: str }, [], (args, ctx) => {
      if (ctx.chatMemoryDisabled) return fail("Experience is disabled in this chat.");
      const rows = experience.list({ query: args.query });
      return { status: "ok", localText: rows.length ? rows.map(row => [
        `${row.summary} · ${row.status} · ${row.source}`,
        `ID ${row.id}` + (row.pinned ? (zh() ? " · 已固定" : " · Pinned") : "") + ` · ${new Date(row.updatedAt).toISOString()}`,
        row.samples == null ? null : (zh() ? `${row.samples} 条证据，认可 ${row.accepted}，不认可 ${row.rejected}，置信度 ${row.confidence}`
          : `${row.samples} samples, ${row.accepted} accepted, ${row.rejected} rejected, confidence ${row.confidence}`),
        row.taskIds?.join(" · "),
      ].filter(Boolean).join("\n")).join("\n\n") : (zh() ? "没有匹配的本地经验。" : "No matching local experiences.") };
    });
  tools.list_experiences.localResult = true;
  tool("read_task_experience", "Show the exact task evidence locally using its task ID. Includes actual outcome, timing, observed tokens and confirmed feedback when available, without sending the evidence to the configured model.",
    { task_id: str }, ["task_id"], (args, ctx) => {
      if (ctx.chatMemoryDisabled) return fail("Experience is disabled in this chat.");
      const result = experience.evidence(store.get(args.task_id));
      if (!result) return fail("No verified experience for this task.");
      const { turnKey, ...view } = result;
      return { status: "ok", localText: JSON.stringify(view, null, 2) };
    });
  tools.read_task_experience.localResult = true;
  tool("read_decision_experience", "Show which real local experiences contributed to a decision and the bounded score they contributed. Use an exact decision ID or the latest decision in this chat. Evidence is displayed locally.",
    { decision_id: str }, [], (args, ctx) => {
      if (ctx.chatMemoryDisabled) return fail("Experience is disabled in this chat.");
      const latest = store.listDecisions().find(entry => args.decision_id
        ? entry.taskId === args.decision_id : entry.sessionId === ctx.sessionId);
      if (!latest) return fail("No matching decision.");

      const title = [latest.taskId, latest.policy, latest.selected?.client, latest.selected?.model].filter(Boolean).join(" · ");
      const refs = (latest.experienceRefs || []).map(ref => [
        ref.candidate, ref.model, ref.effort, ref.category, ref.id, ref.direction || ref.confidence,
        zh() ? `排序影响 ${ref.score}` : `Routing influence ${ref.score}`,
        memory.getMemory(ref.id, { includeRevisions: false }).memory?.status || (zh() ? "本地记录不可用" : "Local record unavailable"),
      ].filter(Boolean).join(" · "));
      return { status: "ok", localText: [title, ...(refs.length ? refs : [zh() ? "本次决策没有引用相关经验。"
        : "This decision did not reference matching experience."])].join("\n") };
    });
  tools.read_decision_experience.localResult = true;
  return tools;
}

module.exports = { createExperienceTools };
