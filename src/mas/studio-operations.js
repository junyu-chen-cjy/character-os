"use strict";

const {fail,find,validateGraph}=require("./domain");
const {list,key,integer}=require("./agent-spec");
const {text}=require("./design-contract");
const {compileTopology}=require("./hybrid-organization");
const {template}=require("./architecture");
const evolution=require("./evolution");

// The human editor changes one task and its incident routes. Never spread a
// renderer-supplied object into a job, a spec or an execution grant.
function workflow(next,q) {
  if (next.mode!=="manual" || next.production || next.design?.locks?.length) fail("LOCKED_TEMPLATE");
  const id=find(next.roles,key(q.role)).id;
  const peer=k=>{
    if (k===id) fail("INVALID_LINK");
    return find(next.roles,key(k)).id;
  };
  const after=list(q.after,peer,12),parent=q.parent?peer(q.parent):null;
  const old=next.design;
  const jobs=next.roles.map(r=>{
    const prior=old?.jobs.find(j=>j.role===r.id);
    if (r.id!==id) return prior || {role:r.id,after:[],parent:null};
    const work=text(q.work,300);
    if (prior?.task?.reviewOf.some(k=>!after.includes(k))) fail("AUDIT_DEPENDENCY");
    return {...prior,role:id,parent,work,after,...(prior?.task?{task:{...prior.task,work}}:{})};
  });
  const routes=(edges,type,targets)=>[...edges.filter(l=>l.from!==id),
    ...list(targets,peer,16).map(to=>({type,from:id,to}))];
  next.edges=routes(next.edges,"communicates",q.communicates);
  next.design={...old,schemaVersion:old?.schemaVersion || 1,supervision:old?.supervision || "",
    criteria:old?.criteria?.length?old.criteria: [text(q.criteria,240)],jobs,
    delegations:routes(old?.delegations || [],"delegates",q.delegates)};
  if (q.criteria && next.design.criteria.length===1) next.design.criteria=[text(q.criteria,240)];
  // Cached planner diagnostics refer to the previous graph.
  delete next.design.waves;
  delete next.design.allocations;
}
function validateWorkflow(p,compile) {
  const specs=new Map(p.roles.map(r=>[r.id,compile(p,r)]));
  const jobs=p.design.jobs.map(j=>({...j,id:j.role,external:find(p.roles,j.role).driver!=="api"}));
  validateGraph(jobs.map(j=>({id:j.id,dependsOn:j.after})));
  const edges=compileTopology(p,jobs,specs);
  template({id:"studio",bindings:p.roles.map(r=>({key:r.id,specId:r.id,version:1})),edges});
}

// Advice is input data for one exact recipient. It is not an edit to the
// task contract, a capability grant, an implicit resume or a live interrupt.
function canAdvise(run,t) {
  return !!(run.hybrid && ["running","paused"].includes(run.state) && !run.durable.cancel && !run.durable.exit &&
    t.state==="pending" && t.kind==="model" && t.harness && !t.harness.round && !t.harness.pendingRound &&
    !t.claim && !t.stop && !t.branch.turn && !t.branch.history.length && !t.outputRefs.length &&
    !t.dispatch && !t.edit && !t.native && (t.advice?.length||0)<4 &&
    !(run.hybrid.evolution && evolution.pending(run.hybrid.evolution)));
}
function advise(store,governor,p,q) {
  return store.transact(q.runId,(r,emit)=>{
    const task=find(r.graph.tasks,key(q.taskId)),actor=find(r.agents,key(q.agentId));
    const message=text(q.message.trim(),400),id=key(q.requestId);
    const previous=task.advice?.find(x=>x.id===id);
    if (previous && previous.agentId===actor.id && previous.message===message) return previous.sequence;
    if (previous || q.confirm!==true || r.caseId!==p.id+":"+p.version || Date.now()>=r.deadline ||
        !canAdvise(r,task) || task.agentId!==actor.id || task.assignment.recipient!==actor.id ||
        q.assignment!==task.assignment.version || (r.hybrid.evolution?.version||1)!==q.liveVersion ||
        integer(q.count,3)!==(task.advice?.length||0)) fail("STALE_GUIDANCE");
    governor.context(r);
    const at=Date.now(),sequence=r.sequence+1;
    (task.advice??=[]).push({id,sequence,at,message,agentId:actor.id,source:"human",assignment:q.assignment});
    emit("human.guidance",at,{agentId:actor.id,taskId:task.id,requestId:id,actor:"human",assignment:q.assignment});
    return sequence;
  });
}
module.exports={workflow,validateWorkflow,canAdvise,advise};
