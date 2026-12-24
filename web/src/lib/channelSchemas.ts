import type { ChannelType, Locale } from '../types/notify';

export interface ChannelFieldSpec {
  key: string;
  labelZh: string;
  labelEn: string;
  labelJa: string;
  placeholderZh: string;
  placeholderEn: string;
  defaultValue?: string;
  required?: boolean;
  inputType: 'url' | 'text' | 'select';
  options?: Array<{ value: string; labelZh: string; labelEn: string }>;
  helpZh?: string;
  helpEn?: string;
}

export interface ChannelSecretSpec {
  labelZh: string;
  labelEn: string;
  labelJa: string;
  placeholderZh: string;
  placeholderEn: string;
  requiredOnCreate?: boolean;
  helpZh?: string;
  helpEn?: string;
}

export interface ChannelFormSchema {
  type: ChannelType;
  namePlaceholderZh: string;
  namePlaceholderEn: string;
  guideZh: string;
  guideEn: string;
  guideJa: string;
  docUrl?: string;
  fields: ChannelFieldSpec[];
  secret: ChannelSecretSpec | null;
}

export function extractWeComBotKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const key = parsed.searchParams.get('key');
    if (key && key.trim()) return key.trim();
  } catch {
    // plain key string
  }
  return trimmed;
}

export const CHANNEL_FORM_SCHEMAS: Record<ChannelType, ChannelFormSchema> = {
  wecom: {
    type: 'wecom',
    namePlaceholderZh: 'WeCom 通知',
    namePlaceholderEn: 'WeCom Notification',
    guideZh: '只需填写企业微信群机器人的 Bot Key（Webhook URL 中 key= 后面的值）；如粘贴完整 URL 将自动提取 Key。',
    guideEn: 'Enter only your WeCom group robot Bot Key (the value after key= in the Webhook URL). Pasting a full URL auto-extracts the key.',
    guideJa: 'WeCom グループボットの Bot Key のみを入力してください（フル URL 貼り付け時は自動抽出）。',
    docUrl: 'https://work.weixin.qq.com/api/doc/90000/90136/91770',
    fields: [
      {
        key: 'botKey',
        labelZh: 'WeCom Bot Key',
        labelEn: 'WeCom Bot Key',
        labelJa: 'WeCom Bot Key',
        placeholderZh: 'ef0c2181-a176-48e6-94cb-b892a7e706d6',
        placeholderEn: 'ef0c2181-a176-48e6-94cb-b892a7e706d6',
        defaultValue: '',
        required: true,
        inputType: 'text',
      },
    ],
    secret: null,
  },
  wecom_app: {
    type: 'wecom_app',
    namePlaceholderZh: '例如：企业微信自建应用告警',
    namePlaceholderEn: 'e.g. WeCom App Alerts',
    guideZh: '使用企业微信自建应用 API 发送消息：服务端自动调用 gettoken 缓存 access_token，再调用 message/send 推送给指定成员、部门或标签。',
    guideEn: 'Uses the WeCom Corp App API (gettoken + message/send). Server caches access_token automatically and pushes to users, departments, or tags.',
    guideJa: 'WeCom アプリ API（gettoken + message/send）でメンバー・部門・タグへ通知します。',
    docUrl: 'https://developer.work.weixin.qq.com/document/path/90236',
    fields: [
      {
        key: 'corpId',
        labelZh: '企业 ID (corpid)',
        labelEn: 'Corp ID (corpid)',
        labelJa: '企業 ID (corpid)',
        placeholderZh: 'ww1234567890abcdef',
        placeholderEn: 'ww1234567890abcdef',
        defaultValue: '',
        required: true,
        inputType: 'text',
      },
      {
        key: 'agentId',
        labelZh: '应用 ID (agentid)',
        labelEn: 'Agent ID (agentid)',
        labelJa: 'エージェント ID (agentid)',
        placeholderZh: '1000002',
        placeholderEn: '1000002',
        defaultValue: '',
        required: true,
        inputType: 'text',
      },
      {
        key: 'toUser',
        labelZh: '接收成员 UserID (touser，多个用 | 分隔)',
        labelEn: 'To User IDs (touser, pipe-separated)',
        labelJa: '送信先ユーザー ID (touser)',
        placeholderZh: '@all 或 ZhangSan|LiSi',
        placeholderEn: '@all or ZhangSan|LiSi',
        defaultValue: '@all',
        inputType: 'text',
        helpZh: '留空或填 @all 表示向应用可见范围内全体成员发送；也可填写指定部门/标签。',
        helpEn: 'Leave blank or use @all to notify all visible members, or specify UserIDs separated by |.',
      },
      {
        key: 'toParty',
        labelZh: '部门 ID (toparty，可选，多个用 | 分隔)',
        labelEn: 'To Party IDs (toparty, optional)',
        labelJa: '部門 ID (toparty、任意)',
        placeholderZh: '例如：1|2',
        placeholderEn: 'e.g. 1|2',
        defaultValue: '',
        inputType: 'text',
      },
      {
        key: 'toTag',
        labelZh: '标签 ID (totag，可选，多个用 | 分隔)',
        labelEn: 'To Tag IDs (totag, optional)',
        labelJa: 'タグ ID (totag、任意)',
        placeholderZh: '例如：1|2',
        placeholderEn: 'e.g. 1|2',
        defaultValue: '',
        inputType: 'text',
      },
      {
        key: 'msgType',
        labelZh: '消息类型 (msgtype)',
        labelEn: 'Message Type (msgtype)',
        labelJa: 'メッセージ形式 (msgtype)',
        placeholderZh: 'text',
        placeholderEn: 'text',
        defaultValue: 'text',
        inputType: 'select',
        options: [
          { value: 'text', labelZh: '文本消息 (text，兼容性最佳)', labelEn: 'Text (text, best compatibility)' },
          { value: 'markdown', labelZh: 'Markdown (仅企业微信端可见)', labelEn: 'Markdown (WeCom client only)' },
          { value: 'textcard', labelZh: '文本卡片 (textcard)', labelEn: 'Text Card (textcard)' },
        ],
      },
    ],
    secret: {
      labelZh: '应用 Secret (corpsecret)',
      labelEn: 'App Secret (corpsecret)',
      labelJa: 'アプリ Secret (corpsecret)',
      placeholderZh: '在企业微信管理后台自建应用详情中查看',
      placeholderEn: 'App secret from WeCom admin console',
      requiredOnCreate: true,
    },
  },
  dingtalk: {
    type: 'dingtalk',
    namePlaceholderZh: '例如：钉钉运维值班群',
    namePlaceholderEn: 'e.g. DingTalk SRE On-Call',
    guideZh: '在钉钉群设置中添加自定义机器人；推荐开启「加签」安全设置并将 SEC 开头的密钥填入下方。',
    guideEn: 'Create a DingTalk custom robot; enable HMAC signature security and paste the SEC... secret below.',
    guideJa: 'DingTalk カスタムボットを作成し、署名シークレット（SEC...）を設定してください。',
    fields: [
      {
        key: 'webhookUrl',
        labelZh: '钉钉机器人 Webhook 地址',
        labelEn: 'DingTalk Webhook URL',
        labelJa: 'DingTalk Webhook URL',
        placeholderZh: 'https://oapi.dingtalk.com/robot/send?access_token=xxxxxxxx',
        placeholderEn: 'https://oapi.dingtalk.com/robot/send?access_token=xxxxxxxx',
        defaultValue: '',
        required: true,
        inputType: 'url',
      },
      {
        key: 'keyword',
        labelZh: '自定义安全关键词（可选）',
        labelEn: 'Custom Security Keyword (optional)',
        labelJa: '安全キーワード（任意）',
        placeholderZh: '例如：告警 或 notify',
        placeholderEn: 'e.g. Alert or notify',
        defaultValue: '',
        inputType: 'text',
        helpZh: '若机器人使用关键词模式而非加签，请填入关键词，推送时将自动附带。',
        helpEn: 'Included automatically when your robot uses keyword verification instead of HMAC.',
      },
    ],
    secret: {
      labelZh: '加签密钥 (HMAC-SHA256 Secret)',
      labelEn: 'Signing Secret (SEC...)',
      labelJa: '署名シークレット (SEC...)',
      placeholderZh: 'SECxxxxxxxxxxxxxxxx',
      placeholderEn: 'SECxxxxxxxxxxxxxxxx',
    },
  },
  feishu: {
    type: 'feishu',
    namePlaceholderZh: '例如：飞书发布通知群',
    namePlaceholderEn: 'e.g. Feishu Release Channel',
    guideZh: '在飞书 / Lark 群聊中添加自定义机器人，支持交互式彩色卡片与可选签名校验。',
    guideEn: 'Add a custom robot in Feishu / Lark for interactive colored cards with optional signature verification.',
    guideJa: 'Feishu / Lark グループにカスタムボットを追加し、Webhook URL を設定してください。',
    fields: [
      {
        key: 'webhookUrl',
        labelZh: '飞书 / Lark Webhook 地址',
        labelEn: 'Feishu / Lark Webhook URL',
        labelJa: 'Feishu / Lark Webhook URL',
        placeholderZh: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx',
        placeholderEn: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx',
        defaultValue: '',
        required: true,
        inputType: 'url',
      },
      {
        key: 'cardColor',
        labelZh: '卡片主题颜色',
        labelEn: 'Card Header Color',
        labelJa: 'カードカラー',
        placeholderZh: 'blue',
        placeholderEn: 'blue',
        defaultValue: 'blue',
        inputType: 'select',
        options: [
          { value: 'blue', labelZh: '科技蓝 (Blue)', labelEn: 'Blue' },
          { value: 'red', labelZh: '告警红 (Red)', labelEn: 'Red' },
          { value: 'orange', labelZh: '预警橙 (Orange)', labelEn: 'Orange' },
          { value: 'green', labelZh: '正常绿 (Green)', labelEn: 'Green' },
        ],
      },
    ],
    secret: {
      labelZh: '签名校验密钥（可选）',
      labelEn: 'Signature Verification Secret (optional)',
      labelJa: '署名検証キー（任意）',
      placeholderZh: '启用飞书签名校验时填写',
      placeholderEn: 'Fill if Feishu signature verification is enabled',
    },
  },
  telegram: {
    type: 'telegram',
    namePlaceholderZh: '例如：Telegram SRE 告警频道',
    namePlaceholderEn: 'e.g. Telegram SRE Channel',
    guideZh: '通过 @BotFather 创建机器人获取 Bot Token，并填入接收消息的群组/频道或个人 Chat ID。',
    guideEn: 'Create a bot via @BotFather to obtain a Bot Token, then specify the target group, channel, or user Chat ID.',
    guideJa: '@BotFather で Bot Token を取得し、送信先の Chat ID を入力してください。',
    fields: [
      {
        key: 'chatId',
        labelZh: '目标 Chat ID / 频道标识',
        labelEn: 'Target Chat ID / Channel Handle',
        labelJa: '送信先 Chat ID / チャンネル',
        placeholderZh: '-1001928374650 或 @your_channel',
        placeholderEn: '-1001928374650 or @your_channel',
        defaultValue: '',
        required: true,
        inputType: 'text',
      },
      {
        key: 'apiBase',
        labelZh: 'Telegram API 网关（支持自建反代）',
        labelEn: 'Telegram API Base URL',
        labelJa: 'Telegram API ベース URL',
        placeholderZh: 'https://api.telegram.org',
        placeholderEn: 'https://api.telegram.org',
        defaultValue: 'https://api.telegram.org',
        inputType: 'url',
      },
      {
        key: 'parseMode',
        labelZh: '消息排版格式',
        labelEn: 'Message Parse Mode',
        labelJa: 'メッセージ形式',
        placeholderZh: 'HTML',
        placeholderEn: 'HTML',
        defaultValue: 'HTML',
        inputType: 'select',
        options: [
          { value: 'HTML', labelZh: 'HTML 格式（推荐）', labelEn: 'HTML (Recommended)' },
          { value: 'Markdown', labelZh: 'Markdown 格式', labelEn: 'Markdown' },
          { value: 'PlainText', labelZh: '纯文本', labelEn: 'Plain Text' },
        ],
      },
    ],
    secret: {
      labelZh: 'Telegram Bot Token（必填）',
      labelEn: 'Telegram Bot Token (Required)',
      labelJa: 'Telegram Bot Token（必須）',
      placeholderZh: '123456789:AAHxxxxxxxxxxxxxxxxxxxx',
      placeholderEn: '123456789:AAHxxxxxxxxxxxxxxxxxxxx',
      requiredOnCreate: true,
    },
  },
  slack: {
    type: 'slack',
    namePlaceholderZh: '例如：Slack #ops-alerts',
    namePlaceholderEn: 'e.g. Slack #ops-alerts',
    guideZh: '在 Slack App 中启用 Incoming Webhooks 并生成频道专属 URL，消息将以 Block Kit 卡片投递。',
    guideEn: 'Enable Incoming Webhooks in your Slack App and paste the channel URL for Block Kit delivery.',
    guideJa: 'Slack App で Incoming Webhooks を有効化し、チャンネル URL を入力してください。',
    fields: [
      {
        key: 'webhookUrl',
        labelZh: 'Slack Incoming Webhook URL',
        labelEn: 'Slack Incoming Webhook URL',
        labelJa: 'Slack Incoming Webhook URL',
        placeholderZh: 'https://hooks.slack.com/services/T00000/B00000/XXXXXXXX',
        placeholderEn: 'https://hooks.slack.com/services/T00000/B00000/XXXXXXXX',
        defaultValue: '',
        required: true,
        inputType: 'url',
      },
      {
        key: 'channel',
        labelZh: '覆盖频道名称（可选）',
        labelEn: 'Channel Override (optional)',
        labelJa: 'チャンネル上書き（任意）',
        placeholderZh: '#ops-alerts',
        placeholderEn: '#ops-alerts',
        defaultValue: '',
        inputType: 'text',
      },
    ],
    secret: {
      labelZh: 'Signing Secret（可选）',
      labelEn: 'Signing Secret (optional)',
      labelJa: '署名シークレット（任意）',
      placeholderZh: '留空即可',
      placeholderEn: 'Optional',
    },
  },
  bark: {
    type: 'bark',
    namePlaceholderZh: '例如：Bark iPhone 值班推送',
    namePlaceholderEn: 'e.g. Bark iOS On-Call',
    guideZh: '打开 iOS Bark App 获取 Device Key；支持官方 api.day.app 或自建 Bark 服务端。',
    guideEn: 'Copy your Device Key from the iOS Bark app. Works with api.day.app or a self-hosted Bark server.',
    guideJa: 'iOS Bark アプリから Device Key を取得し、サーバー URL と合わせて設定してください。',
    fields: [
      {
        key: 'serverUrl',
        labelZh: 'Bark 服务端地址',
        labelEn: 'Bark Server URL',
        labelJa: 'Bark サーバー URL',
        placeholderZh: 'https://api.day.app',
        placeholderEn: 'https://api.day.app',
        defaultValue: 'https://api.day.app',
        required: true,
        inputType: 'url',
      },
      {
        key: 'group',
        labelZh: '推送分组名称',
        labelEn: 'Notification Group',
        labelJa: '通知グループ',
        placeholderZh: 'notify',
        placeholderEn: 'notify',
        defaultValue: 'notify',
        inputType: 'text',
      },
      {
        key: 'sound',
        labelZh: '提醒铃声（可选）',
        labelEn: 'Notification Sound (optional)',
        labelJa: '通知サウンド（任意）',
        placeholderZh: 'alarm',
        placeholderEn: 'alarm',
        defaultValue: '',
        inputType: 'select',
        options: [
          { value: '', labelZh: '系统默认', labelEn: 'System Default' },
          { value: 'alarm', labelZh: '警报 (alarm)', labelEn: 'Alarm' },
          { value: 'bell', labelZh: '铃声 (bell)', labelEn: 'Bell' },
          { value: 'minuet', labelZh: '轻音乐 (minuet)', labelEn: 'Minuet' },
          { value: 'telegraph', labelZh: '电报 (telegraph)', labelEn: 'Telegraph' },
        ],
      },
    ],
    secret: {
      labelZh: 'Bark Device Key（必填）',
      labelEn: 'Bark Device Key (Required)',
      labelJa: 'Bark Device Key（必須）',
      placeholderZh: '例如：AbCdEfGhIjKlMnOpQrStUv',
      placeholderEn: 'e.g. AbCdEfGhIjKlMnOpQrStUv',
      requiredOnCreate: true,
    },
  },
  pushplus: {
    type: 'pushplus',
    namePlaceholderZh: '例如：PushPlus 微信推送',
    namePlaceholderEn: 'e.g. PushPlus WeChat Alerts',
    guideZh: '在 pushplus.plus 获取一对一 Token；填写 Topic 群组编码即可向群组内多名微信用户广播。',
    guideEn: 'Obtain your PushPlus Token at pushplus.plus. Optionally set a Topic code to broadcast to a group.',
    guideJa: 'pushplus.plus で Token を取得して設定してください（Topic 指定でグループ配信可能）。',
    fields: [
      {
        key: 'endpoint',
        labelZh: 'PushPlus API 地址',
        labelEn: 'PushPlus API Endpoint',
        labelJa: 'PushPlus API エンドポイント',
        placeholderZh: 'https://www.pushplus.plus/send',
        placeholderEn: 'https://www.pushplus.plus/send',
        defaultValue: 'https://www.pushplus.plus/send',
        required: true,
        inputType: 'url',
      },
      {
        key: 'topic',
        labelZh: '群组编码 Topic（可选，留空单推）',
        labelEn: 'Group Topic Code (optional)',
        labelJa: 'グループ Topic（任意）',
        placeholderZh: '留空为一对一推送',
        placeholderEn: 'Leave blank for direct push',
        defaultValue: '',
        inputType: 'text',
      },
      {
        key: 'template',
        labelZh: '消息模板',
        labelEn: 'Message Template',
        labelJa: 'テンプレート',
        placeholderZh: 'markdown',
        placeholderEn: 'markdown',
        defaultValue: 'markdown',
        inputType: 'select',
        options: [
          { value: 'markdown', labelZh: 'Markdown', labelEn: 'Markdown' },
          { value: 'html', labelZh: 'HTML', labelEn: 'HTML' },
          { value: 'txt', labelZh: '纯文本 (txt)', labelEn: 'Plain Text (txt)' },
        ],
      },
    ],
    secret: {
      labelZh: 'PushPlus Token（必填）',
      labelEn: 'PushPlus Token (Required)',
      labelJa: 'PushPlus Token（必須）',
      placeholderZh: '32位 PushPlus Token',
      placeholderEn: '32-char PushPlus Token',
      requiredOnCreate: true,
    },
  },
  webhook: {
    type: 'webhook',
    namePlaceholderZh: '例如：业务系统 Webhook 回调',
    namePlaceholderEn: 'e.g. Core Billing Signed Webhook',
    guideZh: '向任意公网 HTTPS 业务接口推送标准 JSON 载荷，若填写签名密钥将自动附加 X-Notify-Signature-256 (HMAC-SHA256) 请求头。',
    guideEn: 'Deliver signed JSON payloads to any public HTTPS endpoint. Adds X-Notify-Signature-256 header when a signing secret is set.',
    guideJa: '任意の HTTPS エンドポイントへ JSON POST 送信します（署名シークレット設定時は HMAC 付与）。',
    fields: [
      {
        key: 'url',
        labelZh: '回调目标 URL',
        labelEn: 'Callback Target URL',
        labelJa: 'コールバック URL',
        placeholderZh: 'https://api.example.com/webhooks/notify',
        placeholderEn: 'https://api.example.com/webhooks/notify',
        defaultValue: '',
        required: true,
        inputType: 'url',
      },
      {
        key: 'method',
        labelZh: 'HTTP 请求方法',
        labelEn: 'HTTP Method',
        labelJa: 'HTTP メソッド',
        placeholderZh: 'POST',
        placeholderEn: 'POST',
        defaultValue: 'POST',
        inputType: 'select',
        options: [
          { value: 'POST', labelZh: 'POST (JSON)', labelEn: 'POST (JSON)' },
          { value: 'PUT', labelZh: 'PUT (JSON)', labelEn: 'PUT (JSON)' },
        ],
      },
    ],
    secret: {
      labelZh: 'HMAC-SHA256 签名密钥（推荐）',
      labelEn: 'HMAC-SHA256 Signing Secret (Recommended)',
      labelJa: 'HMAC-SHA256 署名シークレット（推奨）',
      placeholderZh: '用于服务端验签 X-Notify-Signature-256',
      placeholderEn: 'Used to compute X-Notify-Signature-256 header',
    },
  },
  smtp: {
    type: 'smtp',
    namePlaceholderZh: '例如：SMTP 默认邮件通道',
    namePlaceholderEn: 'e.g. Primary SMTP Mail Channel',
    guideZh: '邮件发送将自动调度「SMTP 中继池」中的健康节点（Brevo / MailerSend / Resend / 自定义 SMTP），支持额度限制与故障转移。',
    guideEn: 'Email delivery automatically routes through healthy nodes in your SMTP Relay Pool with quota tracking and failover.',
    guideJa: 'メール配信は「SMTP リレープール」の正常ノードへ自動ルーティングされます。',
    fields: [
      {
        key: 'defaultTo',
        labelZh: '默认兜底收件邮箱',
        labelEn: 'Default Fallback Recipient Email',
        labelJa: 'デフォルト送信先メール',
        placeholderZh: 'ops@company.com',
        placeholderEn: 'ops@company.com',
        defaultValue: '',
        required: true,
        inputType: 'text',
      },
      {
        key: 'subjectPrefix',
        labelZh: '邮件主题前缀（可选）',
        labelEn: 'Subject Prefix (optional)',
        labelJa: '件名プレフィックス（任意）',
        placeholderZh: '[notify]',
        placeholderEn: '[notify]',
        defaultValue: '[notify]',
        inputType: 'text',
      },
    ],
    secret: null,
  },
  webpush: {
    type: 'webpush',
    namePlaceholderZh: '例如：Web Push 浏览器/PWA 推送',
    namePlaceholderEn: 'e.g. Web Push Browser & Mobile PWA',
    guideZh: '使用服务器内置的 RFC 8291 VAPID 密钥对直接推送到 Android Edge/Chrome 与桌面浏览器；用户可在「我的推送中心」一键订阅本机。',
    guideEn: 'Uses server-managed RFC 8291 VAPID keys to deliver encrypted notifications to desktop & mobile browsers without background apps.',
    guideJa: 'サーバー管理の RFC 8291 VAPID 鍵でブラウザ・モバイル PWA へ暗号化プッシュ配信します。',
    fields: [
      {
        key: 'defaultIcon',
        labelZh: '通知图标 URL / 路径',
        labelEn: 'Notification Icon Path',
        labelJa: '通知アイコンパス',
        placeholderZh: '/pwa-192x192.png',
        placeholderEn: '/pwa-192x192.png',
        defaultValue: '/pwa-192x192.png',
        inputType: 'text',
      },
      {
        key: 'clickUrl',
        labelZh: '点击通知后跳转路径',
        labelEn: 'Notification Click Target URL',
        labelJa: 'クリック時遷移先 URL',
        placeholderZh: '/',
        placeholderEn: '/',
        defaultValue: '/',
        inputType: 'text',
      },
    ],
    secret: null,
  },
};

export function getChannelSchema(type: ChannelType): ChannelFormSchema {
  return CHANNEL_FORM_SCHEMAS[type] || CHANNEL_FORM_SCHEMAS.webhook;
}

export function buildDefaultFieldValues(type: ChannelType): Record<string, string> {
  const schema = getChannelSchema(type);
  const values: Record<string, string> = {};
  for (const field of schema.fields) {
    values[field.key] = field.defaultValue ?? '';
  }
  return values;
}

export function hydrateFieldValuesFromConfig(
  type: ChannelType,
  config: Record<string, string> | undefined
): Record<string, string> {
  const defaults = buildDefaultFieldValues(type);
  const src = config || {};
  const out: Record<string, string> = { ...defaults };
  for (const key of Object.keys(defaults)) {
    if (typeof src[key] === 'string' && src[key] !== '') {
      out[key] = src[key];
    }
  }
  if (type === 'wecom' && !out.botKey && typeof src.webhookUrl === 'string' && src.webhookUrl.trim()) {
    const extracted = extractWeComBotKey(src.webhookUrl);
    if (extracted && !extracted.includes('***')) {
      out.botKey = extracted;
    }
  }
  return out;
}

export function validateChannelForm(params: {
  type: ChannelType;
  name: string;
  values: Record<string, string>;
  secretValue: string;
  isEditing: boolean;
  hasExistingSecret?: boolean;
  locale?: Locale;
}): { valid: boolean; error?: string; config: Record<string, string> } {
  const isZh = params.locale === 'zh-CN';
  if (!params.name.trim()) {
    return {
      valid: false,
      error: isZh ? '请输入渠道名称' : 'Channel name is required',
      config: {},
    };
  }
  const schema = getChannelSchema(params.type);
  const config: Record<string, string> = {};

  for (const field of schema.fields) {
    const raw = (params.values[field.key] ?? '').trim();
    if (field.required && !raw) {
      return {
        valid: false,
        error: isZh ? `请填写「${field.labelZh}」` : `${field.labelEn} is required`,
        config: {},
      };
    }
    if (raw) {
      if (field.inputType === 'url') {
        try {
          const parsed = new URL(raw);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return {
              valid: false,
              error: isZh ? `「${field.labelZh}」必须以 http:// 或 https:// 开头` : `${field.labelEn} must use http:// or https://`,
              config: {},
            };
          }
        } catch {
          return {
            valid: false,
            error: isZh ? `「${field.labelZh}」不是有效的 URL 地址` : `${field.labelEn} is not a valid URL`,
            config: {},
          };
        }
      }
      config[field.key] = params.type === 'wecom' && field.key === 'botKey' ? extractWeComBotKey(raw) : raw;
    }
  }

  if (params.type === 'wecom_app' && config.agentId && !/^\d+$/.test(config.agentId)) {
    return {
      valid: false,
      error: isZh ? '应用 ID (agentid) 必须为纯数字' : 'Agent ID (agentid) must be numeric',
      config: {},
    };
  }

  if (
    schema.secret?.requiredOnCreate &&
    !params.secretValue.trim() &&
    !(params.isEditing && params.hasExistingSecret)
  ) {
    return {
      valid: false,
      error: isZh ? `请填写「${schema.secret.labelZh}」` : `${schema.secret.labelEn} is required`,
      config: {},
    };
  }

  return { valid: true, config };
}

export function getFieldLabel(field: ChannelFieldSpec, locale: Locale): string {
  if (locale === 'zh-CN') return field.labelZh;
  if (locale === 'ja-JP') return field.labelJa;
  return field.labelEn;
}

export function getSchemaGuide(schema: ChannelFormSchema, locale: Locale): string {
  if (locale === 'zh-CN') return schema.guideZh;
  if (locale === 'ja-JP') return schema.guideJa;
  return schema.guideEn;
}
