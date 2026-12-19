export type AiPromptMethod =
  | 'sendkey'
  | 'webhook'
  | 'rest'
  | 'mcp'
  | 'smtp_inbound'
  | 'webpush';

export interface AiPromptOptions {
  origin: string;
  lang: 'zh-CN' | 'en-US';
  sendKeyPlaceholder?: string;
  webhookPlaceholder?: string;
  apiKeyPlaceholder?: string;
  smtpGatewayHost?: string;
  smtpGatewayPort?: number;
  smtpUser?: string;
}

export interface AiIntegrationPromptSpec {
  method: AiPromptMethod;
  title: string;
  subtitle: string;
  endpoint: string;
  envVars: string[];
  prompt: string;
}

export function buildAiIntegrationPrompt(
  method: AiPromptMethod,
  options: AiPromptOptions
): AiIntegrationPromptSpec {
  const origin = (options.origin || 'https://notify.example.com').replace(/\/+$/, '');
  const isZh = options.lang === 'zh-CN';
  const sendKey = options.sendKeyPlaceholder || '$NOTIFY_SENDKEY';
  const webhookToken = options.webhookPlaceholder || '$NOTIFY_WEBHOOK_TOKEN';
  const apiKey = options.apiKeyPlaceholder || '$NOTIFY_API_KEY';
  const smtpHost = options.smtpGatewayHost || 'notify.example.com';
  const smtpPort = options.smtpGatewayPort || 2525;
  const smtpUser = options.smtpUser || 'alice';

  switch (method) {
    case 'sendkey':
      return {
        method,
        title: isZh ? 'Push Key 极简推送 AI 对接提示词' : 'Push Key AI Integration Prompt',
        subtitle: isZh
          ? '适合脚本、Cron 定时任务、单文件告警和轻量系统快速接入'
          : 'Ideal for scripts, cron jobs, lightweight services, and quick alerts',
        endpoint: `${origin}/send/{SENDKEY}`,
        envVars: ['NOTIFY_BASE_URL', 'NOTIFY_SENDKEY'],
        prompt: isZh
          ? [
              '请为当前项目新增一个「notify Push Key」通知渠道，用于发送告警和系统消息：',
              '',
              `1. 推送端点：POST ${origin}/send/\${NOTIFY_SENDKEY}（也兼容 GET 查询参数）`,
              '2. 环境变量（禁止把密钥写死在代码中）：',
              `   - NOTIFY_BASE_URL=${origin}`,
              `   - NOTIFY_SENDKEY=${sendKey}`,
              '3. 请求头与 JSON 请求体：',
              '   - Header: Content-Type: application/json',
              '   - Body: { "title": "标题", "content": "详细内容(支持纯文本/Markdown)", "priority": "low|normal|high|critical", "source": "当前系统名称" }',
              '   - 兼容字段：content 也可传 desp / body / message。',
              '4. 路由说明：无需在代码中硬编码目标渠道，notify 会按用户配置的通知路由规则自动分发（未命中规则时默认全渠道投递）。',
              '5. 实现要求：',
              '   - 封装为一个独立的 notifyClient 函数，设置 8 秒超时，失败时记录日志但不阻塞主业务流程。',
              '   - 在 .env.example 中补充环境变量，并添加一段最小可用测试调用示例。',
            ].join('\n')
          : [
              'Add a "notify Push Key" notification provider to this project:',
              '',
              `1. Endpoint: POST ${origin}/send/\${NOTIFY_SENDKEY} (GET query params are also supported).`,
              '2. Environment variables (never hardcode secrets in source code):',
              `   - NOTIFY_BASE_URL=${origin}`,
              `   - NOTIFY_SENDKEY=${sendKey}`,
              '3. Headers & JSON Body:',
              '   - Header: Content-Type: application/json',
              '   - Body: { "title": "Alert Title", "content": "Detailed message", "priority": "low|normal|high|critical", "source": "service-name" }',
              '4. Routing: Do not hardcode destination channels; notify applies the user routing rules automatically and falls back to all enabled channels if unmatched.',
              '5. Implementation requirements:',
              '   - Create a reusable non-blocking client helper with an 8s timeout and error logging.',
              '   - Document env vars in .env.example and include a smoke test.',
            ].join('\n'),
      };

    case 'webhook':
      return {
        method,
        title: isZh ? 'Inbound Webhook 接入 AI 对接提示词' : 'Inbound Webhook AI Integration Prompt',
        subtitle: isZh
          ? '适合 Grafana、Alertmanager、Uptime Kuma、GitHub Actions 及自研后端事件回调'
          : 'Built for Grafana, Alertmanager, Uptime Kuma, GitHub Actions, and custom event hooks',
        endpoint: `${origin}/webhook/{WEBHOOK_TOKEN}`,
        envVars: ['NOTIFY_WEBHOOK_URL', 'NOTIFY_WEBHOOK_SECRET'],
        prompt: isZh
          ? [
              '请帮我在当前系统/监控平台中接入「notify Inbound Webhook」事件通知渠道：',
              '',
              `1. Webhook 地址：POST ${origin}/webhook/\${NOTIFY_WEBHOOK_TOKEN}`,
              '2. 环境变量（禁止明文硬编码）：',
              `   - NOTIFY_WEBHOOK_URL=${origin}/webhook/${webhookToken}`,
              '   - NOTIFY_WEBHOOK_SECRET=（可选，若开启签名校验则通过请求头 X-Webhook-Secret 或 HMAC-SHA256 X-Notify-Signature-256 传入）',
              '3. 支持的载荷格式：',
              '   - 标准 JSON：{ "title": "事件标题", "content": "详细描述", "priority": "low|normal|high|critical", "source": "系统标识(如 grafana/billing/ci)" }',
              '   - 原生兼容：可直接转发 Grafana Alerting、Prometheus Alertmanager、Uptime Kuma、GitHub Webhook 原始 JSON，notify 会自动解析标题、正文、严重级别与来源标签。',
              '4. 路由联动：建议在 payload 中带上准确的 source 字段（如 "billing"、"ci"），方便在 notify 中通过路由规则按来源和关键词精准分流到指定渠道。',
              '5. 实现要求：',
              '   - 添加 Webhook 发送模块（含可选 X-Webhook-Secret 请求头、重试一次机制与 8 秒超时）。',
              '   - 若当前项目使用 Docker Compose / Terraform / Grafana Provisioning，请同步生成对应的 Webhook Contact Point 配置。',
            ].join('\n')
          : [
              'Integrate the "notify Inbound Webhook" channel into this application or monitoring stack:',
              '',
              `1. Webhook URL: POST ${origin}/webhook/\${NOTIFY_WEBHOOK_TOKEN}`,
              '2. Environment variables (never hardcode tokens):',
              `   - NOTIFY_WEBHOOK_URL=${origin}/webhook/${webhookToken}`,
              '   - NOTIFY_WEBHOOK_SECRET=(optional; send via X-Webhook-Secret header or HMAC-SHA256 X-Notify-Signature-256)',
              '3. Supported payload formats:',
              '   - Standard JSON: { "title": "Event Title", "content": "Details", "priority": "low|normal|high|critical", "source": "app-tag" }',
              '   - Native auto-parsing for Grafana Alerting, Prometheus Alertmanager, Uptime Kuma, and GitHub Webhooks.',
              '4. Routing: Include a clear `source` tag so user routing rules in notify can match by source and content keywords.',
              '5. Implementation requirements: Add an 8s timeout, safe error handling, and update .env.example or provisioning YAML.',
            ].join('\n'),
      };

    case 'rest':
      return {
        method,
        title: isZh ? 'REST API 标准接入 AI 对接提示词' : 'REST API AI Integration Prompt',
        subtitle: isZh
          ? '适合微服务、企业后端、批量告警及需要显式控制优先级的服务端集成'
          : 'Best for backend microservices and structured server-to-server notifications',
        endpoint: `${origin}/api/v1/notify`,
        envVars: ['NOTIFY_API_URL', 'NOTIFY_API_KEY'],
        prompt: isZh
          ? [
              '请在当前后端服务中封装并接入「notify REST API」多渠道通知客户端：',
              '',
              `1. 接口地址：POST ${origin}/api/v1/notify`,
              '2. 鉴权方式：Authorization: Bearer ${NOTIFY_API_KEY}',
              '3. 环境变量（存入 .env，切勿提交到仓库）：',
              `   - NOTIFY_API_URL=${origin}/api/v1/notify`,
              `   - NOTIFY_API_KEY=${apiKey}`,
              '4. 请求体结构：',
              '   {',
              '     "title": "告警或业务通知标题",',
              '     "content": "详细内容正文",',
              '     "priority": "low | normal | high | critical",',
              '     "sourceTag": "当前服务名(可选，供路由规则匹配)",',
              '     "recipient": "可选邮箱接收人",',
              '     "channels": [] // 留空则按用户路由规则分发，未命中默认全渠道投递',
              '   }',
              '5. 响应判断：HTTP 200 且 JSON 中 ok === true 表示投递成功，返回包含 requestId 与 deliveries 明细。',
              '6. 请编写类型安全的客户端（含超时、指数退避重试和单元测试），并在业务异常钩子中接入。',
            ].join('\n')
          : [
              'Implement a typed client for the "notify REST API" in this backend service:',
              '',
              `1. Endpoint: POST ${origin}/api/v1/notify`,
              '2. Auth Header: Authorization: Bearer ${NOTIFY_API_KEY}',
              '3. Environment variables:',
              `   - NOTIFY_API_URL=${origin}/api/v1/notify`,
              `   - NOTIFY_API_KEY=${apiKey}`,
              '4. JSON Body:',
              '   { "title": "Title", "content": "Detailed message", "priority": "low|normal|high|critical", "sourceTag": "service-name", "recipient": "optional@example.com" }',
              '   Leave `channels` omitted so notify routing rules apply automatically (defaulting to all enabled channels).',
              '5. Check HTTP 200 and `ok === true`; add timeout, structured logging, and unit tests.',
            ].join('\n'),
      };

    case 'mcp':
      return {
        method,
        title: isZh ? 'MCP Agent 接入 AI 对接提示词' : 'MCP Agent AI Integration Prompt',
        subtitle: isZh
          ? '让 Cursor / Claude Desktop / OpenClaw 等 AI Agent 通过标准 JSON-RPC 2.0 主动发送通知'
          : 'Enable Cursor, Claude Desktop, and AI agents to dispatch notifications via JSON-RPC 2.0',
        endpoint: `${origin}/api/mcp`,
        envVars: ['NOTIFY_MCP_URL', 'NOTIFY_API_KEY'],
        prompt: isZh
          ? [
              '请帮我把「notify MCP Server」接入当前 AI Agent / IDE 工作流，使 Agent 在长任务完成、构建失败或需要人工介入时自动通知我：',
              '',
              `1. MCP HTTP JSON-RPC 2.0 端点：${origin}/api/mcp`,
              '2. 认证头：Authorization: Bearer ${NOTIFY_API_KEY}',
              '3. 可用工具：',
              '   - tools/list：发现可用通知工具',
              '   - tools/call -> send_notification：参数 { "title": "标题", "content": "正文", "priority": "normal|high|critical" }',
              '   - tools/call -> list_channels：查看当前可用渠道',
              '4. 请完成两件事：',
              '   a) 生成对应的 mcp.json / 客户端配置片段（密钥通过环境变量注入，不写明文）。',
              '   b) 在 Agent 系统提示词或任务收尾钩子中，加入调用 send_notification 汇报执行结果的规则。',
            ].join('\n')
          : [
              'Connect the "notify MCP Server" to my AI Agent / IDE workflow so it can notify me when tasks finish or fail:',
              '',
              `1. MCP JSON-RPC 2.0 HTTP Endpoint: ${origin}/api/mcp`,
              '2. Auth Header: Authorization: Bearer ${NOTIFY_API_KEY}',
              '3. Available tools: `send_notification` ({ title, content, priority }) and `list_channels`.',
              '4. Tasks:',
              '   a) Generate the MCP client config using environment variable substitution for NOTIFY_API_KEY.',
              '   b) Add agent instructions to call `send_notification` on critical failures or long-running job completion.',
            ].join('\n'),
      };

    case 'smtp_inbound':
      return {
        method,
        title: isZh ? 'SMTP 入站网关 AI 对接提示词' : 'SMTP Inbound Gateway AI Integration Prompt',
        subtitle: isZh
          ? '适合 NAS（群晖/飞牛/PVE）、防火墙、ERP 等仅支持邮件通知的传统设备与系统'
          : 'Perfect for NAS (Synology/PVE), routers, and legacy apps that only support SMTP email alerts',
        endpoint: `smtp://${smtpHost}:${smtpPort}`,
        envVars: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'SMTP_TO'],
        prompt: isZh
          ? [
              '请帮我把当前系统的邮件通知模块配置为连接到「notify SMTP 入站网关」，实现邮件自动容灾中继并同步转发到多渠道：',
              '',
              `1. SMTP 服务器：${smtpHost}，端口：${smtpPort}（内网直连/STARTTLS）`,
              `2. 认证账号：${smtpUser}（对应 notify 用户账号），密码：使用环境变量 SMTP_PASS（即该用户的 SMTP 网关专属密码或 API Key）`,
              '3. 工作机制：',
              '   - 系统发出的邮件会先由 notify 接管，自动按规则转发到飞书/企微/Telegram/Web Push 等渠道；',
              '   - 同时经由 notify SMTP 中继池（如 Resend/Brevo）完成外发，若第三方发件人域名未在 Resend 等节点认证，notify 会自动执行 Verified From Address 发件人改写并保留 Reply-To。',
              '4. 请在当前项目中：',
              '   - 使用环境变量 SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_FROM / SMTP_TO 配置邮件客户端（如 Nodemailer / smtplib / gomail）。',
              '   - 补充测试发信脚本，验证邮件主题与正文正确投递。',
            ].join('\n')
          : [
              'Configure this application\'s email alerting module to use the "notify SMTP Inbound Gateway":',
              '',
              `1. SMTP Server: ${smtpHost}, Port: ${smtpPort}`,
              `2. Credentials: SMTP_USER=${smtpUser}, SMTP_PASS from environment variable (user SMTP Gateway password or API Key).`,
              '3. Behavior: notify receives the email, routes alerts via user routing rules to enabled channels, and relays outbound mail through the failover SMTP pool with Verified From rewriting.',
              '4. Update the mail client (Nodemailer / smtplib / gomail) to read SMTP_* from env vars and add a test email command.',
            ].join('\n'),
      };

    case 'webpush':
      return {
        method,
        title: isZh ? 'Web Push / PWA 桌面与手机提醒 AI 对接提示词' : 'Web Push / PWA AI Integration Prompt',
        subtitle: isZh
          ? '说明如何在第三方系统中触发能够常驻桌面的浏览器/PWA 系统级推送提醒'
          : 'Trigger persistent desktop and mobile PWA notifications from external systems via notify',
        endpoint: `${origin}/send/{SENDKEY}`,
        envVars: ['NOTIFY_BASE_URL', 'NOTIFY_SENDKEY'],
        prompt: isZh
          ? [
              '请为当前项目集成通过「notify Web Push / PWA」发送高可见度桌面与手机通知的能力：',
              '',
              `1. 触发接口：POST ${origin}/send/\${NOTIFY_SENDKEY}（或 POST ${origin}/webhook/\${NOTIFY_WEBHOOK_TOKEN}）`,
              '2. 请求体必须同时包含清晰的 title 和 content 字段，确保 Windows Edge / Android Edge 通知同时展示标题与正文：',
              '   {',
              '     "title": "【需处理】任务异常提醒",',
              '     "content": "详细说明：具体原因、时间与下一步操作建议",',
              '     "priority": "high",',
              '     "source": "当前系统名称"',
              '   }',
              '3. 桌面常驻说明：priority 为 normal / high / critical 时，notify 会开启 requireInteraction 桌面常驻提醒（直到人工点击或关闭），仅 low 级别自动消失。',
              '4. 请在代码里封装提醒发送函数，优先将关键错误设为 high/critical，普通日志摘要设为 low。',
            ].join('\n')
          : [
              'Integrate persistent desktop and mobile PWA push notifications through notify:',
              '',
              `1. Endpoint: POST ${origin}/send/\${NOTIFY_SENDKEY} (or POST ${origin}/webhook/\${NOTIFY_WEBHOOK_TOKEN})`,
              '2. Always provide both `title` and `content` so desktop/mobile Edge displays full notification details:',
              '   { "title": "[Action Needed] Job Alert", "content": "Detailed reason and recommended action", "priority": "high", "source": "app-name" }',
              '3. Desktop persistence: notify enables `requireInteraction` for normal/high/critical alerts so notifications stay visible until dismissed; use `low` for transient info.',
            ].join('\n'),
      };
  }
}

export const ALL_AI_PROMPT_METHODS: AiPromptMethod[] = [
  'sendkey',
  'webhook',
  'rest',
  'mcp',
  'smtp_inbound',
  'webpush',
];
