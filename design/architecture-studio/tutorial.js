/* Loaded only as an interactive tour in an unprivileged, isolated demo window. */
(() => {
  if (new URLSearchParams(location.search).get("tutorial") !== "1") return;
  const steps = [
    ["fly", "Open Roles and add a role to the demo project.", "打开角色面板，向演示项目添加一个角色。"],
    ["addrole", "Pick a role with +. Each project gets an independent instance.", "点击 ＋ 添加角色。每个项目都拥有独立实例。"],
    ["itab", "Select a node, then Bindings. Inspect its tools, model and reasoning level.", "选中节点，进入「绑定」，查看和调整工具、模型与推理档位。"],
    ["connect", "Choose Connect, then two nodes to create a directed relationship.", "点击「连接」，选择两个节点建立定向关系。"],
    ["runbtn", "Pause or resume the simulated run from the toolbar.", "在工具栏暂停或恢复模拟运行。"],
    ["dtab", "Inspect Comms and Replay in the bottom dock.", "在底部切换通信与回放，查看发送方和接收方。"],
    ["guide", "Select a node, open Live and send simulated guidance. No real delivery.", "选中节点，在运行页发送模拟指导。不会真实派发。"],
  ];
  const area = document.createElement("aside");
  area.style.cssText = "position:fixed;z-index:100000;bottom:40px;left:10px;width:235px;border:1px solid var(--accent);background:var(--surface);box-shadow:0 5px 20px #0002;padding:13px;border-radius:12px";
  document.body.append(area);
  const mark = document.createElement("style");
  document.head.append(mark);
  let i = 0;
  function show() {
    const zh = CO.lang === "zh";
    area.innerHTML = `<b style="color:var(--accent)">${zh?"模拟教程 · 无真实执行":"Simulation · no real actions"}　${i+1}/${steps.length}</b>
      <p>${steps[i][zh?2:1]}</p><div class="row"><button class="btn" id="back">${zh?"上一步":"Back"}</button>
      <button class="btn primary" id="next">${i===steps.length-1?(zh?"完成":"Done"):(zh?"下一步":"Next")}</button></div>`;
    area.querySelector("#next").onclick = advance;
    area.querySelector("#back").onclick = () => { i=Math.max(0,i-1);show(); };
    mark.textContent = `[data-act="${steps[i][0]}"]${i===2?'[data-arg="bindings"]':""}{outline:2px solid var(--accent);outline-offset:1px}`;
  }
  function advance() { if (i===steps.length-1) window.close(); else {i++;show();} }
  document.addEventListener("click", event => {
    const el = event.target.closest("[data-act]");
    if (!el) return;
    if (el.dataset.act===steps[i][0] && (i!==2 || el.dataset.arg==="bindings") && i<steps.length-1) advance();
    else show();
  }, true);
  show();
})();
