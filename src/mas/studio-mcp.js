"use strict";
const {createMcpManager}=require("./mcp-client");
const {digest}=require("../agent-integration/dispatch-authorization");
const {fail}=require("./domain");
const {key,safe}=require("./agent-spec");

// Executable selection and approval are host callbacks, never IPC arguments.
// A server can describe schemas but cannot choose a local tool ID or grant.
function studioMcp({select,authorize,install,registry}) {
  const sessions=new Map(),owners=new Map();
  const client=createMcpManager({authorize:async config=>{
    const session=sessions.get(config.id);
    if (session && await authorize?.(config,session.project)) return digest(config);
    return null;
  }});
  function usable(id,project) {
    const owner=owners.get(id);
    if (!owner) return true;
    if (owner.project!==project) return false;
    const status=client.status(owner.server);
    return status.status==="ready" && status.expiresAt>Date.now() && status.revision===owner.revision;
  }
  function catalog(p) {
    return [...sessions].filter(([,s])=>s.project===p.id).map(([id,s])=>{
      const info=client.status(id);
      return {...info,executable:s.executable,bound:[...s.bound],expired:info.expiresAt<=Date.now()};
    });
  }
  async function command(op,p,q) {
    if (op==="mcp-connect") {
      if (!select || !authorize || !p.root || require("node:fs").realpathSync(p.root)!==p.root || q.confirm!==true) fail("MCP_NOT_APPROVED");
      const executable=await select();
      if (!executable) return;
      const id="stdio_"+digest([p.id,executable]).slice(0,24);
      if (!sessions.has(id)) {
        if (sessions.size>=24) fail("MCP_LIMIT");
        client.register({id,executable,cwd:p.root});
        sessions.set(id,{project:p.id,executable,bound:new Set()});
      }
      if (client.status(id).status!=="offline") fail("MCP_ACTIVE");
      await client.connect(id);
      return id;
    }
    const id=key(q.server),s=sessions.get(id);
    if (s?.project!==p.id) fail("MCP_NOT_APPROVED");
    if (op==="mcp-disconnect") return client.disconnect(id);
    if (op==="mcp-refresh") return client.refresh(id);
    const status=client.status(id);
    const item=status.items.find(x=>x.type==="mcp" && x.name===q.name);
    if (!item || status.revision!==q.revision || status.expiresAt<=Date.now() || q.confirm!==true || op!=="mcp-bind") fail("MCP_CHANGED");
    const tool="mcp_"+digest([id,item]).slice(0,24);
    if (usable(tool,p.id) && s.bound.has(tool)) return tool;
    const version=(registry.read(tool)?.version||0)+1;
    client.bind(registry,id,status.revision,item.name,{id:tool,name:safe(item.name),description:safe(item.description||item.name,280),
      version,sideEffect:"approval-required"});
    owners.set(tool,{server:id,project:p.id,revision:status.revision});
    install(tool);
    s.bound.add(tool);
    return tool;
  }
  return {usable,catalog,command,close:()=>client.close()};
}
module.exports={studioMcp};
