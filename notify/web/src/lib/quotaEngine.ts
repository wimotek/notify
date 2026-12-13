import type { ChannelType, UserGroup } from '../types/notify';

export interface GroupQuotaEvaluation {
  allowed: boolean;
  reason?: 'daily_quota_exceeded' | 'monthly_quota_exceeded' | 'channel_not_permitted' | 'rate_limit_exceeded';
  dailyRemaining: number;
  monthlyRemaining: number;
}

export function evaluateGroupDispatch(
  group: UserGroup,
  requestedChannels: ChannelType[],
  requestsInCurrentMinute = 0
): GroupQuotaEvaluation {
  const dailyRemaining = Math.max(0, group.dailyQuota - group.usedToday);
  const monthlyRemaining = Math.max(0, group.monthlyQuota - group.usedThisMonth);

  if (group.rateLimitPerMin > 0 && requestsInCurrentMinute >= group.rateLimitPerMin) {
    return {
      allowed: false,
      reason: 'rate_limit_exceeded',
      dailyRemaining,
      monthlyRemaining,
    };
  }

  if (group.dailyQuota > 0 && group.usedToday >= group.dailyQuota) {
    return {
      allowed: false,
      reason: 'daily_quota_exceeded',
      dailyRemaining: 0,
      monthlyRemaining,
    };
  }

  if (group.monthlyQuota > 0 && group.usedThisMonth >= group.monthlyQuota) {
    return {
      allowed: false,
      reason: 'monthly_quota_exceeded',
      dailyRemaining,
      monthlyRemaining: 0,
    };
  }

  const disallowed = requestedChannels.find((ch) => !group.allowedChannels.includes(ch));
  if (disallowed) {
    return {
      allowed: false,
      reason: 'channel_not_permitted',
      dailyRemaining,
      monthlyRemaining,
    };
  }

  return {
    allowed: true,
    dailyRemaining,
    monthlyRemaining,
  };
}

export interface SetupValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export function validateSetupStep(
  step: 1 | 2 | 3 | 4,
  payload: {
    dbDriver?: 'sqlite3' | 'mysql';
    sqlitePath?: string;
    mysqlHost?: string;
    mysqlPort?: string;
    mysqlUser?: string;
    mysqlDb?: string;
    useRedis?: boolean;
    redisAddr?: string;
    issuerUrl?: string;
    adminUsername?: string;
    adminEmail?: string;
    adminPassword?: string;
  }
): SetupValidationResult {
  const errors: Record<string, string> = {};

  if (step === 1) {
    if (payload.dbDriver === 'sqlite3') {
      if (!payload.sqlitePath || !payload.sqlitePath.trim()) {
        errors.sqlitePath = 'SQLite file path is required';
      }
    } else {
      if (!payload.mysqlHost?.trim()) errors.mysqlHost = 'MySQL host is required';
      const portNum = Number(payload.mysqlPort);
      if (!portNum || portNum < 1 || portNum > 65535) errors.mysqlPort = 'Valid port (1-65535) is required';
      if (!payload.mysqlUser?.trim()) errors.mysqlUser = 'Database user is required';
      if (!payload.mysqlDb?.trim()) errors.mysqlDb = 'Database name is required';
    }
  }

  if (step === 2 && payload.useRedis) {
    if (!payload.redisAddr?.trim() || !payload.redisAddr.includes(':')) {
      errors.redisAddr = 'Redis address must be host:port (e.g. 127.0.0.1:6379)';
    }
  }

  if (step === 3) {
    const raw = (payload.issuerUrl || '').trim();
    if (!raw) {
      errors.issuerUrl = 'Issuer URL is required';
    } else {
      try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          errors.issuerUrl = 'Issuer URL must use http:// or https://';
        }
      } catch {
        errors.issuerUrl = 'Enter a valid URL (e.g. https://notify.example.com)';
      }
    }
  }

  if (step === 4) {
    if (!payload.adminUsername || payload.adminUsername.trim().length < 3) {
      errors.adminUsername = 'Username must be at least 3 characters';
    }
    if (!payload.adminEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.adminEmail.trim())) {
      errors.adminEmail = 'Valid admin email is required';
    }
    if (!payload.adminPassword || payload.adminPassword.length < 8) {
      errors.adminPassword = 'Password must be at least 8 characters';
    }
  }

  return { valid: Object.keys(errors).length === 0, errors };
}
