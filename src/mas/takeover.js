"use strict";

const {randomUUID} = require("node:crypto");
const {digest} = require("../agent-integration/dispatch-authorization");
const {find,fail,TERMINAL} = require("./domain");
const {key,safe} = require("./agent-spec");
const durable = require("./durable-execution");
const protocol = require("./handoff");
const sources=require("./source-workspace");
const done = new Set(["failed","succeeded","cancelled"]);
const active = run => {
  const h = run.handoffs?.at(-1);
  return h && !done.has(h.state) ? h : null;
};
const paused = (r,t) => r.durable.pause || t.holds?.length;
const stopped = (r,t) => r.durable.cancel || t.stop || r.state === "cancelled";
const uncertain = r => r.graph.tasks.some(t=> durable.unresolved(t) || durable.uncertainTool(t) ||
  t.state === "running" || t.failure === "UNCERTAIN_ATTEMPT" || t.native?.stage === "unconfirmed");
const automatic = p => p.resources?.successors?.length && p.resources.takeover && p.resources.takeover!=="off";

function createTakeover({store,runtime,project,scheduler,compile,busy,execute,writePolicies=[],decisionContext,checkpoint}) {
  const jobs = new Map();
  let closing = false;
  function check(run,task,{reconcile=false}={}) {
    const [id,version] = run.caseId.split(":"), p = project(id), row = scheduler.current(id);
    if (p.version !== Number(version)) fail("AUTHORIZATION_CHANGED");
    if (row?.id !== run.durable.ticket || row.runId !== run.id ||
        durable.owner(run).id !== task.id || paused(run,task) || stopped(run,task)) fail("STALE_HANDOFF");
    if (task.handoffId) {
      const h = run.handoffs.find(x=>x.id===task.handoffId);
      if (h?.id !== task.handoffId || row.handoff !== h.id || h.target.task !== task.id) fail("STALE_HANDOFF");
      protocol.verify(h.packet,run,h);
    }
    if (task.edit) {
      const plan=run.durable.delivery;
      const role=find(p.roles,task.assignment.specId);
      const source=plan?.kind==="source" && task.edit.source;
      if (!plan || !(source ? role.sourceWrite : role.proposePatch) || !role.files.includes(plan.file) || role.driver!=="programmable" ||
          !row.scope || row.scope.type!=="implement" || row.scope.file!==plan.file ||
          digest(task.native.paths)!==digest(source ? plan.paths : [plan.file]) || row.role!==role.id ||
          (task.edit.stage===1 ? plan.source!==role.id : !plan.candidates.includes(role.id))) fail("WRITE_SCOPE");
      for (const file of source ? [...plan.paths,"acceptance.json"]:[plan.file]) require("./workspace-edit").checkPolicies(file,writePolicies);
      if (scheduler.workspaceBusy(p,true)) fail("WORKSPACE_BUSY");
      if (reconcile) return;
      if (source) {
        sources.guard(run,task,sources.inspect(p.root,plan));
        if (!task.write && ((run.toolCount||0)>=p.toolBudget || (find(run.agents,task.agentId).toolCount||0)>=role.toolBudget)) fail("TOOL_BUDGET");
        return;
      }
      const edits=require("./workspace-edit");
      const inspected=edits.inspect(p.root,plan.file);
      if (digest(inspected.anchor)!==digest(plan.anchor)) fail("WORKSPACE_SCOPE_CHANGED");
      if (!task.write) {
        edits.guard(run,task,inspected);
        if ((run.toolCount||0)>=p.toolBudget || (find(run.agents,task.agentId).toolCount||0)>=role.toolBudget) fail("TOOL_BUDGET");
      }
    }
    if (task.snapshot) protocol.excerpts(p.root,task.snapshot);
  }
  function transition(id,h,state,patch={}) {
    return store.transact(id,(r,emit)=>{
      const current = active(r);
      if (current?.id !== h.id || current.history.length !== h.history.length) fail("STALE_HANDOFF");
      if (current.state === state && Object.keys(patch).every(k=>digest(current[k]??null)===digest(patch[k]??null))) return current;
      const at = Date.now();
      Object.assign(current,patch,{state});
      current.history.push({state,at,reason:patch.error});
      emit("handoff."+state,at,{handoffId:h.id,taskId:h.target?.task || h.source.task,reason:patch.error,
        sha256:patch.packet?.sha256,role:patch.target?.role});
      return current;
    });
  }
  function request(p,id,q,automaticRequest=false) {
    const requestId = key(q.requestId), row = scheduler.current(p.id);
    const h = store.transact(id,(r,emit)=>{
      const seen = r.handoffs?.find(x=>x.requestId===requestId);
      if (seen) return seen;
      if (!r.durable || r.mode !== "single-agent" || row?.runId !== id || row.id !== r.durable.ticket ||
          r.caseId !== p.id+":"+p.version || row.version !== p.version) fail("REVIEW_REQUIRED");
      const t = durable.owner(r);
      if (active(r) || t.state==="awaiting-approval" || q.taskId !== t.id || paused(r,t) || stopped(r,t) || r.agents.length>=4 ||
          r.handoffs?.length >= 12 || r.graph.tasks.some(x=>x!==t && durable.unfinished(x))) fail("STALE_HANDOFF");
      if (!q.role && (!p.resources?.successors?.length || automaticRequest && !automatic(p))) fail("NOT_AUTHORIZED");
      if (q.role) find(p.roles,key(q.role));
      if (t.edit && (t.edit.stage!==1 || t.write?.state!=="verified" || t.state!=="completed" ||
          q.role && !r.durable.delivery.candidates.includes(q.role))) fail("WRITE_SCOPE");
      const at = Date.now(), audit = !t.edit && t.state === "completed";
      const ticket = {id:randomUUID(),requestId,source:protocol.identity(r,t),at,auto:automaticRequest,
        requested:q.role || null, reason:safe(q.reason,160), audit,
        remaining:safe(r.durable.delivery?.remaining || q.remaining || (audit ? "Independently check the completed result against the original objective and criteria." :
          "Continue unfinished work under the original acceptance criteria."),300),
        state:"requested",history:[{state:"requested",at}]};
      (r.handoffs ??= []).push(ticket);
      emit("handoff.requested",at,{handoffId:ticket.id,taskId:t.id,automatic:automaticRequest});
      return ticket;
    });
    if (!done.has(h.state)) schedule(id);
    return h.id;
  }
  function resolve(row) {
    if (closing || !row?.runId) return false;
    const id = row.runId, r = store.get(id);
    if (!r.durable || r.durable.ticket !== row.id || r.mode !== "single-agent") return false;
    const t = durable.owner(r), h = active(r), p = project(row.project);
    if (h) {
      if (h.target && t.failure==="HANDOFF_CONFLICT" && !stopped(r,t)) {
        transition(id,h,"failed",{error:"HANDOFF_CONFLICT",result:{...protocol.identity(r,t),refs:t.outputRefs,spent:r.usage}});
        return false;
      }
      if (h.target && (stopped(r,t) || TERMINAL.has(r.state)) && !busy.has(id) && !uncertain(r)) {
        const state = stopped(r,t) ? "cancelled" : t.state === "completed" ? "succeeded" : "failed";
        transition(id,h,state,{result:{...protocol.identity(r,t),refs:t.outputRefs,spent:r.usage,error:t.failure}});
      } else if (h.target && (durable.attempt(t) || t.harness?.round || t.state === "running" || durable.held(t))) {
        return false; // let 9.3 supervise the same owner or resume its quota hold
      } else {
        if (h.state !== "manual" && !busy.has(id) && !uncertain(r)) schedule(id);
        return !uncertain(r);
      }
    }
    if (!automatic(p) || r.handoffs?.length>=12 || row.version!==p.version || busy.has(id) || r.agents.length>=4 ||
        paused(r,t) || stopped(r,t) || uncertain(r) || r.handoffs?.some(x=>x.source.task===t.id)) return false;
    if (t.edit) {
      if (t.edit.stage!==1 || t.state!=="completed" || t.write?.state!=="verified") return false;
      request(p,id,{requestId:"auto:"+t.id,taskId:t.id,reason:"IMPLEMENTATION_CHECKPOINT"},true);
      return true;
    }
    const reason = t.waitReason || t.failure;
    if (p.resources.takeover==="wait" && durable.quota.has(reason) && row.resumeRun) return false;
    const audit = t.state === "completed" && p.resources.auditAfter && !t.handoffId;
    if (["AUTH_FAILED","PROFILE_CHANGED","STALE_HANDOFF","PERMISSION_SCOPE"].includes(row.interruption?.reason || reason)) return false;
    if (!audit && !durable.quota.has(reason) && !(t.state==="failed" &&
        (durable.attempt(t)?.receipt?.stage==="failed" || ["MODEL_UNAVAILABLE","MODEL_PROVIDER_FAULT","CAPABILITY_MISMATCH","NATIVE_REPLY_INVALID"].includes(reason)))) return false;
    request(p,id,{requestId:"auto:"+t.id,taskId:t.id,reason:audit?"INDEPENDENT_REVIEW":reason},true);
    return true;
  }
  function schedule(id) {
    if (jobs.has(id) || closing) return;
    const job = Promise.resolve().then(()=>advance(id)).catch(err=>{
      const h = active(store.get(id));
      if (h && err.code !== "STALE_HANDOFF") transition(id,h,"manual",{error:/^[A-Z_0-9]{2,64}$/.test(err.code)?err.code:"VERIFICATION_FAILED"});
    }).finally(()=>jobs.delete(id));
    jobs.set(id,job);
  }
  async function advance(id) {
    let r = store.get(id), h = active(r), t = durable.owner(r);
    if (!h || closing || paused(r,t) || stopped(r,t)) return;
    if (busy.has(id)) {
      if (!h.target) transition(id,h,"waiting-stop");
      return;
    }
    if (uncertain(r)) {
      if (!h.target) transition(id,h,"waiting-stop");
      return;
    }
    const p = project(r.caseId.split(":")[0]);
    check(r,t);
    const files = t.native?.paths || r.durable.files || [];
    const source=r.durable.delivery?.kind==="source";
    const evidence=()=>source ? sources.inspect(p.root,r.durable.delivery).snapshot : protocol.evidence(p.root,files);
    if (!h.target) {
      if (t.state === "awaiting-approval" || (!TERMINAL.has(r.state) && !t.waitReason && t.state!=="completed")) {
        transition(id,h,"waiting-stop");
        return;
      }
      if (protocol.calls(r)>=r.budget.calls || r.usage.cost>=r.budget.cost) fail("PROJECT_BUDGET");
      if (!h.packet) {
        h = transition(id,h,"verifying",{audit:!t.edit && t.state==="completed"});
        await checkpoint?.(h.state,id);
        if (closing) return;
        const data = await evidence();
        if (t.snapshot && digest(t.snapshot)!==digest(data)) fail("EVIDENCE_CHANGED");
        if (closing) return;
        const row = scheduler.current(p.id);
        const packet = protocol.pack(r,h,data,{pool:row.decision.pool,reason:row.interruption?.reason,resetAt:row.interruption?.resetAt});
        h = transition(id,h,"packaged",{packet});
        await checkpoint?.(h.state,id);
      }
      if (closing) return;
      protocol.verify(h.packet,r,h);
      const current = await evidence();
      if (closing) return;
      if (digest(current)!==digest(h.packet.data.facts.files)) fail("EVIDENCE_CHANGED");
      const docs=source ? null : protocol.excerpts(p.root,current);
      const input = source ? JSON.stringify({handoff:h.packet.sha256,baseline:digest(current),
        changes:t.write.changes,build:t.write.verification.build,passed:t.write.verification.passed,
        results:digest(t.write.verification.cases),remaining:h.remaining}) : t.edit ? JSON.stringify({handoff:h.packet.sha256,files:docs,
        prior:h.packet.data.reports.filter(e=>e.claim==="inference").map(e=>e.body),passed:t.write.verification.passed})
        : protocol.brief(h.packet,docs);
      r = store.get(id);
      check(r,durable.owner(r));
      const row = scheduler.current(p.id);
      const {selected,basis} = protocol.choose({run:r,h,p,row,scheduler,decisionContext,spent:store.scheduling.spent(r.projectId)});
      if (!selected) {
        if (h.auto && row.resumeRun && !scheduler.pools().get(row.decision.pool)?.reason) {
          transition(id,h,"cancelled",{error:"SOURCE_RECOVERED"});
          queueMicrotask(scheduler.tick);
          return;
        }
        transition(id,h,"waiting-resource",{basis});
        return;
      }
      if (protocol.pack(r,h,current,h.packet.data.resources).sha256!==h.packet.sha256) fail("PACKAGE_CONFLICT");
      h = transition(id,h,"preflight",{basis,selected:selected.id});
      const service = runtime.architecture(r.projectId);
      const role = find(p.roles,selected.id);
      const draft = compile(p,role.driver==="api" ? {...role,profileId:selected.profileId,model:selected.model,effort:selected.effort} : role,false,source);
      if (draft.driver.kind==="api" && !draft.driver.profileId) fail("PROFILE_REQUIRED");
      const spec = service.save("role",draft,service.read("role",draft.id)?.version || 0);
      runtime.acceptHandoff(id,(run)=>{
        const ticket = active(run);
        if (ticket?.id !== h.id || ticket.history.length !== h.history.length || uncertain(run)) fail("STALE_HANDOFF");
        check(run,durable.owner(run));
        protocol.verify(ticket.packet,run,ticket);
        const {pin,origins,files:paths,tools,...resource} = selected;
        scheduler.update(row,{handoff:h.id,role:selected.id,scope:{role:selected.id,type:t.edit?"implement":selected.driver==="api"?"api":"review",file:source?sources.entry:files[0]},
          state:"running",resumeRun:false,interruption:null,request:null,reason:"HANDOFF",
          decision:{selected:[resource],pool:selected.pool,reservations:{[selected.provider]:1},concurrency:1,reason:"HANDOFF"}});
        return {ticket,spec,input,edges:p.edges,paths:files};
      });
      await checkpoint?.("accepted",id);
      r = store.get(id); h = active(r); t = durable.owner(r);
    }
    if (!h || closing || busy.has(id) || durable.attempt(t) || t.harness?.round || !["pending","awaiting-native"].includes(t.state)) return;
    check(r,t);
    if (digest(await evidence())!==digest(h.packet.data.facts.files)) fail("EVIDENCE_CHANGED");
    if (closing) return;
    r = store.get(id);
    check(r,durable.owner(r));
    scheduler.resume(p,id);
    transition(id,h,"continuing");
    execute(p,id,t.id);
  }
  function cancel(id,q) {
    const h = active(store.get(id));
    if (!h || h.id!==q.handoffId || h.target) fail("STALE_HANDOFF");
    transition(id,h,"cancelled",{error:q.wait ? "WAIT_ORIGINAL":"CANCELLED"});
    queueMicrotask(scheduler.tick);
  }
  return {request,cancel,resolve,check,active,jobs,async close(){closing=true;await Promise.allSettled(jobs.values());}};
}
module.exports = {createTakeover};
