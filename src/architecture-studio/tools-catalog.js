"use strict";
// Human-readable Tools, Skills, Vendor Capabilities, Role Archetype colors,
// Topology SVG generator, and Truthful Role Permission mapping.
window.OrgCatalog = (() => {
  const isZh = () => typeof CO !== "undefined" && CO.lang === "zh";
  const L = (zh, en) => (isZh() ? zh : en);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));

  // Distinct harmonious avatar hues keyed by preset/role archetype
  const ROLE_HUES = {
    lead: 254, manager: 232, strategy: 268,
    requirements: 202, architect: 184, research: 215, audit: 350, critic: 14, moderator: 282, "test-design": 34,
    executor: 158, frontend: 318, backend: 168, fullstack: 152, test: 32, data: 194, writer: 44, ops: 208,
  };
  function hueFor(role) {
    const id = String(role?.id || role?.ref || "").replace(/^builtin-/, "");
    if (ROLE_HUES[id] != null) return ROLE_HUES[id];
    const name = String(role?.name || "");
    if (/总协调|总指挥|coordinator|director/i.test(name)) return 254;
    if (/审计|audit/i.test(name)) return 350;
    if (/架构|architect|lead/i.test(name)) return 184;
    if (/需求|产品|pm|requirements|manager/i.test(name)) return 202;
    if (/设计|design|前端|frontend/i.test(name)) return 318;
    if (/测试|qa|test/i.test(name)) return 32;
    if (/研究|research/i.test(name)) return 215;
    if (/数据|data|分析/i.test(name)) return 194;
    if (/文档|撰稿|writer|doc/i.test(name)) return 44;
    const layer = typeof role?.layer === "number" ? role.layer : Number(String(role?.layer || "L2").replace(/\D/g, "")) || 2;
    return ({ 1: 254, 2: 190, 3: 156 })[layer] || 220;
  }
  function initials(name) {
    const clean = String(name || "").trim();
    if (!clean) return "?";
    const cjk = clean.match(/[\u4e00-\u9fff]/);
    if (cjk) return cjk[0];
    return clean.split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase() || clean[0].toUpperCase();
  }
  function avatarHtml(role, size = 28) {
    const name = typeof role === "string" ? role : (role?.name || role?.title || "");
    return `<span class="av" style="--h:${hueFor(role)};--s:${size}px">${esc(initials(name))}</span>`;
  }
  function layerLabel(layer) {
    const n = typeof layer === "number" ? layer : Number(String(layer || "L2").replace(/\D/g, "")) || 2;
    if (n === 1) return L("决策层", "Direction");
    if (n === 2) return L("管理层", "Management");
    return L("执行层", "Execution");
  }

  // Real capability registry → accurate user-friendly Chinese & English metadata
  const TOOL_META = {
    text_digest: {
      zh: "文本校验摘要", en: "Text Digest",
      descZh: "计算文本的 SHA-256 哈希与 UTF-8 字节长度（只读，无副作用）。",
      descEn: "Computes SHA-256 hash and UTF-8 byte length of text (read-only).",
    },
    file_digest: {
      zh: "项目文件校验摘要", en: "File Digest",
      descZh: "计算角色已获授权的项目文件 SHA-256 校验和与字节数（只读）。",
      descEn: "Computes SHA-256 checksum and byte size of a permitted project file (read-only).",
    },
    source_verify: {
      zh: "ES 模块构建与验收检查", en: "Source Module Verification",
      descZh: "确定性构建并对照 acceptance.json 分阶段核验 src/ 下的已授权 ES 模块（只读）。",
      descEn: "Deterministic build and staged verification of permitted src/ ES modules against acceptance.json.",
    },
    integrity_review: {
      zh: "文本完整性核查技能", en: "Text Integrity Review Skill",
      descZh: "指导智能体使用文本校验摘要核对字节长度与哈希值（依赖：文本校验摘要）。",
      descEn: "Guides agents to verify UTF-8 byte length and SHA-256 digest together (requires Text Digest).",
    },
  };

  const VENDOR_FEATURE_META = {
    independentInstance: {
      zh: "独立实例隔离", en: "Independent Instance",
      descZh: "为角色分配独立运行上下文与状态跟踪。",
      descEn: "Isolates role execution context and state tracking.",
    },
    createSession: {
      zh: "创建专属会话", en: "Create Dedicated Session",
      descZh: "在厂商客户端或程序化通道中为任务新建隔离会话。",
      descEn: "Creates an isolated session in the vendor runtime for a task.",
    },
    bindSession: {
      zh: "绑定既有会话", en: "Bind Existing Session",
      descZh: "核验身份后将角色关联到已有的原生会话线程。",
      descEn: "Binds a role to an existing verified vendor session thread.",
    },
    roleInstructions: {
      zh: "角色系统指令", en: "Role System Instructions",
      descZh: "向执行者传递角色职责、边界与验收要求。",
      descEn: "Supplies role duties, boundaries, and acceptance instructions.",
    },
    workspaceScope: {
      zh: "工作区范围约束", en: "Workspace Scope",
      descZh: "将执行限定在项目工作目录或隔离副本内。",
      descEn: "Constrains execution to the project root or an isolated copy.",
    },
    readOnly: {
      zh: "只读沙箱保障", en: "Read-Only Guarantee",
      descZh: "由厂商运行环境强制限制为只读复核，防止写入副作用。",
      descEn: "Provider-enforced read-only sandbox preventing write side effects.",
    },
    disableSubagents: {
      zh: "强制禁用厂商子代理", en: "Enforce Subagent Block",
      descZh: "禁止厂商客户端在后台自行派生未受控子代理。",
      descEn: "Prevents the vendor runtime from spawning uncontrolled subagents.",
    },
    maxSubagents: {
      zh: "子代理数量上限", en: "Subagent Count Limit",
      descZh: "限制单次会话中并发运行的厂商子代理数量。",
      descEn: "Caps concurrent vendor subagents within a session.",
    },
    observeState: {
      zh: "运行状态观测", en: "State Observation",
      descZh: "观测会话活跃状态、回合开始与完成信号（不等于执行授权）。",
      descEn: "Observes session activity and turn lifecycle (separate from execution grants).",
    },
    observeSubagents: {
      zh: "子代理活动观测", en: "Subagent Observation",
      descZh: "在运行视图中追踪厂商派生子代理的生命周期。",
      descEn: "Tracks vendor subagent lifecycle events in the live view.",
    },
    steer: {
      zh: "运行中定向指导", en: "Live Steering",
      descZh: "向精确验证的活跃回合追加人工指导。",
      descEn: "Sends human guidance to an exact verified active turn.",
    },
    interrupt: {
      zh: "运行中请求中断", en: "Live Interruption",
      descZh: "向活跃回合发出中断请求并等待厂商确认回执。",
      descEn: "Requests interruption of an active turn and awaits a provider receipt.",
    },
    usage: {
      zh: "用量与 Token 回报", en: "Usage Reporting",
      descZh: "接收厂商回传的 Token 用量与额度消耗快照。",
      descEn: "Collects provider-reported token usage and quota snapshots.",
    },
    structuredOutput: {
      zh: "结构化回执输出", en: "Structured Output",
      descZh: "按 JSON Schema 约束返回可机器核验的结论与证据。",
      descEn: "Returns JSON Schema-constrained verdicts and evidence.",
    },
    toolControl: {
      zh: "工具权限边界控制", en: "Tool Boundary Control",
      descZh: "按策略启用或禁用命令行、文件写入、网络与 MCP 工具。",
      descEn: "Enables or restricts shell, file write, web, and MCP tools by policy.",
    },
    selectModel: {
      zh: "指定模型选择", en: "Model Selection",
      descZh: "由宿主显式选择目标模型并校验厂商回显结果。",
      descEn: "Explicitly selects the target model and checks provider receipts.",
    },
    selectEffort: {
      zh: "指定推理强度", en: "Reasoning Effort Selection",
      descZh: "在模型声明支持的档位范围内显式设置推理深度。",
      descEn: "Explicitly sets reasoning effort within model-declared levels.",
    },
    configureTools: {
      zh: "工具白名单配置", en: "Tool Configuration",
      descZh: "按角色与项目权限上限配置可用工具集合。",
      descEn: "Configures allowed tools bounded by project and role policies.",
    },
    background: {
      zh: "后台静默执行", en: "Background Execution",
      descZh: "无需抢占桌面焦点即可在后台运行任务并回报进度。",
      descEn: "Runs tasks in the background without stealing foreground focus.",
    },
    nativeSubagents: {
      zh: "厂商内部子代理", en: "Vendor Native Subagents",
      descZh: "厂商运行时内部派生的子代理（与 MAS 托管子代理独立治理）。",
      descEn: "Vendor-spawned internal subagents (governed separately from MAS children).",
    },
    limitNativeSubagents: {
      zh: "限制厂商子代理数量", en: "Limit Vendor Subagents",
      descZh: "为厂商客户端内部派生的子代理设置并发上限。",
      descEn: "Caps concurrent vendor-spawned subagents.",
    },
    disableNativeSubagents: {
      zh: "强制禁止厂商子代理", en: "Disable Vendor Subagents",
      descZh: "通过运行参数强制关闭厂商客户端内部子代理派生。",
      descEn: "Enforces disabling vendor-internal subagent spawning.",
    },
    discoverNativeSubagents: {
      zh: "发现厂商子代理", en: "Discover Vendor Subagents",
      descZh: "通过状态钩子或日志观测厂商客户端派生的子代理。",
      descEn: "Observes vendor-spawned subagents via hooks or logs.",
    },
    peerMessages: {
      zh: "成员横向通信", en: "Peer Messaging",
      descZh: "在已连接的组织成员之间传递任务结果与协作消息。",
      descEn: "Exchanges structured messages between connected org members.",
    },
    lifecycle: {
      zh: "任务生命周期控制", en: "Lifecycle Control",
      descZh: "统一追踪排队、运行、完成、阻塞与失败状态转换。",
      descEn: "Tracks queued, running, completed, blocked, and failed states.",
    },
    cancel: {
      zh: "取消任务执行", en: "Cancel Execution",
      descZh: "向运行中任务发出取消请求并阻止自动重启。",
      descEn: "Requests task cancellation and prevents automatic restart.",
    },
    pause: {
      zh: "暂停任务调度", en: "Pause Execution",
      descZh: "在安全边界暂停新回合派发，等待用户手动恢复。",
      descEn: "Pauses new turn dispatch at a safe boundary until resumed.",
    },
    resume: {
      zh: "恢复任务执行", en: "Resume Execution",
      descZh: "重新核验权限与额度后继续已暂停或中断的任务。",
      descEn: "Resumes paused or interrupted work after rechecking grants and quota.",
    },
    subscriptionQuota: {
      zh: "订阅配额信号观测", en: "Subscription Quota Observation",
      descZh: "采集厂商客户端上报的订阅剩余额度与重置窗口信号。",
      descEn: "Reads provider-reported subscription quota and reset windows.",
    },
    artifacts: {
      zh: "交付物与证据收集", en: "Artifacts & Evidence",
      descZh: "归档任务输出、文件校验回执与验收证据供复核。",
      descEn: "Records deliverables, file verification receipts, and evidence.",
    },
  };

  function humanReadinessIssue(code) {
    if (!code) return "";
    const map = {
      PROFILE_CHANGED: L("模型配置已变更或未绑定，请选择 API 模型", "Model profile changed or unbound — select a profile"),
      MISSING_PROFILE: L("尚未绑定可用的 API 模型配置", "No configured API model bound"),
      NO_MODEL: L("请先在「模型与 API」中配置模型", "Configure a model in Models & API first"),
      NO_API_KEY: L("所选模型尚未配置 API Key", "Selected model has no API key"),
      PROVIDER_UNAVAILABLE: L("当前本机客户端不可用或未就绪", "Local client unavailable"),
      FILE_REQUIRED: L("需在角色高级配置中授权至少一个项目文件", "Authorize at least one project file in Advanced"),
      ROOT_REQUIRED: L("需先为项目绑定本地 Git 工作目录", "Bind a local Git folder to this project first"),
      UNAVAILABLE: L("当前执行通道不可用", "Execution driver unavailable"),
    };
    return map[code] || code;
  }

  function humanToolName(id, cap) {
    if (TOOL_META[id]) return isZh() ? TOOL_META[id].zh : TOOL_META[id].en;
    if (cap?.type === "mcp") return cap.name || id;
    const feat = cap?.name || String(id || "").split(".").pop();
    if (VENDOR_FEATURE_META[feat]) return isZh() ? VENDOR_FEATURE_META[feat].zh : VENDOR_FEATURE_META[feat].en;
    return cap?.name || id;
  }

  function humanToolDesc(id, cap) {
    if (TOOL_META[id]) return isZh() ? TOOL_META[id].descZh : TOOL_META[id].descEn;
    if (cap?.type === "mcp") return cap.description || L("来自项目注册的外部 MCP 工具。", "External MCP tool registered for this project.");
    const feat = cap?.name || String(id || "").split(".").pop();
    if (VENDOR_FEATURE_META[feat]) return isZh() ? VENDOR_FEATURE_META[feat].descZh : VENDOR_FEATURE_META[feat].descEn;
    return cap?.description || "";
  }

  function capabilityGroup(cap) {
    if (!cap) return "builtin";
    if (cap.type === "mcp") return "mcp";
    if (cap.type === "skill" || cap.type === "native-skill") return "skill";
    if (cap.type === "native-tool" || cap.type === "programmable") return "vendor";
    return "builtin";
  }

  function sideEffectLabel(se) {
    return ({
      "read-only": L("只读", "Read-only"),
      idempotent: L("幂等", "Idempotent"),
      "side-effecting": L("可产生变更", "Side-effecting"),
      "approval-required": L("每次需审批", "Approval required"),
    })[se] || (se || L("仅元数据", "Metadata"));
  }

  function verificationBadge(v, available) {
    if (v === "local" || v === "verified") return { cls: "ok", text: available === false ? L("未启用", "Disabled") : L("已验证", "Verified") };
    if (v === "advisory" || v === "partial") return { cls: "warn", text: L("部分保障", "Partial") };
    if (v === "unsupported") return { cls: "danger", text: L("不支持", "Unsupported") };
    return { cls: "", text: L("未验证", "Unverified") };
  }

  function providerLabel(p) {
    return ({
      character: "Character OS",
      codex: "Codex",
      antigravity: "Antigravity",
      "configured-api": L("已配置 API", "Configured API"),
    })[p] || p || "Character OS";
  }

  // Truthful mapping of Claude's 5 permission pills onto real MAS role capabilities.
  // NEVER fakes enforcement or claims capabilities the backend does not possess.
  function rolePermissions(role, project) {
    const driver = role.driver || "api";
    const isApi = driver === "api";
    const isProg = driver === "programmable";
    const allow = Array.isArray(role.allow) ? role.allow : [];
    const hasFiles = Array.isArray(role.files) && role.files.length > 0;
    const apiCanFile = isApi && (allow.includes("file_digest") || allow.includes("source_verify") || hasFiles);
    const readOn = isApi ? apiCanFile : hasFiles;
    const writeOn = isApi ? role.readOnly === false : (isProg ? Boolean(role.sourceWrite || role.proposePatch) : false);
    const runSupported = isProg && role.provider === "codex" && Boolean(role.sourceWrite);
    const spendOn = isApi;
    return [
      {
        key: "read", icon: "file", label: L("读取文件", "Read files"),
        on: readOn, supported: true,
        tip: isApi
          ? L("启用项目文件校验工具（需在项目工具上限与允许文件范围内）", "Enables file_digest within project tool ceiling & permitted files")
          : L("允许复核指定的相对路径项目文件（需配置允许文件列表）", "Allows reviewing permitted relative project files"),
      },
      {
        key: "write", icon: "edit", label: L("编辑文件", "Edit files"),
        on: writeOn, supported: isApi || isProg,
        tip: isApi
          ? L("关闭严格只读以允许经审批的外部/MCP 工具；API 角色默认不直接写本地文件", "Disables strict read-only for approval-gated MCP tools; API has no ambient local write")
          : isProg
            ? L("允许在隔离副本中使用编程写入工具（多文件工程接续需项目交接授权）", "Allows coding writes in isolated workspace copies (requires handoff authorization)")
            : L("原生客户端编辑不由宿主强制管控", "Native desktop client edits are not host-enforced"),
      },
      {
        key: "run", icon: "terminal", label: L("运行命令", "Run commands"),
        on: runSupported, supported: false,
        tip: isProg && role.provider === "codex"
          ? L("仅在「编辑文件（隔离源码副本）」启用时由 Codex 沙箱执行构建与测试，无法单独开放终端", "Sandboxed build/test only when isolated module edits are enabled; arbitrary shell is off")
          : L("当前驱动未开放通用本机终端命令权限", "Arbitrary shell commands are disabled for this driver"),
      },
      {
        key: "net", icon: "globe", label: L("联网", "Use internet"),
        on: false, supported: false,
        tip: L("网络访问默认关闭；仅受宿主显式 HTTPS 来源策略约束", "Network access is off by default; governed only by explicit host HTTPS origin policy"),
      },
      {
        key: "spend", icon: "bolt", label: L("动用 API 额度", "Spend API credit"),
        on: spendOn, supported: true,
        tip: isApi
          ? L("此角色使用已配置的计费 API 模型（受项目 API 调用上限约束）", "Uses configured API model profile (governed by project API call cap)")
          : L("此角色使用订阅客户端；如需切换为 API 请在上方切换执行方式", "Uses subscription client; switch AI mode above to use API"),
      },
    ];
  }

  // Dynamic SVG topology generator from REAL template slots/links OR project roles/edges!
  function miniTopoSvg(items, links, opts = {}) {
    const W = opts.w || 236, H = opts.h || 100;
    const nodes = (items || []).map((item, idx) => ({
      id: item.key || item.id || ("n" + idx),
      name: item.name || "",
      layer: Number(String(item.layer || "L2").replace(/\D/g, "")) || 2,
      ref: item.ref || item.id || "",
      owner: item.owner || "",
    }));
    if (!nodes.length) {
      return `<svg viewBox="0 0 ${W} ${H}" class="${opts.cls || "topo"}"><text x="${W / 2}" y="${H / 2 + 4}" text-anchor="middle" fill="var(--ink-3)" font-size="11">${esc(L("空白架构", "Empty graph"))}</text></svg>`;
    }
    const layersPresent = [1, 2, 3].filter(l => nodes.some(n => n.layer === l));
    const coords = new Map();
    const rowY = l => {
      const idx = layersPresent.indexOf(l);
      if (layersPresent.length === 1) return H / 2;
      const top = 20, bot = H - 20;
      return top + (bot - top) * (idx / (layersPresent.length - 1));
    };
    for (const l of layersPresent) {
      const group = nodes.filter(n => n.layer === l);
      const y = rowY(l);
      const padX = Math.min(34, W / (group.length + 1));
      const span = W - padX * 2;
      group.forEach((n, i) => {
        const x = group.length === 1 ? W / 2 : padX + span * (i / (group.length - 1));
        coords.set(n.id, { x, y, n });
      });
    }
    const allEdges = [];
    const seen = new Set();
    for (const l of links || []) {
      const from = l.from || l.a, to = l.to || l.b;
      const kind = l.type === "delegates" || l.type === "delegate" || l.kind === "delegate" ? "delegate"
        : l.type === "owns" || l.type === "own" || l.kind === "own" ? "own" : "comm";
      const k = `${kind}:${from}:${to}`;
      if (!seen.has(k) && coords.has(from) && coords.has(to)) { seen.add(k); allEdges.push({ from, to, kind }); }
    }
    for (const n of nodes) {
      if (n.owner && coords.has(n.owner) && coords.has(n.id)) {
        const k = `own:${n.owner}:${n.id}`;
        if (!seen.has(k)) { seen.add(k); allEdges.push({ from: n.owner, to: n.id, kind: "own" }); }
      }
    }
    const edgePaths = allEdges.map(e => {
      const a = coords.get(e.from), b = coords.get(e.to);
      const dy = b.y - a.y;
      const d = Math.abs(dy) > 10
        ? `M${a.x.toFixed(1)} ${a.y.toFixed(1)} C${a.x.toFixed(1)} ${(a.y + dy * 0.5).toFixed(1)} ${b.x.toFixed(1)} ${(b.y - dy * 0.5).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`
        : `M${a.x.toFixed(1)} ${a.y.toFixed(1)} L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      return `<path d="${d}" class="te ${e.kind}"/>`;
    }).join("");
    const nw = nodes.length > 6 ? 18 : 22, nh = nodes.length > 6 ? 10 : 12;
    const rects = nodes.map(n => {
      const c = coords.get(n.id);
      const hue = hueFor(n);
      return `<rect x="${(c.x - nw / 2).toFixed(1)}" y="${(c.y - nh / 2).toFixed(1)}" width="${nw}" height="${nh}" rx="3.5" fill="hsl(${hue} 65% 56% / .88)"/>`;
    }).join("");
    return `<svg viewBox="0 0 ${W} ${H}" class="${opts.cls || "topo"}" aria-hidden="true">${edgePaths}${rects}</svg>`;
  }

  function templateTopo(tpl, opts) {
    return miniTopoSvg(tpl?.slots || [], tpl?.links || [], opts);
  }

  function projectTopo(proj, opts) {
    const links = [
      ...(proj?.edges || []),
      ...(proj?.design?.delegations || []).map(d => ({ ...d, type: "delegates" })),
      ...(proj?.design?.jobs || []).filter(j => j.parent).map(j => ({ from: j.parent, to: j.role, type: "owns" })),
    ];
    return miniTopoSvg(proj?.roles || [], links, opts);
  }

  function summarizeDiff(diff) {
    const fieldName = f => ({
      name: L("项目名称", "Project name"),
      goal: L("最终目标", "Final goal"),
      mode: L("架构模式", "Architecture mode"),
      defaultProfile: L("项目默认模型", "Project default model"),
      allowed: L("项目工具上限", "Project tool ceiling"),
      defaults: L("默认工具", "Default tools"),
      toolBudget: L("工具调用上限", "Tool call budget"),
      share: L("向个人 Agent 共享", "Share with Personal Agent"),
      roles: L("团队成员", "Team members"),
      edges: L("通信关系", "Communication links"),
      design: L("任务与委派计划", "Task & delegation plan"),
      resources: L("预算与资源调度", "Budget & resource policy"),
      evolution: L("演化策略", "Evolution policy"),
      blueprint: L("团队蓝图", "Team blueprint"),
      production: L("模板基线", "Template baseline"),
      library: L("角色库来源", "Library source"),
    })[f] || f;
    return (diff || []).map(d => {
      let summary = "";
      if (d.field === "roles" && Array.isArray(d.before) && Array.isArray(d.after)) {
        const beforeNames = new Map(d.before.map(r => [r.id, r]));
        const afterNames = new Map(d.after.map(r => [r.id, r]));
        const added = d.after.filter(r => !beforeNames.has(r.id)).map(r => r.name);
        const removed = d.before.filter(r => !afterNames.has(r.id)).map(r => r.name);
        const changed = d.after.filter(r => beforeNames.has(r.id) && JSON.stringify(beforeNames.get(r.id)) !== JSON.stringify(r)).map(r => r.name);
        const parts = [];
        if (added.length) parts.push(L("新增：", "Added: ") + added.join("、"));
        if (removed.length) parts.push(L("移除：", "Removed: ") + removed.join("、"));
        if (changed.length) parts.push(L("更新：", "Updated: ") + changed.join("、"));
        summary = parts.join(" · ") || L(`${d.after.length} 位成员`, `${d.after.length} members`);
      } else if (d.field === "edges" && Array.isArray(d.before) && Array.isArray(d.after)) {
        summary = L(`${d.before.length} 条 → ${d.after.length} 条连接`, `${d.before.length} → ${d.after.length} links`);
      } else if (d.field === "allowed" || d.field === "defaults") {
        const fmt = a => (Array.isArray(a) && a.length ? a.map(id => humanToolName(id)).join("、") : L("无", "None"));
        summary = `${fmt(d.before)} → ${fmt(d.after)}`;
      } else if (typeof d.after === "string" || typeof d.after === "number" || typeof d.after === "boolean") {
        const fmtV = v => v === true ? L("开启", "On") : v === false ? L("关闭", "Off") : (v == null || v === "" ? "—" : String(v));
        summary = `${fmtV(d.before)} → ${fmtV(d.after)}`;
      } else {
        summary = L("配置已更新（可展开下方查看详细变更）", "Configuration updated (expand details below)");
      }
      return { title: fieldName(d.field), detail: summary, summary };
    });
  }

  return {
    hueFor, initials, avatarHtml, layerLabel,
    humanToolName, humanToolDesc, humanReadinessIssue, capabilityGroup, sideEffectLabel, verificationBadge, providerLabel,
    rolePermissions, miniTopoSvg, templateTopo, projectTopo, summarizeDiff,
  };
})();
