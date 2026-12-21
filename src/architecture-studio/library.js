"use strict";
// Claude's team picker and role cards. A card creates an instance, never
// modifies a source template or overlays the current project's architecture.
window.createLibraryPanel=function({sheet,state,t,L,b,ic,esc,field,note,row,modal,notify,call,refresh,current,members,showProject,chosen}){
  const roles=()=>[...(current().presets||[]),...(current().library||[])];
  const list=kind=>kind==="role"?roles():current().templates||[];
  const label=v=>(CO.lang==="zh"?v.title:v.en)||v.name;
  const ref=(kind,v)=>[kind,v.id,v.version].join("|");
  function listing(kind){
    const team=kind==="template";
    const cards=list(kind).slice().sort((a,b)=>Number(!!a.builtin)-Number(!!b.builtin)).map(v=>{
      const title=esc(label(v)),arg=esc(ref(kind,v));
      return `<div class="library-item">
        ${team?`<button class="tpl" data-action="libTemplate" data-arg="${arg}">${OrgCatalog.templateTopo(v)}
          <b>${title}${v.builtin?"":`<span class="tagx">${L("我的","Mine")}</span>`}</b>
          <small>${esc(v.fit)}</small><span class="cnt">${v.slots.length} ${L("位成员","members")}</span></button>`:
          `<button class="role-card" data-action="libRole" data-arg="${arg}"><span class="card-top">${OrgCatalog.avatarHtml(v,28)}
          <b class="grow">${title}</b></span><span class="summary">${esc(v.responsibility)}</span></button>`}
        <button type="button" class="icon-btn library-more" data-action="libMore" data-arg="${arg}" aria-label="${L("更多","More")}">•••</button></div>`;
    }).join("");
    return `<header class="m-h"><h2>${team?L("团队模板","Team templates"):L("角色库","Role library")}</h2>
      <button class="icon-btn" data-action="home" aria-label="${esc(t("close"))}">${ic("x",16)}</button></header>
      <div class="${team?"tpl-grid":"role-grid"}">${cards}</div>
      <footer class="m-f">${b("libImport",L("导入","Import"),kind,"btn ghost")}
        ${team?"":b("libNew",L("创建角色","Create role"),"","btn pri","plus")}</footer>`;
  }
  let loading=false;
  async function create(args){
    if(loading)return;
    loading=true;
    try{
      const next=await call("draft",{goal:state.homeGoal.trim(),...args});
      state.homeGoal="";
      if(sheet.open)sheet.close();
      await showProject(next.id);
      document.getElementById("goalIn2")?.focus();
      return next;
    }finally{loading=false;}
  }
  async function save(kind,value,extra={}){
    await call("library-save",{kind,value,...extra,confirm:true});
    if(sheet.open)sheet.close();
    await refresh();
    notify(L("已保存","Saved"));
  }
  async function action(name,arg="",point){
    const [kind,item,version]=arg.split("|"),revision=Number(version),q={kind,item,revision};
    if(name==="libTemplate")return create({source:item,revision});
    if(name==="libNew"||name==="libRole"){
      const role=item?roles().find(r=>r.id===item && r.version===revision):roles().find(r=>r.id===arg);
      if(name==="libRole"&&!role)throw Error("VERSION_CONFLICT");
      const p=current().project;
      if(!p || p.mode!=="manual" || p.production || state.tab!=="planned"){
        if(!await create({mode:"manual",name:role?.name||L("新项目","New project")}))return;
      }
      return members.save("add",null,role?{source:role.id,revision:role.version}:{name:L("新成员","New member")},point);
    }
    if(name==="libSaveRole")return save("role",chosen());
    if(name==="libCapture"){
      const value=await call("library-capture",{kind});
      const own=list(kind).find(v=>!v.builtin&&v.name===value.name);
      return modal(L("保存为团队模板","Save as team template"),field("name","name",value.name,"required maxlength=90 autofocus")+
        (own?note(L("同名保存将为此模板添加新版本。","Saving under the same name adds a version.")):""),
        f=>{
          const nextName=String(f.get("name")||"").trim();
          const existing=list(kind).find(v=>!v.builtin&&v.name===nextName);
          return save(kind,{...value,name:nextName,title:nextName},existing?{item:existing.id,expected:existing.version}:{});
        },"save");
    }
    if(name==="libImport"){
      const input=document.createElement("input");
      input.type="file";input.accept=".json";
      input.onchange=async()=>{
        try{
          const file=input.files[0];
          if(!file)return;
          if(file.size>131072)throw Error(L("文件过大","File too large"));
          const value=await call("library-import",{kind,document:JSON.parse(await file.text())});
          modal(L("导入","Import"),note(value.name),()=>save(kind,value),"save");
        }catch(err){notify(err.message);}
      };
      return input.click();
    }
    if(name==="libExport")return call("library-file-save",q);
    const v=await call("library-read",q);
    if(name==="libMore")return modal(label(v)+" · v"+revision,row(
      b("libExport",L("导出","Export"),arg),
      revision>1?b("libMore",L("上一版","Previous version"),[kind,item,revision-1].join("|")):"",
      kind==="template"?b("libTemplate",L("使用","Use"),arg):"",
      v.builtin?"":b("libDelete",L("删除","Delete"),arg)),null);
    if(name==="libDelete")return modal(L("确认删除？","Delete?"),note(label(v)),async()=>{
      await call("library-delete",{kind,item,expected:revision,confirm:true});sheet.close();await refresh();
    },"remove");
  }
  return {roles,listing,action,panelClass:()=>state.view==="tb.templates"?"teams":"catalog"};
};
