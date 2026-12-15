"use strict";

// Text-only projection shared by the two sandboxed renderers.
(() => {
  const strings = {
    title: ["Resource schedule","资源调度"], provider: ["Provider slots","服务并发占用"],
    observed: ["Observed","实测"], unknown: ["Unknown","未知"], estimate: ["Estimated","估算"],
    error: ["Provider error","服务错误"], reset: ["Expected reset","预计恢复"],
    waiting: ["Waiting","等待资源"], paused: ["Paused","已暂停"], running: ["Running","运行中"],
    "user-paused": ["Paused by user","用户已暂停"], intervention: ["Needs input","等待操作"],
    review: ["Needs review","需要复核"], completed: ["Completed","已完成"], failed: ["Failed","失败"],
    "budget-exhausted": ["Budget exhausted","预算耗尽"], cancelled: ["Cancelled","已取消"],
    reserved: ["Reserved","已预留"], "timed-out": ["Timed out","已超时"],
    PRIMARY: ["Requested resource","原定资源"], PREFERRED: ["Preferred resource","优先资源"],
    AUTHORIZED_FALLBACK: ["Authorized alternative","已授权替代"], ENSEMBLE: ["Independent ensemble","独立并行"],
    alternatives: ["Eligible alternatives","可用替代"], selected: ["Selection","选择结果"],
    proposal: ["Suggestion only","仅建议"], none: ["None","无"], rejected: ["Excluded","排除"],
    waitFirst: ["Wait for original","优先等原资源"], automatic: ["Authorized switching","允许授权切换"],
    manual: ["No automatic switch","不自动切换"], calls: ["API calls/run","每次运行 API 调用上限"],
    POOL_EMPTY: ["Quota pool empty","共享额度池耗尽"], QUOTA_EXHAUSTED: ["Provider quota exhausted","厂商明确报告额度耗尽"],
    QUOTA_UNAVAILABLE: ["Quota unavailable at preflight","预检时额度不可用"], RATE_LIMITED: ["Rate limited","短期限流"],
    MODEL_PROVIDER_FAULT: ["Service failure","服务异常"], NETWORK_ERROR: ["Network failure","网络异常"],
    AUTH_FAILED: ["Authentication failed","认证失败"], PROVIDER_BUSY: ["Concurrency limit","并发已满"],
    PERMISSION_SCOPE: ["Permission mismatch","权限不符"], ADAPTER_SCOPE: ["Incompatible adapter","执行接口不适用"],
    CAPABILITY_MISMATCH: ["Incompatible capabilities","能力不匹配"], NOT_AUTHORIZED: ["Not authorized","未授权"],
    PAID_NOT_AUTHORIZED: ["Paid fallback not allowed","未授权付费切换"], PROFILE_CHANGED: ["Binding changed","绑定已改变"],
    PROJECT_BUDGET: ["Local call limit reached","本地调用预算耗尽"], OUTCOME_UNKNOWN: ["Unconfirmed · no resend","结果未确认，禁止重发"],
    VERSION_CONFLICT: ["Project changed · confirm again","项目已改变，需重新确认"], CANCELLED: ["Cancelled","已取消"],
    "antigravity-gemini": ["Antigravity · Gemini"], "antigravity-claude-gpt": ["Antigravity · Claude / GPT"],
    codex: ["Codex"], "codex-spark": ["Codex Spark"],
  };
  function format(data, lang) {
    const zh = /^zh/i.test(lang);
    const t = k => strings[k]?.[zh ? 1 : 0] || strings[k]?.[0] || k;
    const eta = at => at ? " · " + t("reset") + " " + new Date(at).toLocaleString(zh ? "zh-CN" : "en") : "";
    const binding = r => [r.name, r.provider, r.model, r.effort].filter(Boolean).join(" / ");
    const pools = data.pools.map(r => {
      const models = data.profiles.filter(m => m.pool === r.pool).map(m => m.model);
      const name = models.length ? "API · " + models.join(", ") : t(r.pool);
      return [name, t(r.source), r.remaining == null ? "" : Number(r.remaining.toFixed(2))+"%", t(r.reason)].filter(Boolean).join(" · ") + eta(r.resetAt);
    });
    const jobs = data.jobs.map(j => {
      const d = j.decision || {}, policy = j.policy;
      const list = d.candidates || [];
      const selected = d.selected || [];
      const other = list.filter(r => !r.reason && !selected.some(s => s.id === r.id) && r.id !== j.role);
      const excluded = list.filter(r => r.reason);
      const original = list.find(r => r.id === j.role);
      const proposal = list.find(r => r.id === d.recommendation);
      return [j.name+" · "+(j.runId || j.id).slice(0,8)+" · "+t(j.state)+" · "+t(j.reason)+eta(d.resetAt),
        original && binding(original),
        selected.length && t("selected")+" · "+selected.map(binding).join(", "),
        j.interruption && t(j.interruption.reason)+eta(j.interruption.resetAt),
        t("alternatives")+" · "+(other.map(binding).join(", ") || t("none")),
        ["running","reserved","unknown","failed"].includes(j.state) && proposal && !selected.some(r => r.id === proposal.id) && t("proposal")+" · "+binding(proposal),
        excluded.length && t("rejected")+" · "+excluded.map(r => r.name+" ("+t(r.reason)+")").join(", "),
        t(!policy.auto ? "manual" : policy.waitFirst ? "waitFirst" : "automatic")+" · "+t("calls")+" "+policy.apiCalls,
      ].filter(Boolean);
    });
    const providers = [...new Set(["codex", "antigravity", ...Object.keys(data.occupancy), ...data.profiles.map(r => r.provider).filter(Boolean)])];
    const slots = providers.map(k => k+" "+(data.occupancy[k] || 0)+"/"+(data.limits[k] ?? data.limits.api));
    return { title: t("title"), pools, jobs, slots: slots.length ? t("provider")+" · "+slots.join(" · ") : "", binding, t };
  }
  globalThis.resourceDisplay = { format };
})();
