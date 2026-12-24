import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bell,
  Check,
  Copy,
  Mail,
  Server,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Webhook,
} from 'lucide-react';
import type { ChannelType, Locale, SenderRewriteMode, ThemeMode, ToastType } from '../types/notify';
import { getChannelLabel, LOCALE_LABELS } from '../lib/i18n';
import { apiRequest } from '../lib/api';
import { ThemeSelector } from './ThemeSelector';

interface PublicOverview {
  platformName: string;
  siteTitle?: string;
  siteSubtitle?: string;
  activeChannelCount: number;
  supportedChannelCount: number;
  healthyRelayCount: number;
  totalRelayCount: number;
  smtpInbound: {
    enabled: boolean;
    host: string;
    starttlsPort: number;
    smtpsPort: number;
    senderRewriteMode: SenderRewriteMode;
  };
  groups: Array<{
    id: string;
    name: string;
    description: string;
    dailyQuota: number;
    monthlyQuota: number;
    rateLimitPerMin: number;
    allowedChannels: ChannelType[];
  }>;
}

interface LandingViewProps {
  locale: Locale;
  setLocale: (l: Locale) => void;
  theme: ThemeMode;
  setTheme: (mode: ThemeMode) => void;
  siteTitle?: string;
  siteSubtitle?: string;
  onOpenLogin: () => void;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

const DEFAULT_GROUPS: PublicOverview['groups'] = [
  {
    id: 'grp_starter',
    name: 'SME Standard',
    description: '适合团队日常通知、脚本推送与个人多渠道订阅。',
    dailyQuota: 200,
    monthlyQuota: 4000,
    rateLimitPerMin: 20,
    allowedChannels: ['smtp', 'wecom', 'dingtalk', 'bark', 'webpush', 'webhook'],
  },
  {
    id: 'grp_transactional',
    name: 'Transactional & Auth',
    description: '面向注册验证码、订单回执与高送达率业务邮件中继。',
    dailyQuota: 2000,
    monthlyQuota: 50000,
    rateLimitPerMin: 120,
    allowedChannels: ['smtp', 'webhook', 'slack', 'telegram', 'feishu', 'pushplus'],
  },
  {
    id: 'grp_ops',
    name: 'Operations & SRE',
    description: '运维告警、Zabbix/NAS SMTP 接管与全渠道故障升级通知。',
    dailyQuota: 1000,
    monthlyQuota: 25000,
    rateLimitPerMin: 60,
    allowedChannels: ['smtp', 'wecom', 'wecom_app', 'dingtalk', 'feishu', 'telegram', 'webhook', 'slack', 'bark', 'pushplus', 'webpush'],
  },
];

const SUPPORTED_CHANNELS: Array<{ type: ChannelType; proto: string }> = [
  { type: 'smtp', proto: 'STARTTLS / SMTPS 多池中继' },
  { type: 'wecom', proto: '群机器人 Bot Key' },
  { type: 'wecom_app', proto: '自建应用消息 (90236)' },
  { type: 'dingtalk', proto: 'HMAC-SHA256 加签机器人' },
  { type: 'feishu', proto: 'Interactive Card Webhook' },
  { type: 'webpush', proto: 'RFC 8291 / VAPID 浏览器与手机推送' },
  { type: 'telegram', proto: 'Bot API HTTPS 推送' },
  { type: 'slack', proto: 'Incoming Block Kit' },
  { type: 'bark', proto: 'iOS APNs 低延迟推送' },
  { type: 'pushplus', proto: '微信单推 / 群组广播' },
  { type: 'webhook', proto: 'JSON POST + HMAC 验签' },
];

export function LandingView({
  locale,
  setLocale,
  theme,
  setTheme,
  siteTitle,
  siteSubtitle,
  onOpenLogin,
  onNotify,
}: LandingViewProps) {
  const isEn = locale === 'en-US';
  const isJa = locale === 'ja-JP';
  const [ingestTab, setIngestTab] = useState<'sendkey' | 'rest' | 'smtp' | 'mcp'>('sendkey');
  const [overview, setOverview] = useState<PublicOverview | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [relayImgFailed, setRelayImgFailed] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<PublicOverview>('/api/public/overview')
      .then((data) => {
        if (active) setOverview(data);
      })
      .catch(() => {
        // Keep graceful defaults
      });
    return () => {
      active = false;
    };
  }, []);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://notify.example.com';
  const inboundHost = overview?.smtpInbound.host || 'smtp.notify.local';
  const starttlsPort = overview?.smtpInbound.starttlsPort || 587;
  const smtpsPort = overview?.smtpInbound.smtpsPort || 465;
  const brandTitle =
    siteTitle?.trim() || overview?.siteTitle?.trim() || overview?.platformName?.trim() || 'notify';
  const brandSubtitle = siteSubtitle?.trim() || overview?.siteSubtitle?.trim() || '';

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    onNotify('info', isEn ? 'Copied to clipboard' : isJa ? 'コピーしました' : '已复制到剪贴板');
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  const codeSnippets: Record<typeof ingestTab, { label: string; summary: string; code: string }> = {
    sendkey: {
      label: isEn ? 'Push Key Webhook URL' : isJa ? 'Push Key Webhook URL' : 'Push Key 专属推送链接',
      summary: isEn
        ? 'Zero headers required. Send via GET or POST with title and content — automatically routed to the user’s chosen channels.'
        : isJa
          ? 'ヘッダー不要。GET/POST で title と content を渡すだけで、ユーザーが選択した全チャネルへ自動配信します。'
          : '零 Header 门槛：任意脚本、NAS 或监控通过 GET / POST 携带 title 与 content 即可按用户自选渠道精准推送，支持有效期设定。',
      code: `# GET 方式（浏览器 / Shell / 监控探针一行推送）
curl -G "${origin}/send/ntf_push_your_key" \\
  --data-urlencode "title=数据库备份完成" \\
  --data-urlencode "content=主库增量快照已归档至对象存储"

# POST JSON / 表单方式（可选覆盖推送渠道）
curl -X POST "${origin}/send/ntf_push_your_key" \\
  -H "Content-Type: application/json" \\
  -d '{"title":"订单支付异常","content":"网关延迟超过 3s","channels":["wecom","smtp"]}'`,
    },
    smtp: {
      label: isEn ? 'SMTP Inbound Gateway' : isJa ? 'SMTP 受信ゲートウェイ' : 'SMTP 入站网关（队列中继）',
      summary: isEn
        ? 'Point Zabbix, Synology NAS, GitLab, or WordPress to notify as their SMTP server. Incoming emails enter a persistent queue and dispatch through the outbound multi-provider relay pool.'
        : isJa
          ? 'Zabbix・NAS・GitLab・WordPress の SMTP 送信先に指定するだけ。受信メールは永続キュー経由で複数リレープールから安全に配送されます。'
          : '将 Zabbix、群晖 NAS、GitLab、WordPress 的 SMTP 发信服务器指向 notify。支持自定义 SMTP Username 与独立有效期专用密码，入站邮件落盘入队后由多池弹性投递。',
      code: `# 第三方客户端标准 SMTP 配置参数
SMTP Host:     ${inboundHost}
Port:          ${starttlsPort} (STARTTLS) / ${smtpsPort} (SMTPS)
Username:      your_user@${inboundHost} (可在用户中心自定义)
Password:      ntf_smtp_dedicated_password (独立 SMTP 专用密码，仅创建时显示一次)

# 入站队列自动处理流程:
# 客户端发信 -> 鉴权入队 (queued) -> 发件人 SPF/DKIM 重写 -> 多池弹性投递 (Brevo/MailerSend/Resend)`,
    },
    rest: {
      label: isEn ? 'Standard REST API' : isJa ? '標準 REST API' : '标准 REST API',
      summary: isEn
        ? 'Structured JSON dispatch with API key auth, priority control, per-request recipient overrides, and complete attempt trace diagnostics.'
        : isJa
          ? 'X-API-Key 認証と構造化 JSON による高精度な配信・優先度制御・リトライ追跡に対応。'
          : '适合业务后端服务集成：通过 X-API-Key 鉴权，支持优先级控制、动态覆盖目标接收人，并同步返回全链路故障转移追踪。',
      code: `curl -X POST "${origin}/api/v1/notify" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ntf_live_your_api_key" \\
  -d '{
    "title": "生产环境 TLS 证书到期提醒",
    "content": "api.acme-sme.io 证书将在 14 天后过期，请检查自动续签任务。",
    "priority": "high",
    "recipient": "ops@acme-sme.io"
  }'`,
    },
    mcp: {
      label: isEn ? 'AI Agent MCP (JSON-RPC 2.0)' : isJa ? 'AI Agent MCP (JSON-RPC 2.0)' : 'AI Agent MCP 协议',
      summary: isEn
        ? 'Built-in Model Context Protocol endpoint enabling autonomous agents to send alerts, inspect SMTP quotas, and query delivery logs natively.'
        : isJa
          ? 'MCP (JSON-RPC 2.0) 標準対応。AI エージェントから通知送信・枠確認・ログ監査を直接呼び出せます。'
          : '原生兼容 Model Context Protocol（JSON-RPC 2.0），AI Agent 可直接调用 send_notification、查询 SMTP 池剩余额度与审计投递日志。',
      code: `curl -X POST "${origin}/api/mcp" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ntf_live_your_api_key" \\
  -d '{
    "jsonrpc": "2.0", "id": 1, "method": "tools/call",
    "params": {
      "name": "send_notification",
      "arguments": { "title": "巡检完成", "content": "全集群健康率 99.98%", "priority": "normal" }
    }
  }'`,
    },
  };

  const groupsToDisplay = overview?.groups?.length ? overview.groups : DEFAULT_GROUPS;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract: Brand | 4 Nav Links | 1 Primary CTA */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur dark:border-slate-800/80 dark:bg-slate-950/90">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-6 px-6">
          <a href="#top" className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
            <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <span className="font-display text-lg font-bold tracking-tight text-slate-950 dark:text-white">
              {brandTitle}
            </span>
          </a>

          <nav aria-label="Primary" className="hidden items-center gap-7 md:flex">
            <a
              href="#ingestion"
              className="text-xs font-medium text-slate-600 transition-colors hover:text-slate-950 whitespace-nowrap dark:text-slate-400 dark:hover:text-white"
            >
              {isEn ? 'Ingestion' : isJa ? '送信方式' : '接入方式'}
            </a>
            <a
              href="#routing"
              className="text-xs font-medium text-slate-600 transition-colors hover:text-slate-950 whitespace-nowrap dark:text-slate-400 dark:hover:text-white"
            >
              {isEn ? 'Channels & Portal' : isJa ? 'チャネル・ポータル' : '多渠道路由'}
            </a>
            <a
              href="#smtp-pool"
              className="text-xs font-medium text-slate-600 transition-colors hover:text-slate-950 whitespace-nowrap dark:text-slate-400 dark:hover:text-white"
            >
              {isEn ? 'SMTP Relay Pool' : isJa ? 'SMTP リレー基盤' : 'SMTP 中继池'}
            </a>
            <a
              href="#quotas"
              className="text-xs font-medium text-slate-600 transition-colors hover:text-slate-950 whitespace-nowrap dark:text-slate-400 dark:hover:text-white"
            >
              {isEn ? 'Quota Tiers' : isJa ? '配額プラン' : '配额方案'}
            </a>
          </nav>

          <button
            type="button"
            onClick={onOpenLogin}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            {isEn ? 'Sign In Console' : isJa ? 'コンソールへログイン' : '登录控制台'}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </header>

      <main id="top">
        {/* Hero: Balanced 2-Column Split */}
        <section className="border-b border-slate-200/80 bg-white dark:border-slate-800/80 dark:bg-slate-950">
          <div className="mx-auto grid max-w-6xl items-stretch gap-10 px-6 py-16 lg:grid-cols-12 lg:py-20">
            <div className="flex flex-col justify-center lg:col-span-6">
              <div className="text-xs font-semibold tracking-wider text-blue-600 uppercase dark:text-blue-400">
                {brandSubtitle ||
                  (isEn
                    ? 'Commercial Push Gateway · Multi-Pool SMTP Relay'
                    : isJa
                      ? '商用マルチチャネル通知 · 冗長 SMTP リレー基盤'
                      : '商业级多渠道通知网关 · 弹性 SMTP 中继池')}
              </div>
              <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-slate-950 [text-wrap:balance] sm:text-4xl lg:text-[42px] lg:leading-[1.14] dark:text-white">
                {isEn
                  ? 'One gateway for SendKey webhooks, SMTP relay queues, and multi-channel alerts.'
                  : isJa
                    ? 'SendKey・SMTP 受信キュー・10以上の通知チャネルを単一基盤で制御。'
                    : '一行链接、标准 SMTP 与 API 统一接入，稳定送达每一条关键通知。'}
              </h1>
              <p className="mt-5 text-sm leading-relaxed text-slate-600 sm:text-[15px] dark:text-slate-400">
                {isEn
                  ? 'Accept notifications via Push Key Webhook URLs, REST API, MCP, or standard SMTP inbound submission. Users configure their own channels while outbound emails queue safely across Brevo, MailerSend, and Resend with automatic SPF/DKIM sender rewrite and out-of-band admin alerting.'
                  : isJa
                    ? 'Push Key URL・REST API・MCP・標準 SMTP 受信に対応。ユーザーごとに通知先を自由設定でき、メールは永続キュー経由で複数リレープールから自動切替配送します。'
                    : '同时支持专属 Push Key 快捷链接、REST API、MCP 协议与标准 SMTP 入站队列接管。终端用户可在后台自助勾选通知渠道，邮件流量自动通过 Brevo / MailerSend / Resend 多池调度并重写发件人以保障 SPF/DKIM 送达率。'}
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onOpenLogin}
                  className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
                >
                  {isEn ? 'Open Console / User Portal' : isJa ? 'コンソール / ポータルを開く' : '登录控制台 / 用户中心'}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <a
                  href="#ingestion"
                  className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {isEn ? 'Explore 4 Ingestion Methods' : isJa ? '4つの連携方式を見る' : '查看 4 种接入方式'}
                </a>
              </div>

              {/* Clean unboxed spec metadata strip */}
              <div className="mt-8 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-slate-200 pt-5 text-xs text-slate-500 tabular-nums dark:border-slate-800 dark:text-slate-400">
                <span>
                  <strong className="font-semibold text-slate-900 dark:text-slate-100">
                    {overview?.supportedChannelCount ?? 10}
                  </strong>{' '}
                  {isEn ? 'channels' : isJa ? '種チャネル' : '类通知渠道'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  <strong className="font-semibold text-slate-900 dark:text-slate-100">
                    {overview?.totalRelayCount ?? 3}
                  </strong>{' '}
                  {isEn ? 'SMTP relays' : isJa ? 'SMTP リレー' : '组 SMTP 中继池'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">
                  STARTTLS {starttlsPort} / SMTPS {smtpsPort}
                </span>
                <span aria-hidden="true">·</span>
                <span>{isEn ? 'Zero-header SendKey' : isJa ? 'SendKey 即時配信' : 'SendKey 零门槛推送'}</span>
              </div>
            </div>

            <div className="flex flex-col justify-center lg:col-span-6">
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                {!heroImgFailed ? (
                  <img
                    src="/src/assets/images/hero_push_infrastructure_1797497144423.jpg"
                    alt={
                      isEn
                        ? 'Notify multi-channel push routing and SMTP relay gateway infrastructure'
                        : 'notify 多渠道推送与 SMTP 弹性中继枢纽架构视觉'
                    }
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="aspect-video w-full object-cover"
                  />
                ) : (
                  <div className="flex aspect-video w-full items-center justify-center bg-gradient-to-br from-slate-100 via-blue-50 to-slate-200 dark:from-slate-900 dark:via-slate-800 dark:to-slate-950">
                    <Activity className="h-12 w-12 text-blue-600/70" />
                  </div>
                )}
                <div className="grid grid-cols-1 divide-y divide-slate-200 border-t border-slate-200 bg-white px-4 py-3 text-xs sm:grid-cols-12 sm:divide-x sm:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                  <div className="pb-2 sm:col-span-3 sm:pr-3 sm:pb-0">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isEn ? 'SendKey' : isJa ? 'SendKey' : 'SendKey 入口'}
                    </div>
                    <div className="mt-0.5 truncate font-mono font-semibold text-slate-900 dark:text-slate-100">
                      /send/:key
                    </div>
                  </div>
                  <div className="py-2 sm:col-span-4 sm:px-3 sm:py-0">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isEn ? 'SMTP Queue Intake' : isJa ? 'SMTP 受信キュー' : 'SMTP 入站队列'}
                    </div>
                    <div className="mt-0.5 truncate font-mono font-semibold text-slate-900 dark:text-slate-100">
                      :{starttlsPort} / :{smtpsPort}
                    </div>
                  </div>
                  <div className="pt-2 sm:col-span-5 sm:pt-0 sm:pl-3">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isEn ? 'Failover Pool' : isJa ? '自動切替プール' : 'UTC 自动重置池'}
                    </div>
                    <div className="mt-0.5 truncate font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                      Brevo · MailerSend · Resend
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 1: 4 Ingestion Methods */}
        <section id="ingestion" className="mx-auto max-w-6xl px-6 py-16 lg:py-20">
          <div className="max-w-2xl">
            <div className="text-xs font-semibold tracking-wider text-blue-600 uppercase dark:text-blue-400">
              {isEn ? 'Ingestion Protocols' : isJa ? '外部連携プロトコル' : '第三方接入方式'}
            </div>
            <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-950 [text-wrap:balance] sm:text-3xl dark:text-white">
              {isEn
                ? 'Four ways third-party systems send notifications'
                : isJa
                  ? '用途に合わせて選べる 4 つの送信プロトコル'
                  : '兼容 Webhook 快捷链接、标准 SMTP 客户端与现代 API 的 4 种推送入口'}
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              {isEn
                ? 'Whether it is a 1-line cron script, a legacy NAS that only speaks SMTP, a production microservice, or an AI agent, every event converges into one auditable routing pipeline.'
                : isJa
                  ? '1行のシェルスクリプトから SMTP のみ対応の NAS・監視機器、マイクロサービス、AI エージェントまで統一ルーティングできます。'
                  : '无论是只有一行的 Shell 监控脚本、仅支持 SMTP 发信的老旧硬件/NAS、业务微服务还是 AI Agent，都能以零改造成本接入统一推送网关。'}
            </p>
          </div>

          <div className="mt-8 grid gap-6 lg:grid-cols-12">
            <div className="space-y-2 lg:col-span-4">
              {(
                [
                  { id: 'sendkey', icon: Webhook, tag: 'GET / POST' },
                  { id: 'smtp', icon: Mail, tag: `Port ${starttlsPort}/${smtpsPort}` },
                  { id: 'rest', icon: Terminal, tag: 'X-API-Key' },
                  { id: 'mcp', icon: Server, tag: 'JSON-RPC 2.0' },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = ingestTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setIngestTab(item.id)}
                    className={`flex w-full items-start gap-3 rounded-lg border p-4 text-left transition-colors ${
                      active
                        ? 'border-blue-600 bg-white shadow-xs dark:border-blue-500 dark:bg-slate-900'
                        : 'border-slate-200 bg-white/60 hover:bg-white dark:border-slate-800 dark:bg-slate-900/40 dark:hover:bg-slate-900'
                    }`}
                  >
                    <Icon
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {codeSnippets[item.id].label}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">{item.tag}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex min-w-0 flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-950 dark:text-white">
                    {codeSnippets[ingestTab].label}
                  </h3>
                  <button
                    type="button"
                    onClick={() => copyText(ingestTab, codeSnippets[ingestTab].code)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {copiedId === ingestTab ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedId === ingestTab ? (isEn ? 'Copied' : '已复制') : isEn ? 'Copy' : '复制示例'}
                  </button>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {codeSnippets[ingestTab].summary}
                </p>
                <pre className="mt-4 overflow-x-auto rounded-lg border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 dark:border-slate-800">
                  {codeSnippets[ingestTab].code}
                </pre>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: User Self-Service Portal & 10+ Multi-Channel Routing */}
        <section id="routing" className="border-y border-slate-200/80 bg-white dark:border-slate-800/80 dark:bg-slate-900/40">
          <div className="mx-auto grid max-w-6xl gap-10 px-6 py-16 lg:grid-cols-12 lg:py-20">
            <div className="lg:col-span-5">
              <div className="text-xs font-semibold tracking-wider text-blue-600 uppercase dark:text-blue-400">
                {isEn ? 'User Self-Service Portal' : isJa ? 'ユーザーセルフサービス' : '用户自助后台与多渠道路由'}
              </div>
              <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-950 [text-wrap:balance] sm:text-3xl dark:text-white">
                {isEn
                  ? 'Every user controls their own channels, targets, and credentials'
                  : isJa
                    ? 'ユーザーごとに受信チャネル・宛先・キーを自由に設定'
                    : '普通用户登录后拥有专属推送中心，自由勾选并配置接收渠道'}
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                {isEn
                  ? 'Administrators define group quotas and permitted channel types; individual users sign in to pick their active channels, bind personal targets (email, Bark key, custom bot target), rotate their SendKey or API key, and inspect their personal delivery history.'
                  : isJa
                    ? '管理者がグループごとの枠と許可チャネルを定義し、各ユーザーはポータル内で受信チャネルのON/OFF、個人宛先設定、SendKey ローテーションを完結できます。'
                    : '管理员按业务分组划定额度与允许的渠道集合；普通成员登录「我的推送中心」后，即可自主开启/关闭通知渠道、绑定个人接收目标（如个人邮箱或机器人目标）、一键轮换 SendKey / SMTP 密码，并查看专属投递追踪。'}
              </p>

              <ul className="mt-6 space-y-3 text-xs text-slate-700 dark:text-slate-300">
                <li className="flex items-start gap-2.5">
                  <Bell className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                  <span>
                    {isEn
                      ? 'Per-user channel toggles + custom target overrides (e.g., personal email or dedicated IM target)'
                      : '自助勾选多路并发推送渠道，支持按渠道填写个人接收邮箱或专属 Webhook/机器人目标'}
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                  <span>
                    {isEn
                      ? 'Dedicated SendKey URL, SMTP Gateway username/app-password, and REST API key with instant rotation'
                      : '独立发放个人 SendKey 推送地址、SMTP 入站凭据与 REST API Key，泄露时随时一键重置'}
                  </span>
                </li>
              </ul>
            </div>

            <div className="lg:col-span-7">
              <div className="grid divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white sm:grid-cols-2 sm:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                {SUPPORTED_CHANNELS.map((ch, idx) => (
                  <div
                    key={ch.type}
                    className={`flex items-center justify-between gap-3 px-5 py-4 ${
                      idx >= 2 ? 'sm:border-t sm:border-slate-200 dark:sm:border-slate-800' : ''
                    } ${idx % 2 === 1 ? 'sm:border-l sm:border-slate-200 dark:sm:border-slate-800' : ''}`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {getChannelLabel(ch.type, locale)}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">{ch.proto}</div>
                    </div>
                    <span className="font-mono text-[11px] uppercase text-slate-400 dark:text-slate-500">{ch.type}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: SMTP Inbound Queue + Multi-Pool Sender Rewrite + Out-of-Band Admin Alerts */}
        <section id="smtp-pool" className="mx-auto max-w-6xl px-6 py-16 lg:py-20">
          <div className="grid items-center gap-10 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-900">
                {!relayImgFailed ? (
                  <img
                    src="/src/assets/images/smtp_relay_architecture_1797497144173.jpg"
                    alt="Multi-pool SMTP relay queue and failover architecture"
                    referrerPolicy="no-referrer"
                    onError={() => setRelayImgFailed(true)}
                    className="aspect-video w-full object-cover"
                  />
                ) : (
                  <div className="flex aspect-video w-full items-center justify-center bg-gradient-to-br from-slate-200 to-slate-100 dark:from-slate-800 dark:to-slate-900">
                    <Server className="h-12 w-12 text-blue-600/70" />
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-6 lg:col-span-6">
              <div>
                <div className="text-xs font-semibold tracking-wider text-blue-600 uppercase dark:text-blue-400">
                  {isEn ? 'SMTP Queue · Sender Alignment · Watchdog Alerts' : isJa ? 'SMTP キュー・From 書き換え・障害通知' : 'SMTP 入站队列 · 多池发件人重写 · 管理员告警'}
                </div>
                <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-950 [text-wrap:balance] sm:text-3xl dark:text-white">
                  {isEn
                    ? 'Engineered for SPF/DKIM alignment across heterogeneous SMTP pools'
                    : isJa
                      ? '複数リレープール間の SPF/DKIM 整合と帯域外アラートを標準搭載'
                      : '多供应商 SMTP 中继池：安全重写发件人，彻底告别退信与静音故障'}
                </h2>
              </div>

              <div className="space-y-4 divide-y divide-slate-200 border-t border-slate-200 pt-4 dark:divide-slate-800 dark:border-slate-800">
                <div className="pt-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    <Mail className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                    {isEn
                      ? '1. Persistent Inbound Queue -> Outbound Failover Pool'
                      : '1. 入站持久化队列 + 多池自动故障转移与 UTC 额度重置'}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {isEn
                      ? 'Clients submit over STARTTLS 587 / SMTPS 465 into a durable queue. Workers dispatch across Brevo, MailerSend, Resend, SES, or self-hosted relays using your configurable daily/monthly quotas and UTC reset schedules.'
                      : '客户端通过 587/465 提交邮件后立即落盘入队（queued → processing → delivered / retrying），后台工作流按优先级、加权轮询或最低占用策略调度至多组 SMTP 中继节点，日/月额度与 UTC 重置时间均可随时动态调整，额度耗尽或超时无缝切换。'}
                  </p>
                </div>

                <div className="pt-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                    {isEn
                      ? '2. Three-Mode Multi-Pool Sender (From:) Rewrite Policy'
                      : '2. 多池发件邮箱（From:）三模式智能重写（不简单粗暴丢失来源）'}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {isEn
                      ? 'Default mode rewrites Envelope-From & Header From to the selected relay’s verified sender (guaranteeing SPF/DKIM/DMARC pass) while preserving the client’s display name ("Client via Notify") and placing the original client From into Reply-To & X-Original-From. Also supports Domain-Match-Else-Rewrite and Strict Passthrough.'
                      : '默认采用「强制中继发件人 + 保留 Reply-To」：自动将 Envelope-From 与 Header From 改写为当前投递池已验证发件人以保证 SPF/DKIM/DMARC 100% 通过，同时保留客户端显示名并将原始发件邮箱写入 Reply-To 与 X-Original-From；若某池已认证客户域名，也可切换为「域名匹配则透传，不匹配自动重写」。'}
                  </p>
                </div>

                <div className="pt-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                    {isEn
                      ? '3. Out-of-Band Admin Alerts on Quota Warning or Relay Fault'
                      : '3. 中继池异常与低额度带外告警（避开故障邮件通道）'}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {isEn
                      ? 'When any relay crosses the quota threshold (e.g. 80%), hits 100% exhaustion, fails consecutively, or the entire pool goes down, admins are alerted immediately via non-SMTP channels (WeCom, DingTalk, Feishu, Telegram, Webhook) with cooldown deduplication.'
                      : '当任意中继池达到额度预警阈值（默认 80%）、额度耗尽、节点连续异常或全池不可用时，系统严格绕开邮件通道，按管理员设定的企业微信 / 钉钉 / 飞书 / Telegram / Webhook 立即推送带外告警并自动冷却去重。'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 4: Quota Tiers / Group Design */}
        <section id="quotas" className="border-t border-slate-200/80 bg-white dark:border-slate-800/80 dark:bg-slate-900/40">
          <div className="mx-auto max-w-6xl px-6 py-16 lg:py-20">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <div className="text-xs font-semibold tracking-wider text-blue-600 uppercase dark:text-blue-400">
                  {isEn ? 'Multi-Tenant Quotas' : isJa ? 'マルチテナント枠設計' : '分组配额与多租户方案'}
                </div>
                <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl dark:text-white">
                  {isEn ? 'Built-in user groups with isolated quotas' : isJa ? '用途別の独立クォータ設計' : '内置可定制的业务分组与独立配额体系'}
                </h2>
              </div>
              <button
                type="button"
                onClick={onOpenLogin}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 whitespace-nowrap dark:text-blue-400"
              >
                {isEn ? 'Sign in to manage groups' : isJa ? 'ログインして枠を管理' : '登录控制台配置分组'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-8 grid gap-6 md:grid-cols-3">
              {groupsToDisplay.slice(0, 3).map((g) => (
                <article
                  key={g.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div>
                    <h3 className="text-base font-semibold text-slate-950 dark:text-white">{g.name}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{g.description}</p>
                    <dl className="mt-5 grid grid-cols-3 gap-2 border-y border-slate-100 py-4 text-xs tabular-nums dark:border-slate-800">
                      <div>
                        <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                          {isEn ? 'Daily' : '日配额'}
                        </dt>
                        <dd className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {g.dailyQuota.toLocaleString()}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                          {isEn ? 'Monthly' : '月配额'}
                        </dt>
                        <dd className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {g.monthlyQuota.toLocaleString()}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                          {isEn ? 'Rate/min' : '速率/分'}
                        </dt>
                        <dd className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {g.rateLimitPerMin}
                        </dd>
                      </div>
                    </dl>
                    <div className="mt-4 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      {isEn ? 'Allowed channels: ' : '可用渠道：'}
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {g.allowedChannels.map((c) => getChannelLabel(c, locale)).join(' · ')}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenLogin}
                    className="mt-6 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:border-blue-500 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-blue-500"
                  >
                    {isEn ? 'Get Started' : isJa ? 'ログインして利用開始' : '进入控制台体验'}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </article>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer with Locale & Theme controls */}
      <footer className="border-t border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-6 py-8 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-display font-bold text-slate-900 dark:text-slate-100">{brandTitle}</span>
            <span aria-hidden="true">·</span>
            <span>
              {brandSubtitle ||
                (isEn
                  ? 'Self-hosted Multi-Channel Notification & SMTP Relay Gateway'
                  : isJa
                    ? 'セルフホスト型 マルチチャネル通知・SMTP リレー基盤'
                    : '私有化商业级多渠道通知与 SMTP 中继网关')}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <select
              aria-label="Select language"
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {(Object.keys(LOCALE_LABELS) as Locale[]).map((code) => (
                <option key={code} value={code}>
                  {LOCALE_LABELS[code]}
                </option>
              ))}
            </select>
            <ThemeSelector theme={theme} setTheme={setTheme} locale={locale} />
          </div>
        </div>
      </footer>
    </div>
  );
}
