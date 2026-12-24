import React, { useState } from 'react';
import {
  KeyRound,
  Lock,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlink,
  Unlock,
  X,
} from 'lucide-react';
import type {
  ChannelType,
  Locale,
  NotificationChannel,
  OAuthIdentity,
  ToastType,
  UserAccount,
  UserGroup,
  UserRole,
} from '../types/notify';
import { getChannelLabel, getDict } from '../lib/i18n';
import { apiRequest, ApiError } from '../lib/api';

interface UsersGroupsViewProps {
  locale: Locale;
  groups: UserGroup[];
  users: UserAccount[];
  channels: NotificationChannel[];
  currentUserId?: string;
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

const CHANNEL_TYPES: ChannelType[] = [
  'smtp',
  'webhook',
  'wecom',
  'wecom_app',
  'dingtalk',
  'feishu',
  'telegram',
  'slack',
  'bark',
  'pushplus',
  'webpush',
];

export function UsersGroupsView({
  locale,
  groups,
  users,
  channels,
  currentUserId,
  onRefresh,
  onNotify,
}: UsersGroupsViewProps) {
  const t = getDict(locale);
  const isEn = locale === 'en-US';
  const [subTab, setSubTab] = useState<'groups' | 'users'>('groups');

  // Search & Filter
  const [groupQuery, setGroupQuery] = useState('');
  const [userQuery, setUserQuery] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | 'active' | 'locked'>('all');

  // Group Create / Edit modal state
  const [groupModal, setGroupModal] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [gName, setGName] = useState('');
  const [gDesc, setGDesc] = useState('');
  const [gDaily, setGDaily] = useState('1500');
  const [gMonthly, setGMonthly] = useState('30000');
  const [gRate, setGRate] = useState('40');
  const [gChannels, setGChannels] = useState<ChannelType[]>(['smtp', 'wecom', 'webhook', 'webpush']);
  const [gMaxApps, setGMaxApps] = useState('25');
  const [gMaxServices, setGMaxServices] = useState('10');
  const [gAppDaily, setGAppDaily] = useState('500');
  const [gAppMonthly, setGAppMonthly] = useState('10000');
  const [gAppAiMonthly, setGAppAiMonthly] = useState('500');
  const [gLocked, setGLocked] = useState(false);
  const [gError, setGError] = useState<string | null>(null);

  // User Create / Edit modal state
  const [userModal, setUserModal] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uDisplay, setUDisplay] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uRole, setURole] = useState<UserRole>('member');
  const [uGroupId, setUGroupId] = useState(groups[0]?.id || 'grp_starter');
  const [uStatus, setUStatus] = useState<'active' | 'locked'>('active');
  const [uDeleteProtected, setUDeleteProtected] = useState(false);
  const [uAllowSystemSmtpPool, setUAllowSystemSmtpPool] = useState(false);
  const [uError, setUError] = useState<string | null>(null);

  // Delete confirmation modals
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState<UserGroup | null>(null);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<UserAccount | null>(null);

  const [revealedKey, setRevealedKey] = useState<{ username: string; apiKey: string } | null>(null);

  const filteredGroups = groups.filter((g) => {
    const q = groupQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      g.name.toLowerCase().includes(q) ||
      g.slug.toLowerCase().includes(q) ||
      (g.description || '').toLowerCase().includes(q) ||
      g.allowedChannels.some((c) => c.toLowerCase().includes(q))
    );
  });

  const filteredUsers = users.filter((u) => {
    if (userStatusFilter !== 'all' && u.status !== userStatusFilter) return false;
    const q = userQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      u.username.toLowerCase().includes(q) ||
      u.displayName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q) ||
      (u.groupName || '').toLowerCase().includes(q)
    );
  });

  const toggleAllowedChannel = (ct: ChannelType) => {
    setGChannels((prev) => (prev.includes(ct) ? prev.filter((x) => x !== ct) : [...prev, ct]));
  };

  const openCreateGroupModal = () => {
    setEditingGroupId(null);
    setGName('');
    setGDesc('');
    setGDaily('1500');
    setGMonthly('30000');
    setGRate('40');
    setGChannels(['smtp', 'wecom', 'webhook', 'webpush']);
    setGMaxApps('25');
    setGMaxServices('10');
    setGAppDaily('500');
    setGAppMonthly('10000');
    setGAppAiMonthly('500');
    setGLocked(false);
    setGError(null);
    setGroupModal(true);
  };

  const openEditGroupModal = (g: UserGroup) => {
    setEditingGroupId(g.id);
    setGName(g.name);
    setGDesc(g.description || '');
    setGDaily(String(g.dailyQuota));
    setGMonthly(String(g.monthlyQuota));
    setGRate(String(g.rateLimitPerMin));
    setGChannels([...g.allowedChannels]);
    setGMaxApps(String(g.appQuota?.maxAppsPerUser ?? 25));
    setGMaxServices(String(g.appQuota?.maxCustomServicesPerUser ?? 10));
    setGAppDaily(String(g.appQuota?.defaultAppDailyLimit ?? 500));
    setGAppMonthly(String(g.appQuota?.defaultAppMonthlyLimit ?? 10000));
    setGAppAiMonthly(String(g.appQuota?.monthlyAiStepsPerUser ?? 500));
    setGLocked(Boolean(g.locked));
    setGError(null);
    setGroupModal(true);
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gName.trim()) {
      setGError(isEn ? 'Group name is required' : '请填写分组名称');
      return;
    }
    if (gChannels.length === 0) {
      setGError(isEn ? 'Select at least one allowed channel' : '请至少选择一个允许使用的渠道');
      return;
    }
    setGError(null);
    const payload = {
      name: gName.trim(),
      description: gDesc.trim(),
      dailyQuota: Math.max(0, Number(gDaily) || 0),
      monthlyQuota: Math.max(0, Number(gMonthly) || 0),
      rateLimitPerMin: Math.max(1, Number(gRate) || 30),
      allowedChannels: gChannels,
      appQuota: {
        maxAppsPerUser: Math.max(1, Number(gMaxApps) || 10),
        maxCustomServicesPerUser: Math.max(0, Number(gMaxServices) || 5),
        defaultAppDailyLimit: Math.max(0, Number(gAppDaily) || 200),
        defaultAppMonthlyLimit: Math.max(0, Number(gAppMonthly) || 4000),
        monthlyAiStepsPerUser: Math.max(0, Number(gAppAiMonthly) || 100),
      },
      locked: gLocked,
    };
    try {
      if (editingGroupId) {
        await apiRequest(`/api/groups/${editingGroupId}`, { method: 'PUT', body: payload });
        onNotify('success', isEn ? `Updated group "${payload.name}"` : `分组「${payload.name}」已更新`);
      } else {
        await apiRequest('/api/groups', { method: 'POST', body: payload });
        onNotify('success', isEn ? `Group "${payload.name}" created` : `分组「${payload.name}」已创建`);
      }
      setGroupModal(false);
      await onRefresh();
    } catch (err) {
      setGError(err instanceof ApiError ? err.message : 'Failed to save group');
    }
  };

  const handleToggleGroupLock = async (g: UserGroup) => {
    const nextLocked = !g.locked;
    try {
      await apiRequest(`/api/groups/${g.id}`, {
        method: 'PUT',
        body: { locked: nextLocked },
      });
      onNotify(
        nextLocked ? 'info' : 'warning',
        nextLocked
          ? isEn
            ? `Group "${g.name}" locked (delete protected)`
            : `分组「${g.name}」已锁定禁删除`
          : isEn
            ? `Group "${g.name}" unlocked`
            : `分组「${g.name}」已解除锁定`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Failed to toggle lock');
    }
  };

  const handleConfirmDeleteGroup = async () => {
    if (!confirmDeleteGroup) return;
    const target = confirmDeleteGroup;
    setConfirmDeleteGroup(null);
    try {
      await apiRequest(`/api/groups/${target.id}`, { method: 'DELETE' });
      onNotify('warning', isEn ? `Deleted group "${target.name}"` : `已删除分组「${target.name}」`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Cannot delete group');
    }
  };

  const openCreateUserModal = () => {
    setEditingUserId(null);
    setUName('');
    setUEmail('');
    setUDisplay('');
    setUPassword('');
    setURole('member');
    setUGroupId(groups[0]?.id || 'grp_starter');
    setUStatus('active');
    setUDeleteProtected(false);
    setUAllowSystemSmtpPool(false);
    setUError(null);
    setUserModal(true);
  };

  const openEditUserModal = (u: UserAccount) => {
    setEditingUserId(u.id);
    setUName(u.username);
    setUEmail(u.email);
    setUDisplay(u.displayName);
    setUPassword('');
    setURole(u.role);
    setUGroupId(u.groupId);
    setUStatus(u.status);
    setUDeleteProtected(Boolean(u.deleteProtected || u.role === 'super_admin'));
    setUAllowSystemSmtpPool(Boolean(u.allowSystemSmtpPool || u.role === 'super_admin' || u.role === 'admin'));
    setUError(null);
    setUserModal(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUserId) {
      if (!uName.trim() || !uEmail.trim() || uPassword.length < 8) {
        setUError(
          isEn
            ? 'Username, valid email, and password (min 8 chars) are required'
            : '请填写用户名、有效邮箱及至少 8 位初始密码'
        );
        return;
      }
    } else {
      if (!uEmail.trim()) {
        setUError(isEn ? 'Email is required' : '请填写邮箱地址');
        return;
      }
      if (uPassword.trim() && uPassword.trim().length < 6) {
        setUError(isEn ? 'New password must be at least 6 characters' : '新密码长度不能少于 6 位');
        return;
      }
    }
    setUError(null);
    try {
      if (editingUserId) {
        await apiRequest(`/api/users/${editingUserId}`, {
          method: 'PUT',
          body: {
            displayName: uDisplay.trim() || uName.trim(),
            email: uEmail.trim(),
            role: uRole,
            groupId: uGroupId,
            status: uStatus,
            deleteProtected: uRole === 'super_admin' ? true : uDeleteProtected,
            allowSystemSmtpPool: uRole === 'super_admin' || uRole === 'admin' ? true : uAllowSystemSmtpPool,
            ...(uPassword.trim() ? { password: uPassword.trim() } : {}),
          },
        });
        onNotify('success', isEn ? `Updated user "${uName}"` : `用户「${uName}」信息已更新`);
      } else {
        const res = await apiRequest<{ user: UserAccount; apiKey: string }>('/api/users', {
          method: 'POST',
          body: {
            username: uName.trim(),
            email: uEmail.trim(),
            displayName: uDisplay.trim() || uName.trim(),
            password: uPassword,
            role: uRole,
            groupId: uGroupId || groups[0]?.id,
            allowSystemSmtpPool: uRole === 'super_admin' || uRole === 'admin' ? true : uAllowSystemSmtpPool,
            preferredChannels: channels.filter((c) => c.enabled).slice(0, 2).map((c) => c.id),
          },
        });
        setRevealedKey({ username: res.user.username, apiKey: res.apiKey });
        onNotify('success', isEn ? `User "${res.user.username}" created` : `用户「${res.user.username}」已创建`);
      }
      setUserModal(false);
      await onRefresh();
    } catch (err) {
      setUError(err instanceof ApiError ? err.message : 'Failed to save user');
    }
  };

  const handleToggleLock = async (user: UserAccount) => {
    const nextStatus = user.status === 'active' ? 'locked' : 'active';
    try {
      await apiRequest(`/api/users/${user.id}`, { method: 'PUT', body: { status: nextStatus } });
      onNotify(
        nextStatus === 'locked' ? 'warning' : 'success',
        nextStatus === 'locked'
          ? isEn
            ? `${user.username} account locked`
            : `已锁定账号「${user.username}」`
          : isEn
            ? `${user.username} account unlocked`
            : `已启用账号「${user.username}」`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Status update failed');
    }
  };

  const handleToggleDeleteProtection = async (user: UserAccount) => {
    if (user.role === 'super_admin') return;
    const nextProtected = !user.deleteProtected;
    try {
      await apiRequest(`/api/users/${user.id}`, {
        method: 'PUT',
        body: { deleteProtected: nextProtected },
      });
      onNotify(
        nextProtected ? 'info' : 'warning',
        nextProtected
          ? isEn
            ? `Delete protection enabled for ${user.username}`
            : `已开启「${user.username}」禁删除保护`
          : isEn
            ? `Delete protection removed for ${user.username}`
            : `已关闭「${user.username}」禁删除保护`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!confirmDeleteUser) return;
    const target = confirmDeleteUser;
    setConfirmDeleteUser(null);
    try {
      await apiRequest(`/api/users/${target.id}`, { method: 'DELETE' });
      onNotify('warning', isEn ? `Deleted user "${target.username}"` : `已删除用户「${target.username}」`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Unable to delete user');
    }
  };

  const handleRotateKey = async (user: UserAccount) => {
    try {
      const res = await apiRequest<{ user: UserAccount; apiKey: string }>(`/api/users/${user.id}/rotate-key`, {
        method: 'POST',
      });
      setRevealedKey({ username: res.user.username, apiKey: res.apiKey });
      onNotify('success', isEn ? `Rotated API key for ${user.username}` : `已重置「${user.username}」的 API Key`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Rotation failed');
    }
  };

  const handleChangeUserGroup = async (user: UserAccount, groupId: string) => {
    try {
      await apiRequest(`/api/users/${user.id}`, { method: 'PUT', body: { groupId } });
      onNotify('success', isEn ? `Updated group assignment for ${user.username}` : `已调整「${user.username}」所属分组`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleToggleSystemSmtpPool = async (user: UserAccount) => {
    if (user.role === 'super_admin' || user.role === 'admin') return;
    const nextAllowed = !user.allowSystemSmtpPool;
    try {
      await apiRequest(`/api/users/${user.id}`, {
        method: 'PUT',
        body: { allowSystemSmtpPool: nextAllowed },
      });
      onNotify(
        nextAllowed ? 'success' : 'warning',
        nextAllowed
          ? isEn
            ? `Granted System SMTP Pool access to ${user.username}`
            : `已授权「${user.username}」使用系统 SMTP 中继池`
          : isEn
            ? `Revoked System SMTP Pool access from ${user.username}`
            : `已收回「${user.username}」的系统 SMTP 中继池使用权限`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleUnlinkIdentity = async (user: UserAccount, identity: OAuthIdentity) => {
    try {
      await apiRequest(`/api/users/${user.id}/identities/${identity.id}`, { method: 'DELETE' });
      onNotify('warning', `Unlinked ${identity.provider} identity from ${user.username}`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Unable to unlink identity');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {t.users.title}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t.users.subtitle}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openCreateGroupModal}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <Plus className="h-3.5 w-3.5" />
            {t.users.addGroup}
          </button>
          <button
            type="button"
            onClick={openCreateUserModal}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            {t.users.addUser}
          </button>
        </div>
      </div>

      {/* Sub-tabs + Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex items-center gap-1 self-start rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setSubTab('groups')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
              subTab === 'groups'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {t.users.tabGroups} ({groups.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('users')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
              subTab === 'users'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {t.users.tabUsers} ({users.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={subTab === 'groups' ? groupQuery : userQuery}
              onChange={(e) => (subTab === 'groups' ? setGroupQuery(e.target.value) : setUserQuery(e.target.value))}
              placeholder={
                subTab === 'groups'
                  ? isEn
                    ? 'Search groups by name, slug, channel...'
                    : '搜索分组名称、说明或渠道...'
                  : isEn
                    ? 'Search users by name, email, role, group...'
                    : '搜索用户名、昵称、邮箱、角色或分组...'
              }
              className="w-full rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          {subTab === 'users' && (
            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
              {(['all', 'active', 'locked'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setUserStatusFilter(st)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    userStatusFilter === st
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  {st === 'all'
                    ? t.common.all
                    : st === 'active'
                      ? isEn
                        ? 'Active'
                        : '正常'
                      : isEn
                        ? 'Locked'
                        : '已锁定'}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {revealedKey && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs dark:border-blue-800 dark:bg-blue-950/40">
          <div className="min-w-0">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              API Key ({revealedKey.username}):{' '}
            </span>
            <code className="break-all font-mono text-blue-800 dark:text-blue-300">{revealedKey.apiKey}</code>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(revealedKey.apiKey);
                onNotify('info', t.common.copied);
              }}
              className="rounded border border-blue-300 bg-white px-2.5 py-1 font-medium text-blue-700 hover:bg-blue-50 dark:border-blue-700 dark:bg-slate-900 dark:text-blue-300"
            >
              {t.common.copy}
            </button>
            <button
              type="button"
              aria-label="Dismiss key"
              onClick={() => setRevealedKey(null)}
              className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {subTab === 'groups' ? (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-5 py-3 font-medium whitespace-nowrap">{isEn ? 'Group' : '分组'}</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">{t.users.dailyQuota}</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">{t.users.monthlyQuota}</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">{t.users.rateLimit}</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">
                  {isEn ? 'App / AI Quotas' : 'Application 额度'}
                </th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">{t.users.allowedChannels}</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">{t.users.members}</th>
                <th className="px-5 py-3 text-right font-medium whitespace-nowrap">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filteredGroups.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    {t.common.noData}
                  </td>
                </tr>
              ) : (
                filteredGroups.map((g) => (
                  <tr key={g.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                        <span>{g.name}</span>
                        {g.locked && (
                          <span className="inline-flex items-center gap-1 font-mono text-[10px] font-medium text-amber-700 dark:text-amber-400">
                            <Lock className="h-3 w-3" />
                            {isEn ? 'LOCKED' : '禁删锁定'}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {g.description || g.slug}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {g.usedToday.toLocaleString()} / {g.dailyQuota.toLocaleString()}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {g.usedThisMonth.toLocaleString()} / {g.monthlyQuota.toLocaleString()}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {g.rateLimitPerMin}/min
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-300">
                      <div>
                        {g.appQuota?.maxAppsPerUser ?? 25} apps · {g.appQuota?.maxCustomServicesPerUser ?? 10} svc
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        AI {g.appQuota?.monthlyAiStepsPerUser ?? 500}/mo · {g.appQuota?.defaultAppDailyLimit ?? 500}/day
                      </div>
                    </td>
                    <td className="max-w-[200px] px-4 py-3.5 text-[11px] text-slate-600 dark:text-slate-400">
                      {g.allowedChannels.join(' · ')}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {g.memberCount ?? 0}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditGroupModal(g)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          <Pencil className="h-3 w-3" />
                          {isEn ? 'Edit' : '编辑'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleGroupLock(g)}
                          title={
                            g.locked
                              ? isEn
                                ? 'Unlock delete protection'
                                : '解除禁删锁定'
                              : isEn
                                ? 'Lock group against deletion'
                                : '锁定分组禁止删除'
                          }
                          className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
                            g.locked
                              ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                              : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                          }`}
                        >
                          {g.locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                          {g.locked ? (isEn ? 'Unlock' : '解锁') : isEn ? 'Lock' : '锁定'}
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(g.locked)}
                          onClick={() => setConfirmDeleteGroup(g)}
                          aria-label={`Delete group ${g.name}`}
                          title={
                            g.locked
                              ? isEn
                                ? 'Locked group cannot be deleted'
                                : '该分组已锁定禁删，请先解锁'
                              : isEn
                                ? 'Delete group'
                                : '删除分组'
                          }
                          className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-4 py-3 font-medium whitespace-nowrap">{isEn ? 'User & API Key' : '用户与 API Key'}</th>
                <th className="px-3 py-3 font-medium whitespace-nowrap">{isEn ? 'Role & Status' : '角色与状态'}</th>
                <th className="px-3 py-3 font-medium whitespace-nowrap">{t.users.boundIdentities}</th>
                <th className="px-3 py-3 font-medium whitespace-nowrap">{isEn ? 'Group' : '所属分组'}</th>
                <th className="px-3 py-3 font-medium whitespace-nowrap">{t.users.systemSmtpPool}</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    {t.common.noData}
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const identities = u.oauthIdentities || [];
                  const isSoleMethod = !u.hasLocalPassword && identities.length <= 1;
                  const isSelf = Boolean(currentUserId && u.id === currentUserId);
                  const isProtected = Boolean(u.deleteProtected || u.role === 'super_admin');
                  const canDelete = !isSelf && u.role !== 'super_admin' && !isProtected;
                  return (
                    <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                          <span>{u.displayName}</span>
                          <span className="font-mono font-normal text-slate-500 dark:text-slate-400">@{u.username}</span>
                          {isProtected && (
                            <span
                              title={isEn ? 'Delete protected' : '已开启禁删除保护'}
                              className="inline-flex items-center text-amber-600 dark:text-amber-400"
                            >
                              <ShieldCheck className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{u.email}</div>
                        <div className="mt-0.5 font-mono text-[10px] text-slate-400 dark:text-slate-500">
                          {u.apiKeyMasked}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300">{u.role}</div>
                        <div
                          className={`mt-0.5 text-[10px] font-medium ${
                            u.status === 'active'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {u.status === 'active'
                            ? isEn
                              ? 'Active'
                              : '正常'
                            : isEn
                              ? 'Locked'
                              : '已锁定'}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        {identities.length === 0 ? (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">{t.users.noOidcBound}</span>
                        ) : (
                          <div className="space-y-1.5">
                            {identities.map((idObj) => (
                              <div key={idObj.id} className="flex items-center justify-between gap-2 text-[11px]">
                                <div className="min-w-0">
                                  <span className="font-semibold text-blue-700 dark:text-blue-400">{idObj.provider}</span>{' '}
                                  <span className="font-mono text-slate-600 dark:text-slate-400">{idObj.email}</span>
                                  {isSoleMethod && (
                                    <span className="ml-1.5 text-[10px] text-amber-600 dark:text-amber-400">
                                      ({t.users.oidcOnlyGuard})
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleUnlinkIdentity(u, idObj)}
                                  title={isSoleMethod ? t.users.oidcOnlyGuard : t.users.unlink}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:border-rose-300 hover:text-rose-600 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:border-rose-700 dark:hover:text-rose-400"
                                >
                                  <Unlink className="h-2.5 w-2.5" />
                                  {t.users.unlink}
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <select
                          aria-label={`Group for ${u.username}`}
                          value={u.groupId}
                          onChange={(e) => handleChangeUserGroup(u, e.target.value)}
                          className="max-w-[160px] rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                        >
                          {groups.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {u.role === 'super_admin' || u.role === 'admin' ? (
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {t.users.poolDefaultAdmin}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleToggleSystemSmtpPool(u)}
                            className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                              u.allowSystemSmtpPool
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                                : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {u.allowSystemSmtpPool ? t.users.poolAllowed : t.users.poolDenied}
                          </button>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditUserModal(u)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <Pencil className="h-3 w-3" />
                            {isEn ? 'Edit' : '编辑'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRotateKey(u)}
                            title={t.users.rotateKey}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <KeyRound className="h-3 w-3" />
                            {isEn ? 'Key' : '重置 Key'}
                          </button>
                          {u.role !== 'super_admin' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleLock(u)}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                              >
                                {u.status === 'active' ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                                {u.status === 'active' ? t.users.lock : t.users.unlock}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleDeleteProtection(u)}
                                title={
                                  isProtected
                                    ? isEn
                                      ? 'Remove delete protection'
                                      : '关闭禁删除保护'
                                    : isEn
                                      ? 'Protect against deletion'
                                      : '开启禁删除保护'
                                }
                                className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
                                  isProtected
                                    ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                                    : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                                }`}
                              >
                                <ShieldAlert className="h-3 w-3" />
                                {isProtected ? (isEn ? 'Protected' : '禁删') : isEn ? 'Protect' : '保护'}
                              </button>
                              <button
                                type="button"
                                disabled={!canDelete}
                                onClick={() => setConfirmDeleteUser(u)}
                                aria-label={`Delete user ${u.username}`}
                                title={
                                  !canDelete
                                    ? isEn
                                      ? 'Unlock delete protection before deleting'
                                      : '当前用户受保护或为当前登录账号，不可删除'
                                    : isEn
                                      ? 'Delete user'
                                      : '删除用户'
                                }
                                className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Group Create / Edit Modal */}
      {groupModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="group-modal-title"
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 id="group-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingGroupId ? (isEn ? 'Edit Group' : '编辑分组') : t.users.addGroup}
              </h2>
              <button type="button" aria-label="Close" onClick={() => setGroupModal(false)} className="p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveGroup} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="grp-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Group Name' : '分组名称'}
                </label>
                <input
                  id="grp-name"
                  type="text"
                  value={gName}
                  onChange={(e) => setGName(e.target.value)}
                  placeholder="Enterprise Marketing"
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="grp-desc" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Description' : '分组说明'}
                </label>
                <input
                  id="grp-desc"
                  type="text"
                  value={gDesc}
                  onChange={(e) => setGDesc(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="grp-daily" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.users.dailyQuota}
                  </label>
                  <input
                    id="grp-daily"
                    type="number"
                    value={gDaily}
                    onChange={(e) => setGDaily(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="grp-monthly" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.users.monthlyQuota}
                  </label>
                  <input
                    id="grp-monthly"
                    type="number"
                    value={gMonthly}
                    onChange={(e) => setGMonthly(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="grp-rate" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.users.rateLimit}
                  </label>
                  <input
                    id="grp-rate"
                    type="number"
                    value={gRate}
                    onChange={(e) => setGRate(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>
              {/* Application Quota Policy */}
              <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                  {isEn ? 'Application & Service Quotas (Per User)' : 'Application 应用与自定义服务额度（按成员）'}
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  <div>
                    <label htmlFor="grp-max-apps" className="mb-1 block text-[11px] text-slate-600 dark:text-slate-400">
                      {isEn ? 'Max Applets' : '最大应用数'}
                    </label>
                    <input
                      id="grp-max-apps"
                      type="number"
                      min={1}
                      value={gMaxApps}
                      onChange={(e) => setGMaxApps(e.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="grp-max-svc" className="mb-1 block text-[11px] text-slate-600 dark:text-slate-400">
                      {isEn ? 'Max Custom Svc' : '最大自定义服务'}
                    </label>
                    <input
                      id="grp-max-svc"
                      type="number"
                      min={0}
                      value={gMaxServices}
                      onChange={(e) => setGMaxServices(e.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="grp-ai-mo" className="mb-1 block text-[11px] text-slate-600 dark:text-slate-400">
                      {isEn ? 'Monthly AI Steps' : '月 AI 步数额度'}
                    </label>
                    <input
                      id="grp-ai-mo"
                      type="number"
                      min={0}
                      value={gAppAiMonthly}
                      onChange={(e) => setGAppAiMonthly(e.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="grp-app-daily" className="mb-1 block text-[11px] text-slate-600 dark:text-slate-400">
                      {isEn ? 'Default App /day' : '单应用默认日上限'}
                    </label>
                    <input
                      id="grp-app-daily"
                      type="number"
                      min={0}
                      value={gAppDaily}
                      onChange={(e) => setGAppDaily(e.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="grp-app-monthly" className="mb-1 block text-[11px] text-slate-600 dark:text-slate-400">
                      {isEn ? 'Default App /month' : '单应用默认月上限'}
                    </label>
                    <input
                      id="grp-app-monthly"
                      type="number"
                      min={0}
                      value={gAppMonthly}
                      onChange={(e) => setGAppMonthly(e.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>
              <div>
                <div className="mb-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">{t.users.allowedChannels}</div>
                <div className="grid grid-cols-2 gap-2 text-xs text-slate-700 dark:text-slate-300">
                  {CHANNEL_TYPES.map((ct) => (
                    <label key={ct} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={gChannels.includes(ct)}
                        onChange={() => toggleAllowedChannel(ct)}
                      />
                      <span className="truncate">{getChannelLabel(ct, locale)}</span>
                    </label>
                  ))}
                </div>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={gLocked}
                  onChange={(e) => setGLocked(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>{isEn ? 'Lock group (prevent deletion)' : '锁定该分组（禁止删除保护）'}</span>
              </label>
              {gError && <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">{gError}</p>}
              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setGroupModal(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {t.common.cancel}
                </button>
                <button type="submit" className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700">
                  {editingGroupId ? t.common.save : t.common.create}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* User Create / Edit Modal */}
      {userModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-modal-title"
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 id="user-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingUserId ? (isEn ? 'Edit User' : '编辑用户') : t.users.addUser}
              </h2>
              <button type="button" aria-label="Close" onClick={() => setUserModal(false)} className="p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveUser} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="usr-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {isEn ? 'Username' : '用户名'}
                  </label>
                  <input
                    id="usr-name"
                    type="text"
                    disabled={Boolean(editingUserId)}
                    value={uName}
                    onChange={(e) => setUName(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:disabled:bg-slate-800"
                  />
                </div>
                <div>
                  <label htmlFor="usr-display" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {isEn ? 'Display Name' : '显示名称'}
                  </label>
                  <input
                    id="usr-display"
                    type="text"
                    value={uDisplay}
                    onChange={(e) => setUDisplay(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="usr-email" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Email' : '邮箱'}
                </label>
                <input
                  id="usr-email"
                  type="email"
                  value={uEmail}
                  onChange={(e) => setUEmail(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="usr-pass" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {editingUserId
                    ? isEn
                      ? 'Reset Password (optional, min 6 chars)'
                      : '重置密码（可选，留空保持原密码）'
                    : isEn
                      ? 'Initial Password (min 8 chars)'
                      : '初始密码（至少 8 位）'}
                </label>
                <input
                  id="usr-pass"
                  type="password"
                  value={uPassword}
                  onChange={(e) => setUPassword(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="usr-role" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {isEn ? 'Role' : '角色'}
                  </label>
                  <select
                    id="usr-role"
                    value={uRole}
                    onChange={(e) => setURole(e.target.value as UserRole)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="member">member</option>
                    <option value="admin">admin</option>
                    <option value="super_admin">super_admin</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="usr-group" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {isEn ? 'Group' : '所属分组'}
                  </label>
                  <select
                    id="usr-group"
                    value={uGroupId}
                    onChange={(e) => setUGroupId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {uRole === 'member' && (
                <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={uAllowSystemSmtpPool}
                    onChange={(e) => setUAllowSystemSmtpPool(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>
                    {isEn
                      ? 'Allow fallback to System SMTP Relay Pool'
                      : '允许使用系统 SMTP 中继池（未勾选则仅限个人中继池）'}
                  </span>
                </label>
              )}
              {editingUserId && uRole !== 'super_admin' && (
                <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-700 dark:text-slate-300">
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={uStatus === 'locked'}
                      onChange={(e) => setUStatus(e.target.checked ? 'locked' : 'active')}
                    />
                    <span>{isEn ? 'Lock account login' : '锁定账号禁止登录'}</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={uDeleteProtected}
                      onChange={(e) => setUDeleteProtected(e.target.checked)}
                    />
                    <span>{isEn ? 'Delete protection' : '开启禁删除保护'}</span>
                  </label>
                </div>
              )}
              {uError && <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">{uError}</p>}
              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setUserModal(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {t.common.cancel}
                </button>
                <button type="submit" className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700">
                  {editingUserId ? t.common.save : t.common.create}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Group Confirmation Modal */}
      {confirmDeleteGroup && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {isEn ? 'Confirm Delete Group' : '确认删除分组？'}
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {isEn
                ? `Delete group "${confirmDeleteGroup.name}"? Groups with assigned members must be emptied before deletion.`
                : `确定要永久删除分组「${confirmDeleteGroup.name}」吗？若分组内仍有成员，请先转移成员再删除。`}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteGroup(null)}
                className="rounded-md border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteGroup}
                className="rounded-md bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                {isEn ? 'Delete Group' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete User Confirmation Modal */}
      {confirmDeleteUser && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {isEn ? 'Confirm Delete User' : '确认删除用户？'}
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {isEn
                ? `Permanently delete user "${confirmDeleteUser.displayName}" (@${confirmDeleteUser.username})? Their Push Key, Webhook Token, API Key, and Web Push devices will be revoked immediately.`
                : `确定要永久删除用户「${confirmDeleteUser.displayName}」(@${confirmDeleteUser.username}) 吗？其 Push Key、Webhook Token、API Key 与绑定的 Web Push 设备将立即失效。`}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteUser(null)}
                className="rounded-md border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteUser}
                className="rounded-md bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                {isEn ? 'Delete User' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
