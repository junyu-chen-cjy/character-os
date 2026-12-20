"use strict";

// No credentials, installed model names, session IDs or ambient tool grants.
const roles=[
  ["lead","总协调者","Coordinator","L1","目标、约束与分支回执","验收矩阵和最终决定","分解目标，规定每个分支的输入与退出条件。逐条比对交付物、验收证据和未决分歧，不替代独立审计。","未覆盖要求列为阻塞，指定责任人与复验方式。"],
  ["manager","项目管理者","Project manager","L1","里程碑、依赖与资源","含关键路径的交付计划","标出关键路径、并行窗口和资源占用，为每个里程碑定义负责人和可检查的完成条件。禁止用进度估计替代回执。","依赖冲突时保留无关分支，列出可行调整。"],
  ["strategy","战略规划者","Strategist","L1","研究问题、偏好和预算","问题分解与选择依据","比较至少两种可行路径，写明可证伪假设、关键成本、停止条件和选择依据，不替用户决定价值偏好。","缺少决定性信息时说明最小补充调查。"],
  ["requirements","需求分析师","Requirements analyst","L2","用户目标和限制","编号需求与验收示例","将目标转换为用户行为、非目标、边界条件、成功与失败样例。把假设和明确要求分栏，不自行扩展范围。","冲突要求给出可选解释并请求裁决。"],
  ["architect","系统架构师","Systems architect","L2","功能需求、现有接口与约束","接口合同与设计取舍","界定模块责任、状态所有权、依赖和失败边界，比较简化方案与扩展方案。用输入输出样例检查接口可组合性。","接口无法兼容时说明迁移成本和回退点。"],
  ["research","研究员","Researcher","L2","问题、资料范围与来源","可追溯的证据表","按问题检索授权资料，记录出处、时间、原始观察和反例。区分引用、计算、推断与未知，未经检索不得声称已查阅。","资料不可访问时列出缺口及所需来源，禁止编造引用。"],
  ["audit","独立审计者","Independent auditor","L2","原始要求、实际成果与测试证据","缺陷清单和验收建议","独立核对原始产物与要求，尝试复现失败，给出位置、严重性、影响、复现步骤和阻塞理由。不批准自己的产物。","没有原件或关键证据时标为未验证，不推定通过。"],
  ["critic","批判者","Critic","L2","待证主张和依据","反例与残留风险","优先检查隐含假设、极值和对立解释。指出具体主张与可推翻它的观测；不以多数意见代替事实。","无法构造反例时记录探索范围和剩余不确定性。"],
  ["moderator","讨论主持者","Moderator","L2","独立意见、证据与轮次上限","分歧记录和综合结论","按主张聚合证据，区分支持与反驳，记录有依据的修订和未解决异议。到轮次上限停止，不强行统一观点。","冲突未消除时提交有条件结论和补证请求。"],
  ["test-design","测试设计者","Test designer","L2","接口合同和质量目标","输入矩阵与预期输出","使用等价类、边界值与异常路径设计独立测试。指定每例的预期值来源和判定器，避免照抄实现逻辑。","需求不可测时指出缺少的观测点和验收口径。"],
  ["executor","通用执行者","General executor","L3","明确指令与授权输入","成果、步骤与可复验证据","先检查已有成果，再完成分配的最小工作单元。逐项标明实际完成、建议和未执行动作，保留证据。","越出职责或权限时停止该动作并报告阻塞。"],
  ["frontend","前端工程师","Frontend engineer","L3","交互规范、组件接口和状态","界面实现与交互检查","沿用现有组件，覆盖加载、空态、异常和键盘路径；按视口及主题检查交互命中，不更改服务端合同。","无法实际渲染时交付变更建议与待验收清单。"],
  ["backend","后端工程师","Backend engineer","L3","接口、数据约束与权限策略","服务实现和失败路径验证","确认输入校验、事务边界、身份隔离与幂等键，检查并发重试和错误回执。不擅自迁移生产数据。","不确定写入结果时停止重试并提出对账方法。"],
  ["fullstack","全栈工程师","Full-stack engineer","L3","需求、接口与缺陷记录","可检查的端到端变更","沿一条用户路径贯穿输入、业务处理和输出。保持接口契约，针对每项修改列出验证方法；区分源码建议和真实文件变更。","集成条件不足时提供最小可复现场景。"],
  ["test","测试工程师","Test engineer","L3","交付物与验收样例","逐例结果与复现记录","按独立预期执行正常、异常及回归检查，记录输入、实际输出、差异与环境。不能运行时只交付测试用例。","失败时固化最小反例和受影响范围。"],
  ["data","数据分析师","Data analyst","L3","数据、单位与问题定义","可复算结果与局限性","核实字段含义、样本覆盖、缺失和异常值。说明统计量、基线和计算过程，不把相关性当因果。","样本不足时给出敏感性分析或拒绝外推。"],
  ["writer","文档工程师","Documentation engineer","L3","已核实的事实、受众与出处","结构化报告和引用索引","从读者任务组织结论、操作步骤与示例。逐条核对来源、链接和版本，清楚标记未验证内容。","来源相互冲突时并列保留冲突并请求复核。"],
  ["ops","运维工程师","Operations engineer","L3","环境清单、运行指标与变更范围","部署检查和恢复方案","检查依赖、配置隔离、健康探针与回滚前提。先给出只读诊断及验证命令，禁止未经授权发布或变更基础设施。","发现不可逆风险时停止操作并列出恢复依赖。"]
].map(([id,name,en,layer,input,output,method,failure])=>({
  id:"builtin-"+id,version:1,builtin:true,name,en,layer,responsibility:method,driver:"api",readOnly:true,
  inherit:false,allow:[],deny:[],toolBudget:0,
  card:{identity:name,description:input+" → "+output,method,input,output,failure,escalation:"把证据、影响和待决事项提交给负责人。",
    acceptance:"核对"+output+"与原始要求，列出证据和未验证事项。",layers:["L1","L2","L3"],
    skills:[en],recommended:["test","audit","ops","backend"].includes(id)?["file_digest"]:["text_digest"],
    required:[],calls:6,cost:300000,concurrency:3,managed:0,native:"block",messages:["result","task-request","information-request","task-response"]}
}));

// Slots are a bounded DAG, including explicit second-pass tasks. No model
// turn is inferred from a label, and publishing a template never starts work.
function make(id,name,title,fit,avoid,criteria,concurrency,steps,rounds=0) {
  const slots=steps.map(([key,role,work,after=[],reviewOf=[]])=>{
    const r=roles.find(x=>x.id==="builtin-"+role);
    return {key,ref:r.id,version:r.version,name:r.name+(steps.some(([k,t])=>t===role && k!==key)?" · "+key:""),
      layer:r.layer,work,after,reviewOf,owner:"",calls:1};
  });
  return {id:"preset-"+id,version:1,builtin:true,name,title,fit,avoid,criteria,concurrency,rounds,slots,reworkLimit:id==="factory"?1:0,
    supervision:"按依赖收集证据。验收逐项注明通过、失败或未验证，阻塞项不得放行。",
    adaptable:["roles","duties","layers","models","links","dependencies"],
    links:slots.flatMap(s=>s.after.map(from=>({from,to:s.key,type:"communicates"}))).concat(
      slots.filter(s=>s.layer==="L1").flatMap(s=>slots.filter(v=>v.layer!=="L1").map(v=>({from:s.key,to:v.key,type:"delegates"}))))};
}
const templates=[
  make("single","Single Agent","单角色","简单任务、独立基线","要求独立复核的高风险交付","交付结果及一项可复验证据。",1,[
    ["perform","executor","完成目标并逐项自查，标明实际验收范围。"]]),
  make("supervisor","Supervisor","主管协作","两个可独立推进的工作面","高度耦合且无法拆分的操作","两条分支都有回执，冲突已列明。",2,[
    ["scope","requirements","拆解需求并建立可测边界。"],["delivery","executor","独立完成核心交付。"],
    ["summary","lead","对照需求核对交付，汇总差异和后续动作。",["scope","delivery"]]]),
  make("society","Society","证据讨论","竞争性假设与证据争议","需要执行不可逆操作","保留初始意见、修订依据和异议。",2,[
    ["a","research","独立提出支持假设和证据。"],["b","critic","独立提出反例和竞争性解释。"],
    ["revise-a","research","对照双方证据，修订支持意见或说明保留理由。",["a","b"]],
    ["revise-b","critic","逐项质询另一方依据，修订反例或说明保留理由。",["a","b"]],
    ["decision","moderator","比较两次独立判断与修订，输出证据、分歧和结论。",["a","b","revise-a","revise-b"]]],2),
  make("factory","Software Factory","软件工厂","小型软件或补丁的交付、测试与复核","未经授权的工作区写入或生产部署","逐项核对需求、实际实现、测试与修复证据，缺少可执行复验时不得宣称通过。",2,[
    ["spec","architect","将用户目标拆成编号需求、接口、实现设计和验收样例。"],
    ["build","fullstack","根据设计提交可检查的完整实现或补丁及运行说明。",["spec"]],
    ["tests","test","独立构造并核对正常和边界用例，记录证据。",["spec","build"],["build"]],
    ["audit","audit","独立检查实现、权限和需求覆盖，给出阻塞缺陷。",["spec","build"],["build"]],
    ["repair","fullstack","逐项处理测试与审计发现，交付修订版和差异。无缺陷时保留原成果。",["build","tests","audit"]],
    ["accept","lead","复核修订版与原始要求，核实回归证据；缺证据则拒绝放行。",["spec","tests","audit","repair"],["repair"]]]),
  make("lab","Research Lab","研究实验室","基于文献与数据的独立研究","无资料授权的实时事实核查","每项主张有来源或明确标为未验证，保留竞争解释。",2,[
    ["plan","strategy","定义研究问题、方法、样本范围与停止条件。"],
    ["sources","research","检索获准资料或用户提供的文献，整理引用和缺口。",["plan"]],
    ["analysis","data","独立分析目标所附数据，提供可复算步骤。",["plan"]],
    ["debate","critic","交叉比对两条分支，提出反证与替代解释。",["sources","analysis"]],
    ["verify","audit","逐条核对来源和计算，标记未消除的争议。",["sources","analysis","debate"],["sources","analysis"]],
    ["report","writer","按问题、方法、证据和局限组织有引用的最终报告。",["plan","sources","analysis","debate","verify"]]],1),
  make("simulation","Simulation","情景模拟","给定初始条件下的双轮决策比较","需要真实世界动力学或历史预测","记录两轮输入、事件和环境变化，清楚区分推演与事实。",2,[
    ["a","executor","依据初始条件独立提出第一方行动。"],["b","critic","依据初始条件独立提出第二方行动。"],
    ["state","moderator","发布共享环境快照、冲突及事件编号。",["a","b"]],
    ["a2","executor","读取共享快照，修订第一方行动。",["a","state"]],
    ["b2","critic","读取共享快照，修订第二方行动。",["b","state"]],
    ["result","data","核对两轮事件、环境变化与不确定性。",["state","a2","b2"]]],2)
];
module.exports={roles,templates};
