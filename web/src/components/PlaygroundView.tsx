import React, { useState } from 'react';
import {
  Bell,
  Bot,
  Check,
  Code2,
  Copy,
  KeyRound,
  Mail,
  Sparkles,
  Terminal,
  Webhook,
} from 'lucide-react';
import type { Locale, ToastType, UserPortalPayload } from '../types/notify';
import {
  ALL_AI_PROMPT_METHODS,
  buildAiIntegrationPrompt,
  type AiPromptMethod,
} from '../lib/aiPrompts';

interface PlaygroundViewProps {
  locale: Locale;
  portal?: UserPortalPayload | null;
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

type SnippetLang = 'curl' | 'node' | 'python' | 'go';

export function PlaygroundView({ locale, portal, onNotify }: PlaygroundViewProps) {
  const isEn = locale === 'en-US';
  const lang: 'zh-CN' | 'en-US' = isEn ? 'en-US' : 'zh-CN';
  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://notify.example.com';

  const [selectedMethod, setSelectedMethod] = useState<AiPromptMethod>('sendkey');
  const [snippetLang, setSnippetLang] = useState<SnippetLang>('curl');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const smtpHost = portal?.smtpInbound.host || 'smtp.notify.local';
  const smtpPort = portal?.smtpInbound.starttlsPort || 587;
  const smtpUser = portal?.smtpInbound.username || 'alice@smtp.notify.local';

  const aiPromptSpec = buildAiIntegrationPrompt(selectedMethod, {
    origin,
    lang,
    smtpGatewayHost: smtpHost,
    smtpGatewayPort: smtpPort,
    smtpUser,
  });

  const copyText = (text: string, key: string, label: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
    onNotify('info', isEn ? `Copied ${label}` : `已复制${label}`);
  };

  const methodTabs: Array<{
    id: AiPromptMethod;
    label: string;
    badge: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'sendkey', label: 'Push Key', badge: isEn ? 'Zero-Header' : '极简推送', icon: KeyRound },
    { id: 'webhook', label: 'Inbound Webhook', badge: isEn ? 'Grafana / GitHub' : '事件回调', icon: Webhook },
    { id: 'rest', label: 'REST API', badge: 'Bearer Key', icon: Code2 },
    { id: 'mcp', label: 'MCP Agent', badge: 'JSON-RPC 2.0', icon: Bot },
    { id: 'smtp_inbound', label: isEn ? 'SMTP Gateway' : 'SMTP 入站网关', badge: 'STARTTLS', icon: Mail },
    { id: 'webpush', label: 'Web Push / PWA', badge: 'RFC 8291', icon: Bell },
  ];

  const getCodeSnippet = (method: AiPromptMethod, codeLang: SnippetLang): string => {
    if (method === 'sendkey') {
      if (codeLang === 'curl') {
        return `curl -X POST "${origin}/send/$NOTIFY_SENDKEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "数据库备份完成",
    "content": "prod-mysql 增量备份已上传至对象存储（耗时 12s）",
    "priority": "normal",
    "source": "backup-cron"
  }'`;
      }
      if (codeLang === 'node') {
        return `export async function sendNotifyPush(title: string, content: string, priority = 'normal') {
  const res = await fetch(\`\${process.env.NOTIFY_BASE_URL}/send/\${process.env.NOTIFY_SENDKEY}\`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, content, priority, source: 'my-node-app' }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(\`notify failed: HTTP \${res.status}\`);
  return res.json();
}`;
      }
      if (codeLang === 'python') {
        return `import os, requests

def send_notify_push(title: str, content: str, priority: str = "normal"):
    url = f"{os.environ['NOTIFY_BASE_URL']}/send/{os.environ['NOTIFY_SENDKEY']}"
    resp = requests.post(
        url,
        json={"title": title, "content": content, "priority": priority, "source": "my-py-app"},
        timeout=8,
    )
    resp.raise_for_status()
    return resp.json()`;
      }
      return `package notify

import (
\t"bytes"
\t"encoding/json"
\t"fmt"
\t"net/http"
\t"os"
\t"time"
)

func SendPush(title, content, priority string) error {
\tbody, _ := json.Marshal(map[string]string{
\t\t"title": title, "content": content, "priority": priority, "source": "go-service",
\t})
\tclient := &http.Client{Timeout: 8 * time.Second}
\turl := fmt.Sprintf("%s/send/%s", os.Getenv("NOTIFY_BASE_URL"), os.Getenv("NOTIFY_SENDKEY"))
\tresp, err := client.Post(url, "application/json", bytes.NewReader(body))
\tif err != nil { return err }
\tdefer resp.Body.Close()
\treturn nil
}`;
    }

    if (method === 'webhook') {
      if (codeLang === 'curl') {
        return `# 标准 JSON 或直接填写到 Grafana / Alertmanager / Uptime Kuma / GitHub Webhook
curl -X POST "${origin}/webhook/$NOTIFY_WEBHOOK_TOKEN" \\
  -H "Content-Type: application/json" \\
  -H "X-Webhook-Secret: $NOTIFY_WEBHOOK_SECRET" \\
  -d '{
    "title": "[Grafana] CPU 告警",
    "content": "prod-api-01 CPU 使用率持续 5 分钟超过 92%",
    "priority": "critical",
    "source": "grafana"
  }'`;
      }
      if (codeLang === 'node') {
        return `import crypto from 'node:crypto';

export async function triggerNotifyWebhook(payload: Record<string, unknown>) {
  const body = JSON.stringify(payload);
  const secret = process.env.NOTIFY_WEBHOOK_SECRET || '';
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (secret) {
    headers['X-Notify-Signature-256'] =
      'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
  }
  const res = await fetch(process.env.NOTIFY_WEBHOOK_URL!, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(8000),
  });
  return res.json();
}`;
      }
      if (codeLang === 'python') {
        return `import hashlib, hmac, json, os, requests

def trigger_notify_webhook(payload: dict):
    raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    secret = os.getenv("NOTIFY_WEBHOOK_SECRET", "")
    if secret:
        sig = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
        headers["X-Notify-Signature-256"] = f"sha256={sig}"
    resp = requests.post(os.environ["NOTIFY_WEBHOOK_URL"], data=raw, headers=headers, timeout=8)
    resp.raise_for_status()
    return resp.json()`;
      }
      return `// Go: Send signed JSON event to notify Inbound Webhook
req, _ := http.NewRequest("POST", os.Getenv("NOTIFY_WEBHOOK_URL"), bytes.NewReader(payloadBytes))
req.Header.Set("Content-Type", "application/json")
if secret := os.Getenv("NOTIFY_WEBHOOK_SECRET"); secret != "" {
\treq.Header.Set("X-Webhook-Secret", secret)
}
resp, err := (&http.Client{Timeout: 8 * time.Second}).Do(req)`;
    }

    if (method === 'rest') {
      if (codeLang === 'curl') {
        return `curl -X POST "${origin}/api/v1/notify" \\
  -H "Authorization: Bearer $NOTIFY_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "订单支付回调异常",
    "content": "商户 #1042 回调验签失败 3 次，请及时核查。",
    "priority": "high",
    "recipient": "ops@example.com"
  }'`;
      }
      if (codeLang === 'node') {
        return `export async function dispatchViaRestApi(input: {
  title: string;
  content: string;
  priority?: 'low' | 'normal' | 'high' | 'critical';
  recipient?: string;
}) {
  const res = await fetch('${origin}/api/v1/notify', {
    method: 'POST',
    headers: {
      Authorization: \`Bearer \${process.env.NOTIFY_API_KEY}\`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(8000),
  });
  return res.json();
}`;
      }
      if (codeLang === 'python') {
        return `import os, requests

resp = requests.post(
    "${origin}/api/v1/notify",
    headers={"Authorization": f"Bearer {os.environ['NOTIFY_API_KEY']}"},
    json={
        "title": "订单支付回调异常",
        "content": "商户 #1042 回调验签失败 3 次。",
        "priority": "high",
    },
    timeout=8,
)
resp.raise_for_status()`;
      }
      return `req, _ := http.NewRequest("POST", "${origin}/api/v1/notify", bytes.NewReader(jsonBody))
req.Header.Set("Authorization", "Bearer " + os.Getenv("NOTIFY_API_KEY"))
req.Header.Set("Content-Type", "application/json")
resp, err := (&http.Client{Timeout: 8 * time.Second}).Do(req)`;
    }

    if (method === 'mcp') {
      if (codeLang === 'curl') {
        return `# 1) mcp.json (Cursor / Claude Desktop / OpenClaw)
{
  "mcpServers": {
    "notify": {
      "transport": "http",
      "url": "${origin}/api/mcp",
      "headers": {
        "Authorization": "Bearer \${NOTIFY_API_KEY}"
      }
    }
  }
}

# 2) JSON-RPC 2.0 tools/call 示例
curl -X POST "${origin}/api/mcp" \\
  -H "Authorization: Bearer $NOTIFY_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "send_notification",
      "arguments": {
        "title": "AI Agent 任务完成",
        "content": "自动化巡检已完成，未发现异常。",
        "priority": "normal"
      }
    }
  }'`;
      }
      return `// MCP JSON-RPC 2.0 client call (${codeLang})
const rpcPayload = {
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: {
    name: "send_notification",
    arguments: {
      title: "Agent Job Completed",
      content: "Nightly security scan finished with 0 critical findings.",
      priority: "normal"
    }
  }
};
// POST ${origin}/api/mcp with header: Authorization: Bearer $NOTIFY_API_KEY`;
    }

    if (method === 'smtp_inbound') {
      if (codeLang === 'node') {
        return `import nodemailer from 'nodemailer';

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || '${smtpHost}',
  port: Number(process.env.SMTP_PORT || ${smtpPort}),
  secure: false, // STARTTLS on ${smtpPort} (or secure: true on 465)
  auth: {
    user: process.env.SMTP_USER || '${smtpUser}',
    pass: process.env.SMTP_PASS, // notify SMTP 入站密码
  },
});

await transporter.sendMail({
  from: '"NAS Alert" <nas@internal.local>',
  to: 'ops@example.com',
  subject: '[NAS] 存储池 SMART 预警',
  text: 'Disk 2 出现坏道计数增加，请尽快安排更换。',
});`;
      }
      if (codeLang === 'python') {
        return `import os, smtplib
from email.message import EmailMessage

msg = EmailMessage()
msg["Subject"] = "[NAS] 存储池 SMART 预警"
msg["From"] = "nas@internal.local"
msg["To"] = "ops@example.com"
msg.set_content("Disk 2 出现坏道计数增加，请尽快安排更换。")

with smtplib.SMTP(os.getenv("SMTP_HOST", "${smtpHost}"), int(os.getenv("SMTP_PORT", "${smtpPort}"))) as s:
    s.starttls()
    s.login(os.getenv("SMTP_USER", "${smtpUser}"), os.environ["SMTP_PASS"])
    s.send_message(msg)`;
      }
      return `# SMTP 入站网关连接参数（群晖 / 飞牛 / PVE / 路由器 / ERP 通用）
SMTP Host:     ${smtpHost}
STARTTLS Port: ${smtpPort} (SMTPS: ${portal?.smtpInbound.smtpsPort || 465})
SMTP Username: ${smtpUser}
SMTP Password: $NOTIFY_SMTP_PASSWORD  # 在「我的推送中心 → SMTP 入站」中生成
# 邮件将自动经由 notify SMTP 中继池容灾外发，并自动改写为中继节点的 Verified From Address`;
    }

    // webpush
    return `# Web Push / PWA 桌面与手机系统级提醒（通过 Push Key 或 Webhook 触发）
# priority = normal / high / critical 时默认开启 requireInteraction 桌面常驻提醒，
# Windows Edge 与 Android Edge 均完整展示 title + content 正文。
curl -X POST "${origin}/send/$NOTIFY_SENDKEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "【桌面常驻提醒】发布审批待确认",
    "content": "生产环境 v2.8.0 发布单等待您审批，点击通知可直接回到控制台处理。",
    "priority": "high",
    "source": "release-bot"
  }'`;
  };

  const currentSnippet = getCodeSnippet(selectedMethod, snippetLang);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {isEn ? 'Integration Examples & AI Prompts' : '接入示例与 AI 对接中心'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {isEn
              ? 'Copy production-ready code snippets or hand a tailored prompt directly to Cursor, Claude, or ChatGPT to wire notify into any third-party app. Live push testing lives in My Push Portal.'
              : '专注多语言接入代码与 AI 编程助手专用提示词（可直接贴给 Cursor / Claude / ChatGPT 自动完成第三方系统对接）。实机发送测试请使用「我的推送中心」。'}
          </p>
        </div>
      </div>

      {/* Method Selector Grid */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {methodTabs.map((item) => {
          const Icon = item.icon;
          const active = selectedMethod === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedMethod(item.id)}
              className={`flex items-center justify-between rounded-lg border px-4 py-3 text-left transition-colors ${
                active
                  ? 'border-blue-600 bg-blue-50/70 text-slate-900 dark:border-blue-500 dark:bg-blue-950/40 dark:text-slate-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70'
              }`}
            >
              <div className="flex items-center gap-3">
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-md ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-sm font-semibold">{item.label}</div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{item.badge}</div>
                </div>
              </div>
              {active && <span className="h-2 w-2 rounded-full bg-blue-600 dark:bg-blue-400" />}
            </button>
          );
        })}
      </div>

      {/* Main 2-column content: AI Prompt (Left) + Multi-language Code Example (Right) */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* AI Prompt Card */}
        <section className="rounded-lg border border-blue-200 bg-white p-5 lg:col-span-6 dark:border-blue-900/60 dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                <Sparkles className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {aiPromptSpec.title}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{aiPromptSpec.subtitle}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                copyText(
                  aiPromptSpec.prompt,
                  `prompt_${selectedMethod}`,
                  isEn ? 'AI integration prompt' : 'AI 对接提示词'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
            >
              {copiedKey === `prompt_${selectedMethod}` ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {isEn ? 'Copy AI Prompt' : '复制 AI 提示词'}
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 border-y border-slate-100 py-2.5 text-[11px] dark:border-slate-800">
            <span className="font-medium text-slate-500 dark:text-slate-400">
              {isEn ? 'Endpoint:' : '接入端点：'}
            </span>
            <code className="font-mono text-slate-800 dark:text-slate-200">{aiPromptSpec.endpoint}</code>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            <span className="font-medium text-slate-500 dark:text-slate-400">
              {isEn ? 'Env Vars:' : '环境变量：'}
            </span>
            <code className="font-mono text-blue-700 dark:text-blue-300">
              {aiPromptSpec.envVars.join(', ')}
            </code>
          </div>

          <pre className="mt-3 max-h-[380px] overflow-auto rounded-md border border-slate-200 bg-slate-50 p-3.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
            {aiPromptSpec.prompt}
          </pre>

          <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
            {isEn
              ? 'Tip: Paste this prompt directly into Cursor / Claude Code / ChatGPT. It instructs the AI to read keys from environment variables instead of hardcoding secrets.'
              : '使用建议：直接把上方提示词粘贴给 Cursor / Claude / ChatGPT，AI 会自动在你的第三方系统中封装通知客户端并规范使用环境变量，不会硬编码密钥。'}
          </p>
        </section>

        {/* Code Examples Card */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-slate-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {isEn ? 'Code Examples' : '标准调用示例'}
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                {(['curl', 'node', 'python', 'go'] as const).map((langKey) => (
                  <button
                    key={langKey}
                    type="button"
                    onClick={() => setSnippetLang(langKey)}
                    className={`rounded px-2.5 py-1 text-[11px] font-medium uppercase transition-colors ${
                      snippetLang === langKey
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {langKey === 'node' ? 'Node/TS' : langKey}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  copyText(currentSnippet, `code_${selectedMethod}_${snippetLang}`, isEn ? 'code snippet' : '示例代码')
                }
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {copiedKey === `code_${selectedMethod}_${snippetLang}` ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {isEn ? 'Copy' : '复制'}
              </button>
            </div>
          </div>

          <pre className="mt-4 max-h-[380px] overflow-auto rounded-md bg-slate-900 p-4 font-mono text-[11.5px] leading-relaxed text-slate-100 dark:bg-slate-950">
            {currentSnippet}
          </pre>

          <div className="mt-4 rounded-md border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              {isEn ? 'All 6 Supported Ingestion Methods' : '已内置 6 种接入方式的 AI 提示词速览'}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {ALL_AI_PROMPT_METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSelectedMethod(m)}
                  className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                    selectedMethod === m
                      ? 'border-blue-500 bg-blue-50 text-blue-700 dark:border-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
