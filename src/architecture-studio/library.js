"use strict";

window.createLibraryPanel=function({sheet,t,b,esc,field,select,check,note,row,details,modal,call,refresh,preview,current,roleEditor,showRun}) {
  const roles=()=>[...current().presets,...current().library];
  const seed=()=>current().presets.find(r=>r.id==="builtin-executor");
  const fold=(label,body)=>"<details><summary>"+esc(label)+"</summary>"+body+"</details>";
  const number=(key,n,min,max,name=key)=>field(name,"lib_"+key,n,'type="number" required min="'+min+'" max="'+max+'"');
  const title=v=>(CO.lang==="zh"?v.title || v.name:v.en || v.name)+" · v"+v.version;
  const ref=(kind,v)=>[kind,v.id,v.version].join("|");
  const layers=["L1","L2","L3"];
  const strings=["identity","description","method","input","output","acceptance","failure","escalation"];
  const lists=["skills","recommended","required"];
  const profile=(name,selected,match=true)=>select(name,"profile",[
    ["",t(match?"libInherit":"default")],...(match?[["match",t("libMatch")]]:[]),
    ...current().profiles.filter(x=>x.hasKey!==false).map(m=>[m.profileId,m.name+" · "+m.model])],selected);
  function cardFields(c) {
    return fold(t("libCard"),strings.map(k=>k==="method"?
      '<label>'+esc(t("lib_method"))+'<textarea rows="4" name="method" required maxlength="420">'+esc(c.method)+'</textarea></label>':
      field(k,"lib_"+k,c[k],"required")).join("")+
      lists.map(k=>field(k,"lib_"+k,c[k].join(", "))).join("")+
      note(t("lib_layers"))+row(...layers.map(k=>check("layers",k,c.layers.includes(k),k)))+
      note(t("lib_messages"))+["result","task-request","information-request","task-response"].map(k=>check("messages",k,c.messages.includes(k),k)).join("")+
      row(number("calls",c.calls,1,64),number("cost",c.cost,1,1000000))+
      row(number("concurrency",c.concurrency,1,8),number("managed",c.managed,0,12))+
      select("native","lib_native",[["block",t("libBlock")],["provider",t("libProvider")],["allow",t("libAllow")]],c.native));
  }
  function readCard(f) {
    const c={layers:f.getAll("layers"),messages:f.getAll("messages"),native:f.get("native")};
    for (const k of strings) c[k]=f.get(k);
    for (const k of lists) c[k]=f.get(k).split(/[,，]/).map(x=>x.trim()).filter(Boolean);
    for (const k of ["calls","cost","concurrency","managed"]) c[k]=Number(f.get(k));
    return c;
  }
  function status(id) {
    const x=current().readiness.find(v=>v.id===id);
    return !x?"":note([x.name,x.model || x.pool,x.source==="unknown" && t("libUnknown"),x.issue && t("libPending")+" · "+x.issue,...x.missing,
      x.wait && t("libWait")+" · "+x.wait].filter(Boolean).join(" · "));
  }
  const use=(kind,v)=>current().project?b("libUse",t(kind==="role"?"add":"useTemplate"),ref(kind,v),"btn sm"):"";
  const quick=()=>current().templates.map(v=>'<div class="live-box">'+esc(title(v))+use("template",v)+'</div>').join("");
  function listing(kind) {
    const role=kind==="role",items=role?roles():current().templates;
    return row(b("libNew",t("libNew"),kind,"btn primary","plus"),b("libImport",t("libImport"),kind),
      !role && current().project?.roles.length?b("libCapture",t("libCapture"),kind):"")+
      row('<input id="libFind" placeholder="'+esc(t("libFind"))+'">','<select id="libFilter">'+
        ["libAll","libBuilt","libUser",...(role?layers:[])].map(k=>'<option value="'+k+'">'+(layers.includes(k)?k:t(k))+'</option>').join("")+'</select>')+
      note(t("libPinned"))+(!current().profiles.some(x=>x.hasKey!==false)?note(t("noModel")):"")+
      items.map(v=>'<div class="tr" data-lib="'+(v.builtin?"libBuilt":"libUser")+" "+(v.layer||"")+'">'+
        '<div><b>'+esc(title(v))+'</b>'+note(role?v.layer+" · "+(v.model || v.driver):v.name+" · "+v.slots.length)+'</div>'+
        '<span>'+esc(role?v.card?.description||v.responsibility:v.fit)+'</span>'+
        row(b("libView",t("config"),ref(kind,v),"btn sm ghost"),b("libCopy",t("libCopy"),ref(kind,v),"btn sm ghost"))+
        use(kind,v)+'</div>').join("");
  }
  document.addEventListener("input",e=>{
    if (!["libFind","libFilter"].includes(e.target.id)) return;
    const q=document.getElementById("libFind").value.trim().toLowerCase(),k=document.getElementById("libFilter").value;
    for (const tr of document.querySelectorAll("[data-lib]")) tr.style.display=
      (k==="libAll" || tr.dataset.lib.split(" ").includes(k)) && tr.textContent.toLowerCase().includes(q)?"":"none";
  });
  async function finish() {sheet.close();await refresh();}
  function edit(kind,v,original) {
    const save=async value=>{
      await call("library-save",{kind,value,item:original?.id,expected:original?.version || 0,confirm:true});
      await finish();
    };
    if (kind==="role") {
      if (!v.card) v={...v,card:{...seed().card,identity:v.name,method:v.responsibility || seed().card.method,
        native:v.driver==="api"?"block":"provider"}};
      return roleEditor(v,save);
    }
    templateEditor(v,save);
  }
  const scope=["roles","duties","layers","models","tools","links","ownership","dependencies","strategy"];
  function templateEditor(v,save) {
    const pool=roles(),links=v.links;
    const options=pool.map(r=>[r.id+"|"+r.version,title(r)]);
    const refKey=s=>s.ref?s.ref+"|"+s.version:"";
    const textKeys=["fit","avoid","supervision"];
    function slot(s,i) {
      const others=v.slots.filter(x=>x!==s);
      const targets=(label,ids)=>!others.length?"":note(t(label))+others.map(x=>check(label+i,x.name,ids.includes(x.key),x.key)).join("");
      const choices=options.slice();
      if (!choices.some(x=>x[0]===refKey(s))) choices.unshift([refKey(s),s.ref?s.ref+" · v"+s.version:t("libEmbedded")]);
      const outgoing=type=>links.filter(l=>l.from===s.key && l.type===type).map(l=>l.to);
      return fold((i+1)+" · "+s.name,select("ref"+i,"role",choices,refKey(s))+
        field("name"+i,"name",s.name)+field("work"+i,"libTask",s.work)+
        row(select("layer"+i,"layer",layers.map(k=>[k,k]),s.layer),number("calls",s.calls,1,4,"calls"+i))+
        select("owner"+i,"libOwner",[["","—"],...others.map(x=>[x.key,x.name])],s.owner)+
        (s.contract?details(t("libCard"),s.contract):"")+targets("libAfter",s.after)+targets("libReview",s.reviewOf)+targets("libLinks",outgoing("communicates"))+
        targets("libDelegate",outgoing("delegates"))+(s.definition?details(t("libEmbedded"),s.definition):"")+check("remove"+i,t("libPrune"),false));
    }
    function read(f) {
      const next={name:f.get("name"),concurrency:Number(f.get("concurrency")),rounds:Number(f.get("rounds")),
        criteria:f.get("criteria"),reworkLimit:Number(f.get("reworkLimit")),slots:[],links:[],adaptable:f.getAll("adaptable")};
      for (const k of textKeys) next[k]=f.get(k);
      const removed=v.slots.filter((s,i)=>f.has("remove"+i)).map(s=>s.key);
      v.slots.forEach((s,i)=>{
        if (removed.includes(s.key)) return;
        const targets=k=>f.getAll(k+i).filter(id=>!removed.includes(id));
        const [ref,version]=f.get("ref"+i).split("|"),owner=f.get("owner"+i);
        next.slots.push({key:s.key,...(ref?{ref,version:Number(version)}:{definition:s.definition}),
          contract:f.get("ref"+i)===refKey(s)?s.contract:null,name:f.get("name"+i),work:f.get("work"+i),layer:f.get("layer"+i),calls:Number(f.get("calls"+i)),
          owner:removed.includes(owner)?"":owner,after:targets("libAfter"),reviewOf:targets("libReview")});
        for (const [k,type] of [["libLinks","communicates"],["libDelegate","delegates"]])
          for (const to of targets(k)) next.links.push({type,from:s.key,to});
      });
      return next;
    }
    modal(t("template"),field("name","name",v.name,"required")+textKeys.map(k=>field(k,"lib_"+k,v[k],"required")).join("")+
      '<label>'+t("lib_criteria")+'<textarea name="criteria" required rows="3">'+esc(v.criteria)+'</textarea></label>'+
      row(number("concurrency",v.concurrency,1,3),number("rounds",v.rounds,0,3),number("reworkLimit",v.reworkLimit||0,0,2))+
      fold(t("libGrant"),scope.map(k=>check("adaptable",t("allow_"+k),v.adaptable.includes(k),k)).join(""))+
      v.slots.map(slot).join("")+'<button class="btn" id="libSlot" type="button">'+t("libSlot")+'</button>'+note(t("libSafe")),
      f=>save(read(f)),"save");
    const fields=sheet.querySelector("form").elements;
    v.slots.forEach((s,i)=>{
      fields["ref"+i].onchange=()=>{
        const r=pool.find(x=>refKey({ref:x.id,version:x.version})===fields["ref"+i].value);
        if (!r) return;
        fields["name"+i].value=r.name;
        fields["layer"+i].value=r.layer;
        fields["work"+i].value=r.responsibility || r.name;
      };
    });
    document.getElementById("libSlot").onclick=()=>{
      const draft=read(new FormData(sheet.querySelector("form")));
      if (draft.slots.length>=12) return;
      const r=seed();
      draft.slots.push({key:crypto.randomUUID(),ref:r.id,version:r.version,layer:r.layer,name:r.name+" "+(draft.slots.length+1),
        work:r.responsibility,after:[],reviewOf:[],calls:1});
      templateEditor(draft,save);
      sheet.querySelector("form > details:last-of-type").open=true;
    };
  }
  function runDialog() {
    const {project:p,readiness}=current();
    const body=note(p.goal)+note(p.design.criteria.join(" · "))+note(t("libRun"))+
      p.roles.map(r=>status(r.id)+note(p.design.jobs.find(j=>j.role===r.id)?.work || t("libIdle"))+
        (r.files.length && !p.production.reserves?.[r.id]?select("file"+r.id,"file",[...(r.driver==="api"?[["","—"]]:[]),...r.files.map(k=>[k,k])]):"")).join("")+
      (p.roles.some(r=>r.driver!=="api")?check("vendorBlock",t("hybridBlock"),false):"")+
      (p.roles.some(r=>r.provider==="antigravity")?check("restricted",t("hybridRestricted"),false):"")+
      details(t("config"),p.design);
    modal(t("hybrid"),body,readiness.some(x=>x.issue)?null:async f=>{
      const files=Object.fromEntries(p.roles.map(r=>[r.id,f.get("file"+r.id)]));
      await call("start",{type:"hybrid",confirm:true,files,restricted:f.has("restricted"),requireVendorBlock:f.has("vendorBlock")});
      await showRun();
    },"run");
  }
  async function action(name,arg) {
    if (name==="libRun") return runDialog();
    const [kind,item,version]=arg.split("|"),role=kind==="role",p=current().project;
    if (name==="libReserve") {
      const reserves=p.production.reserves || {};
      const active=p.roles.filter(r=>r.driver==="api" && r.readOnly && !reserves[r.id] &&
        !p.design.jobs.some(j=>j.parent===r.id || j.role===r.id && j.parent));
      const options=current().profiles.filter(m=>m.hasKey!==false);
      return modal(t("libReserve"),note(t("libReserveNote"))+active.map(r=>{
        const spare=p.roles.find(s=>reserves[s.id]===r.id);
        return note(r.name)+select("reserve"+r.id,"profile",[["","—"],...options.filter(m=>m.profileId!==r.profileId)
          .map(m=>[m.profileId,m.name+" · "+m.model])],spare?.profileId);
      }).join(""),f=>preview({action:"reserves",bindings:Object.fromEntries(active.map(r=>[r.id,f.get("reserve"+r.id)]).filter(x=>x[1]))}),"preview");
    }
    if (name==="libCapture") return edit(kind,await call("library-capture",{kind}));
    if (name==="libNew") return edit(kind,role?{...seed(),name:"",responsibility:""}:
      {...current().templates.find(v=>v.id==="preset-single"),name:""});
    if (name==="libImport") return modal(t("libImport"),note(t("libSafe"))+
      '<label>'+t("libFile")+'<input type="file" name="doc" accept=".json" required></label>',async f=>{
        const file=f.get("doc");
        if (file.size>131072) throw Error("INVALID_CONTRACT");
        const value=await call("library-import",{kind,document:JSON.parse(await file.text())});
        modal(t("libImport"),note(t("libSafe"))+details(t("config"),value),()=>edit(kind,value),"edit");
      },"preview");
    const q={kind,item,revision:Number(version)};
    const v=await call("library-read",q);
    if (name==="libUse") {
      const change={action:role?"pull":"instantiate",source:item,revision:v.version};
      return modal(title(v),note(role?p.name:t("libUse"))+
        (role?"":field("goal","task",p.goal || "","required maxlength=600")+note(v.fit)+note(v.avoid)+note(v.criteria))+
        profile("profile")+(role?"":fold(t("libBind"),v.slots.map(s=>note(s.name)+profile("bind"+s.key)).join(""))+
        (v.adaptable.length?check("adapt",t("libAdapt"),false)+note(v.adaptable.map(k=>t("allow_"+k)).join(" · ")):""))+
        details(t("config"),v),f=>preview({...change,profile:f.get("profile"),...(!role?{goal:f.get("goal"),adapt:f.has("adapt"),
          bindings:Object.fromEntries(v.slots.map(s=>[s.key,f.get("bind"+s.key)]))}:{})}),"preview");
    }
    if (name==="libCopy") return edit(kind,{...v,name:v.name+" · "+t("libCopy")});
    if (name==="libEdit") return edit(kind,v,v);
    if (name==="libDelete") return modal(t("remove"),note(title(v))+note(t("libPinned")),async()=>{
      await call("library-delete",{kind,item,expected:v.version,confirm:true});await finish();
    },"remove");
    if (name==="libExport") {
      const doc=await call("library-export",q);
      return modal(t("libExport"),note(t("libSafe"))+details(t("config"),doc),async()=>{
        if (await call("library-file-save",q)) sheet.close();
      },"libExport");
    }
    const latest=(role?roles():current().templates).find(x=>x.id===item)?.version;
    const jump=n=>b("libView","v"+n,[kind,item,n].join("|"));
    modal(title(v),note(t("libPinned"))+
      row(use(kind,v),b("libCopy",t("libCopy"),arg),b("libExport",t("libExport"),arg),
        !v.builtin && latest===v.version?b("libEdit",t("edit"),arg)+b("libDelete",t("remove"),arg):"")+
      row(v.version>1?jump(v.version-1):"",v.version<latest?jump(v.version+1):"")+
      (role?note(v.responsibility)+note(v.card?.acceptance):note(v.fit)+note(v.avoid)+note(v.criteria)+
        v.slots.map(s=>note(s.name+" · "+s.work)).join(""))+details(t("config"),v));
  }
  return {roles,listing,cardFields,readCard,runDialog,profile,status,quick,action};
};
