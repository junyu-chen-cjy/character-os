"use strict";

const http = require("node:http");

const PORT = Number(process.env.MOCK_SSE_PORT || 18991);

const RICH_MARKDOWN_REPLY = [
  "已完成本机实时服务配额读取与多端渲染核验。以下按技术规范展示 **数学公式**、**语法高亮代码** 与 **结构化对比表**：\n\n",
  "## 1. 缩放点积注意力与优化目标\n\n",
  "设查询矩阵 $Q \\in \\mathbb{R}^{n \\times d_k}$、键矩阵 $K$ 与值矩阵 $V$，当特征维度 $d_k = 64$ 时，缩放注意力定义为：\n\n",
  "$$\\mathrm{Attention}(Q, K, V) = \\mathrm{softmax}\\!\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right)V$$\n\n",
  "在单步参数更新中，正则化目标函数 $\\mathcal{L}(\\theta)$ 的梯度满足 $\\|\\nabla_{\\theta}\\mathcal{L}(\\theta)\\|_2 \\le \\tau$，配置文件路径如 `$HOME/.character-os` 保持原样不误判为公式。\n\n",
  "> 所有公式均在主进程安全编译为原生 `<math>` (MathML)，零外部脚本执行。\n\n",
  "## 2. 双窗口共享流式协调示例\n\n",
  "```typescript\n",
  "interface StreamPatch {\n",
  "  readonly sessionId: string;\n",
  "  readonly phase: \"reasoning\" | \"tool-running\" | \"answering\";\n",
  "  readonly text: string;\n",
  "}\n\n",
  "export function dispatchSharedPatch(patch: StreamPatch, targets: Set<(p: StreamPatch) => void>): number {\n",
  "  let delivered = 0;\n",
  "  for (const send of targets) {\n",
  "    send(patch);\n",
  "    delivered += 1;\n",
  "  }\n",
  "  return delivered;\n",
  "}\n",
  "```\n\n",
  "## 3. 界面形态与架构职责对比\n\n",
  "| 维度 | 伴随聊天 (Companion) | 聊天工作室 (Chat Studio) | 共享底层服务 |\n",
  "| --- | --- | --- | --- |\n",
  "| 窗口机制 | 轻量 `NSPanel` 跨全屏悬浮 | 标准 macOS 原生普通窗口 (`level=0`) | 独立宿主 · 互不干扰 |\n",
  "| 会话与记忆 | 实时同步当前对话 | 时间分组、检索、编辑、分支、归档 | `ChatService` + `MemoryCore` |\n",
  "| 工具与安全 | 内联简明卡片 | 可折叠脱敏参数/结果 + 授权确认单 | `Personal Agent Core` |\n",
];

function writeSse(res, obj) {
  res.write(`data: ${JSON.stringify(obj)}\n\n`);
}

const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url.startsWith("/v1/models")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      object: "list",
      data: [
        { id: "gpt-5.2", object: "model" },
        { id: "gpt-5.2-mini", object: "model" },
      ],
    }));
    return;
  }

  if (req.method === "POST" && req.url.startsWith("/v1/chat/completions")) {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", async () => {
      let body = {};
      try { body = JSON.parse(raw); } catch {}
      const msgs = Array.isArray(body.messages) ? body.messages : [];
      const maxTok = Number(body.max_completion_tokens || body.max_tokens || 0);
      const model = body.model || "gpt-5.2";

      if (!body.stream) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          id: "chatcmpl_test",
          model,
          choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 12, completion_tokens: 2, total_tokens: 14 },
        }));
        return;
      }

      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });

      if (maxTok > 0 && maxTok <= 16) {
        writeSse(res, { id: "chatcmpl_probe", model, choices: [{ index: 0, delta: { content: "OK" }, finish_reason: null }] });
        writeSse(res, { id: "chatcmpl_probe", model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 8, completion_tokens: 1, total_tokens: 9 } });
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }

      const hasToolResult = msgs.some((m) => m.role === "tool");
      const lastUser = [...msgs].reverse().find((m) => m.role === "user")?.content || "";
      const hasToolsParam = Array.isArray(body.tools) && body.tools.length > 0;

      if (!hasToolResult && hasToolsParam) {
        writeSse(res, {
          id: "chatcmpl_r0",
          model,
          choices: [{ index: 0, delta: { reasoning_content: "Checking quotas and requested tool actions..." }, finish_reason: null }],
        });
        await new Promise((r) => setTimeout(r, 260));

        const toolCalls = [
          {
            index: 0,
            id: "call_quota_verify_1",
            type: "function",
            function: { name: "get_quota", arguments: "{}" },
          },
        ];
        if (String(lastUser).includes("[CONFIRM-DEMO]")) {
          toolCalls.push({
            index: 1,
            id: "call_confirm_proj_2",
            type: "function",
            function: {
              name: "create_project",
              arguments: JSON.stringify({ name: "studio-verify-demo" }),
            },
          });
        }
        writeSse(res, {
          id: "chatcmpl_r0",
          model,
          choices: [{ index: 0, delta: { tool_calls: toolCalls }, finish_reason: null }],
        });
        writeSse(res, {
          id: "chatcmpl_r0",
          model,
          choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
          usage: { prompt_tokens: 180, completion_tokens: 28, total_tokens: 208 },
        });
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }

      writeSse(res, {
        id: "chatcmpl_r1",
        model,
        choices: [{ index: 0, delta: { reasoning_content: "Synthesizing formatted response..." }, finish_reason: null }],
      });
      await new Promise((r) => setTimeout(r, 240));

      const slowMode = String(lastUser).includes("[SLOW-STREAM]");
      const delayMs = slowMode ? 140 : 35;

      for (const chunk of RICH_MARKDOWN_REPLY) {
        if (res.writableEnded || res.destroyed) return;
        writeSse(res, {
          id: "chatcmpl_r1",
          model,
          choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }],
        });
        await new Promise((r) => setTimeout(r, delayMs));
      }

      if (!res.writableEnded && !res.destroyed) {
        writeSse(res, {
          id: "chatcmpl_r1",
          model,
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 320, completion_tokens: 245, total_tokens: 565 },
        });
        res.write("data: [DONE]\n\n");
        res.end();
      }
    });
    return;
  }

  res.writeHead(404);
  res.end("Not found");
});

if (require.main === module) {
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`MOCK_SSE_READY http://127.0.0.1:${server.address().port}/v1`);
  });
}

module.exports = { writeSse };
