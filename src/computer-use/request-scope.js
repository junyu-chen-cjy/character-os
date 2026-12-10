"use strict";

const AGENT = /\b(?:codex|antigravity)\b/i;
const AGENT_COMMAND = /(?:委托|委派|交给|发给|让|会话|额度|模型|项目|状态|delegate|send|thread|session|quota|project|\bopen\b|打开|切换)/i;
const FILE_COMMAND = /(?:打开|查找|搜索|open|find|search|show).*?(?:文件夹|目录|文件(?!管理器|管理程式)|folder\b|directory\b|\bfile\b|(?:^|\s)(?:~\/|\/)|\.[a-z0-9]{2,5}(?=\s|$))/i;
const QUOTED_INPUT = /^["“「『`']([^"”」』`']+)["”」』`']/u;

function requestText(text) {
  // Quoted input can itself contain commands or application names.
  return String(text || "").replace(/(?:输入|键入|輸入|填写|type|enter|insert)\s*[:：]?\s*["“「『`][^"”」』`]*["”」』`]/gi, " input ");
}

function requestedInput(goal, hasDesktopTarget) {
  const trigger = /(?:^|[,，。;；\n]|然后|然後|接着|接著|并|並|\b(?:and|then)\b)\s*(?:(?:请|請|帮我|幫我|please)\s*)?(?:(在[^。！？;；\n]{1,48}(?:中|内|內|里|裡)|in [^,.\n]{1,48},)\s*)?(?:输入|键入|鍵入|輸入|填写|填寫|替换为|替換為|\b(?:type|enter|insert|replace(?: with)?)\b)\s*[:：]?\s*/gi;
  const values = new Set();
  let requested = false;
  for (const match of goal.matchAll(trigger)) {
    const tail = goal.slice(match.index + match[0].length);
    const literal = QUOTED_INPUT.exec(tail)?.[1];
    if (!literal && !hasDesktopTarget && !match[1]) continue;
    requested = true;
    if (literal) values.add(literal);
    else {
      const value = tail.split(/\s+in (?:its|the) |\s+and (?:verify|read)|(?:，|、|。|,\s*|\s+)?(?:并|並|然后|然後)(?:读取|讀取|验证|驗證|检查|檢查)|。|[\r\n]/i)[0].trim();
      if (value) values.add(value);
    }
  }
  return { requested, literal: values.size === 1 ? [...values][0] : null };
}

function desktopIntent(goal) {
  const text = requestText(goal);
  if (!text.trim() || (AGENT.test(text) && AGENT_COMMAND.test(text)) || FILE_COMMAND.test(text)) return null;
  const open = /^(?:(?:请|請|帮我|幫我|麻烦|接着|接著|然后|然後|再|现在|現在|先|please|then|now)\s*)*(?:打开|打開|启动|啟動|唤起|\bopen\b|\blaunch\b)|\b(?:open|launch)\s+(?:the\s+)?(?:app|application)\b/i.test(text);
  const focus = /切换到|切換到|切到|前置|聚焦|唤起|恢复窗口|恢復視窗|restore (?:the )?window|bring.*(?:front|foreground)|\bfocus\b|\bswitch to\b/i.test(text);
  const apps = /(?:运行|執行|已开|已開|正在开|已启动).{0,14}(?:应用|應用|程序)|(?:应用|應用|程序).{0,10}(?:运行|執行)|running (?:apps|applications)|which apps/i.test(text);
  const front = /前台|当前应用|目前應用|frontmost|active app|foreground app/i.test(text);
  const display = /显示器|顯示器|屏幕尺寸|screen (?:size|resolution)|\bdisplays\b|\bmonitors\b/i.test(text);
  const windows = /窗口|視窗|\bwindow(?:s)?\b/i.test(text);
  const read = /读取|讀取|查询|查詢|查看|看看|显示值|顯示值|辅助功能树|介面|界面|\b(?:read|inspect|observe)\b|display value/i.test(text);
  const screenshot = /截图|截圖|\bscreenshot\b|screen capture/i.test(text);
  const click = /点击|點擊|点按|按下|导航到|導航至|\bclick\b|\bnavigate to\b/i.test(text);
  const replace = /替换|替換|覆盖|覆寫|\breplace\b/i.test(text);
  const newDocument = /新建|新增|建立.{0,6}(?:文稿|文档|文件|視窗)|(?:新|空白).{0,4}(?:文档|文稿)|(?:new|blank).{0,8}(?:document|window)|(?:command|cmd|⌘)\s*\+?\s*n\b/i.test(text);
  const { requested: type, literal } = requestedInput(String(goal || ""), open || focus || click || newDocument
    || /输入框|輸入框|文本框|编辑器|編輯器|\b(?:editor|text field)\b/i.test(text));
  const scroll = /滚动|滾動|捲動|\bscroll\b/i.test(text);
  const system = /系统状态|系統狀態|系统版本|系統版本|辅助功能权限|\bos version\b|system (?:status|information)/i.test(text);
  const shortcut = /快捷键|快捷鍵|全选|全選|最小化|取消对话框|关闭对话框|恢复窗口|\b(?:escape|minimi[sz]e|restore|select all)\b|(?:cmd|command|⌘)\s*\+/i.test(text);
  const directRead = read && (windows || front || /显示|顯示|界面|介面|应用|應用|AX|\bapp\b/i.test(text));
  if (!(open || focus || apps || front || display || screenshot || click || type || newDocument || scroll || system || shortcut || directRead || (windows && read))) return null;
  const complex = /(?:依次|连续|連續|批量|循环|循環|直到|全自动|自動化|自动化|多步骤|反复|工作流|\b(?:automate|autonomously|until|batch|workflow|repeat)\b)/i.test(text);
  return { text, open, focus, apps, front, display, windows, read, screenshot, click, type, replace, newDocument, scroll, system, shortcut, complex, literal };
}

const BLOCKED = /^(?:ai\.junyuchen\.characteros|com\.apple\.(?:securityagent|keychainaccess|loginwindow|authorizationhost|coreservicesuiagent|terminal)|com\.googlecode\.iterm2)$/i;
const SETTINGS = /^com\.apple\.(?:systempreferences|systemsettings)$/i;
const PRIVATE_WINDOW = /^(?:com\.tencent\.(?:qq|xinwechat)|com\.apple\.(?:ichat|messages|mail)|com\.tinyspeck\.slackmacgap|com\.hnc\.discord|com\.microsoft\.teams2?|org\.whispersystems\.signal-desktop|ru\.keepcoder\.telegram|com\.bitwarden\.|com\.1password\.|com\.apple\.safari|com\.google\.chrome|org\.mozilla\.firefox|com\.microsoft\.edgemac|com\.brave\.browser)/i;
const UNSAFE_CONTROL = /\b(send|submit|post|publish|pay|delete|remove|erase|install|download|share|save|confirm|allow|authorize|unlock|sign[ -]?in|password)\b|发送|發送|提交|发布|發佈|支付|付款|删除|刪除|抹掉|安装|安裝|下载|下載|共享|保存|儲存|确认|確認|允许|允許|授权|授權|解锁|解鎖|登录|登入|密码|密碼/i;
const SAFE_SETTINGS_PAGES = new Set(["appearance", "外观", "外觀", "displays", "显示器", "顯示器", "sound", "声音", "聲音",
  "wallpaper", "墙纸", "牆紙", "screen saver", "屏幕保护程序", "螢幕保護程式", "desktop & dock", "桌面与程序坞", "桌面與 dock"]);

function normalize(text) { return String(text || "").normalize("NFKC").toLocaleLowerCase().trim(); }

function mentions(text, label) {
  const query = normalize(label);
  if (!query) return false;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (/[a-z0-9]/i.test(query)
    ? new RegExp(`(?<![a-z0-9_-])${escaped}(?![a-z0-9_-])`, "iu").test(normalize(text))
    : normalize(text).includes(query));
}

module.exports = { desktopIntent, mentions, normalize, BLOCKED, SETTINGS, PRIVATE_WINDOW, SAFE_SETTINGS_PAGES, UNSAFE_CONTROL };
