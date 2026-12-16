# 第三章 · 跨执行者交接包与工程工作区保护

当 Antigravity 写完前半段模块后额度耗尽，怎么把接力棒安全交到 Codex 手里，同时确保：（1）接替者看到的是经过核验的真实工程状态，而不是上一棒的幻觉或私有聊天垃圾；（2）原执行者即使延迟返回，也绝不能覆盖接替者的工作；（3）哪怕在“把新代码覆盖回项目目录”的一瞬间断电，用户的原有源码和未提交笔记也不会丢失？

本章对应 [src/mas/handoff.js](../../src/mas/handoff.js)、[src/mas/takeover.js](../../src/mas/takeover.js)、[src/mas/source-workspace.js](../../src/mas/source-workspace.js) 与 [src/mas/source-acceptance.js](../../src/mas/source-acceptance.js)。

## 1．Handoff Package 与任务所有权

在 Character OS 中，**交接不是把整个聊天记录复制粘贴给另一个 Agent**，而是一次受事务、哈希摘要和版本栅栏保护的“所有权移交协议”。

### 核心调用链

```text
takeover.js: request(runId, options) / 额度故障自动触发
  → check()            // 检查是否存在未决外部执行、用户暂停或取消
  → handoff.js: pack(run, h, files, resources, task)
                       // 生成 character-os.handoff.v1 并计算 SHA-256
  → handoff.js: choose({ run, h, p, row, scheduler, ... })
                       // 仅从项目显式授权的 successors 中选出权限兼容且可用者
  → handoff.js: verify(packet, run, h)
                       // 接收前再次校验 SHA-256、任务 ID、版本与文件摘要
  → runtime.acceptHandoff(...)
                       // 在单事务内切换 task.agentId 并递增 assignmentVersion
```

### 交接包里带什么，坚决不带什么

阅读 [src/mas/handoff.js](../../src/mas/handoff.js) 的 `pack()` 可以清楚看到信息边界：

- **必须携带（经 `clean()` 脱敏并受 `sha256` 密封）**：
  - 协议头与身份：`schema: "character-os.handoff.v1"`、原 `runId`、`taskId`、原执行者与模型身份（`identity()`）、交接原因（如 `POOL_EMPTY`）。
  - 目标与约束：原始目标、验收条件、剩余工作说明、已累计调用次数与预算余额（接替者继承而非重置预算）。
  - 客观事实（`facts`）：上游已完成任务的已核验写入回执（`write`）、Git 基线锚点（`anchor`）、受控文件摘要与截断摘录（`evidence()`、`excerpts()`，带大小上限）。
- **坚决不带**：
  - 原角色的私有工作记忆（Working Memory）与冗长中间推理。
  - 未经核验的模型自报结论、原始认证凭据（`clean()` 显式剔除 `cookie` / `session_token` / `client_secret` 等敏感模式）。

### 所有权切换与防“脑裂”栅栏

1. **同一任务 ID，递增 `assignmentVersion`**：`acceptHandoff` 不新建平行任务来掩盖历史，而是保持原 `task.id`，将当前执行者指向新实例并递增指派版本。原实例、原回合记录和用量永久留在账本中。
2. **Stale Predecessor 无法反客为主**：任何旧执行者的延迟回执在试图提交或落盘时，都会核对当前任务所有权与 `assignmentVersion`；版本落后立即拒绝为 `STALE_EXECUTION`。
3. **未知执行绝对禁止交接**：[src/mas/takeover.js](../../src/mas/takeover.js) 顶部的 `uncertain(run)` 只要发现 `durable.unresolved(t)` 或 `durable.uncertainTool(t)`，直接阻断交接。必须先等原外部会话终结或人工确认，防止两个执行者同时操作同一份外部状态。

---

## 2．工程工作区保护及变更核验

让外部编程 Agent 直接在用户真实仓库里改代码风险极高：它可能顺手改掉验收测试、修改授权范围外的文件、替换符号链接，或者改坏后把半成品留在工作树里。Phase 9.4–9.5.2 采用 **“隔离副本编辑 → 沙箱构建与测试 → 日志化目录原子发布 → 落盘复验”** 四段式保护。

### 核心调用链

```text
source-workspace.js: authorize() / authorizeHybrid()
  → inspect(root, plan)       // 记录 Git HEAD、未跟踪基线(anchor)与 acceptance.json 清单
  → prepare(run, task)        // 校验基线未漂移 → materialize() 拷贝授权 src/*.mjs 到隔离临时目录
  → Programmable Provider     // Antigravity / Codex 在全新隔离会话与临时目录内编辑源码
  → candidate(workspace, plan)// 读取临时目录产物并比对文件数/路径/大小/符号链接约束
  → source-acceptance.js: verify() / check()
                              // 在 node --permission 隔离进程内做 ESM 链接与全部用例测试
  → install(root, plan, task, deadline, checkpoint)
                              // 四阶段日志化原子替换真实项目 src/，并在每步落检查点
```

```mermaid
stateDiagram-v2
  [*] --> prepared : 沙箱验证通过，落盘 pendingSource 与 before(dev:ino, hashes)
  prepared --> moved : 校验 anchor/inode 未变，rename(src, .character-source-op/before)
  moved --> installed : 校验 before/anchor 未变，rename(.character-source-op/after, src)
  installed --> verified : 复验磁盘 src 哈希一致，安全清理 before 与日志目录
  verified --> [*]

  moved --> restored : 撤权或异常时 restoreOriginal() 将 before 原样移回 src
  restored --> [*]
```

### 五道安全防线（全部可在 `source-workspace.js` 与 `source-acceptance.js` 直接核对）

1. **基线锚点与工作区漂移检查（`anchor()`、`guard()`）**：
   启动前计算项目 `anchor`（Git 状态、非 `src/` 文件集合与 `acceptance.json` 的内容摘要）。只要在编辑或等待期间，用户或外部进程修改了验收测试、增删了根目录文件，或者动了授权 `src/` 之外的脏文件，`guard()` 和 `install()` 内的 `validate()` 会立刻以 `WORKSPACE_SCOPE_CHANGED` 或 `EVIDENCE_CHANGED` 拒绝发布，宁可中断也不静默覆盖。
2. **禁止符号链接逃逸与硬边界（`directory()`、`tree()`、`candidate()`）**：
   `directory()` 用 `lstatSync` 拒绝任何符号链接目录或文件替换；多文件工程合同显式限制最多 8 个 `src/` 直属 ES 模块、单文件大小上限、禁止嵌套目录与范围外路径。
3. **进程级最小权限验收器（[src/mas/source-acceptance.js](../../src/mas/source-acceptance.js)）**：
   验收器不是在主进程 `require()` 或 `eval()` 用户代码，而是拉起独立受限子进程（带 Node `--permission` 权限模型、限时超时、不继承多余写权限），先验证 ESM 静态链接（`build: "linked"`），再逐条执行 `acceptance.json` 中的输入并比对标准输出哈希。`verify()` 用于强制门禁（失败即抛错拒收），`check()` 用于诊断审计（返回结构化 `failedCases` 而不抛错）。
4. **基于 `dev:ino` 与目录重命名的原子发布（`install()`）**：
   POSIX/macOS 文件系统中，同卷上的目录 `fs.renameSync` 是原子操作。`install()` 先在临时目录 `.character-source-<op>/after` 中物化全部新模块并验证 `sourceHash`，再核验当前 `src` 的 `dev:ino`、`mode` 和逐文件 SHA-256 与 `w.before` 完全一致，随后执行两步原子重命名：
   - `rename(src, .character-source-<op>/before)` → 写检查点 `moved`
   - `rename(.character-source-<op>/after, src)` → 写检查点 `installed`
   最后验证磁盘上的新 `src/` 与预期 `sourceHash` 逐字节一致，再逐个校验 `before` 内部每个文件哈希后清理备份目录。
5. **精确崩溃恢复与撤权回滚（`restoreOriginal()`）**：
   如果进程在 `prepared`、`moved` 或 `installed` 任意一步崩溃：
   - 重启后通过 `.character-source-<op>` 日志目录的物理状态与 `w.before.identity`（`dev:ino`）就能精确判断当前处于哪一步，继续完成清理或安全续做，**绝不重新派发昂贵的外部模型回合**。
   - 如果目录中出现陌生的 `dev:ino` 或哈希不匹配的“外来镜像”，抛出 `WRITE_RECOVERY_CONFLICT` 拒绝自动回滚，绝不破坏用户手工改动。
   - 若在 `moved` 后、最终确认前权限被撤销，调用 `restoreOriginal()` 校验 `before` 完整无损且 `src` 不存在后，将原目录原子归位。

### 计算机科学关联

- **操作系统文件系统（inode、符号链接与原子 `rename`）**：检查 `st.dev + ":" + st.ino` 防止经典的 TOCTOU（Time-of-Check to Time-of-Use）目录掉包攻击；用同目录树下的 `rename` 实现多文件全有或全无（all-or-nothing）的目录级原子替换。
- **数据库恢复中的重做/撤销日志（Redo/Undo Journal）**：`.character-source-<op>/before` 扮演 Undo Image，`after` 扮演 Redo Image，SQLite 检查点（`prepared → moved → installed → verified`）构成持久状态机，使目录替换具备可重入的幂等恢复能力。

---

## 3．独立实现练习

1. **防篡改交接包校验器**：实现 `pack(task, files)` 与 `verify(packet, currentFiles)`。先计算所有文件内容摘要和包体 `sha256`；然后模拟两个攻击：（a）修改包内 `remainingWork` 文本但保留原 `sha256`；（b）不改包体，但在接收前悄悄改动磁盘上的一个输入文件。编写测试确保两种情况均被拒绝。
2. **目录级两阶段原子替换与崩溃注入**：编写一个 80 行的目录替换脚本，将 `src/` 替换为一组新文件，使用 `.journal-<op>/{before,after}` 记录 `prepared`、`moved`、`installed` 三个检查点。
   - 在每个检查点后手动 `process.exit(1)`，然后运行 `recover()` 函数；
   - 验证重启后最终 `src/` 内容完整、旧文件无残留；
   - 在 `moved` 状态手工把一个陌生文件放入 `src/`，验证 `recover()` 拒绝覆盖并报冲突。
3. **TOCTOU 与符号链接防御测试**：构造一个指向 `/tmp/outside` 的符号链接替代 `src` 或 `src/main.mjs`，对比 `fs.statSync`（跟随软链）与 `fs.lstatSync`（不跟随软链）的行为差异，并验证你的校验函数在写入前能够立即拦截软链。
