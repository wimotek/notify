import React, { useState } from 'react';
import { KeyRound, Lock, Plus, Trash2, Unlink, Unlock, X } from 'lucide-react';
import type { ChannelType, Locale, NotificationChannel, OAuthIdentity, ToastType, UserAccount, UserGroup, UserRole } from '../types/notify';
import { getChannelLabel, getDict } from '../lib/i18n';
import { apiRequest, ApiError } from '../lib/api';

interface UsersGroupsViewProps {
  locale: Locale;
  groups: UserGroup[];
  users: UserAccount[];
  channels: NotificationChannel[];
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

const CHANNEL_TYPES: ChannelType[] = [
  'smtp',
  'webhook',
  'wecom',
  'dingtalk',
  'feishu',
  'serverchan',
  'telegram',
  'slack',
  'bark',
  'pushplus',
];

export function UsersGroupsView({ locale, groups, users, channels, onRefresh, onNotify }: UsersGroupsViewProps) {
  const t = getDict(locale);
  const [subTab, setSubTab] = useState<'groups' | 'users'>('groups');

  // Group modal state
  const [groupModal, setGroupModal] = useState(false);
  const [gName, setGName] = useState('');
  const [gDesc, setGDesc] = useState('');
  const [gDaily, setGDaily] = useState('1500');
  const [gMonthly, setGMonthly] = useState('30000');
  const [gRate, setGRate] = useState('40');
  const [gChannels, setGChannels] = useState<ChannelType[]>(['smtp', 'wecom', 'webhook']);
  const [gError, setGError] = useState<string | null>(null);

  // User modal state
  const [userModal, setUserModal] = useState(false);
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uDisplay, setUDisplay] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uRole, setURole] = useState<UserRole>('member');
  const [uGroupId, setUGroupId] = useState(groups[0]?.id || 'grp_starter');
  const [uError, setUError] = useState<string | null>(null);

  const [revealedKey, setRevealedKey] = useState<{ username: string; apiKey: string } | null>(null);

  const toggleAllowedChannel = (ct: ChannelType) => {
    setGChannels((prev) => (prev.includes(ct) ? prev.filter((x) => x !== ct) : [...prev, ct]));
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gName.trim()) {
      setGError('Group name is required');
      return;
    }
    if (gChannels.length === 0) {
      setGError('Select at least one allowed channel');
      return;
    }
    setGError(null);
    try {
      await apiRequest('/api/groups', {
        method: 'POST',
        body: {
          name: gName.trim(),
          description: gDesc.trim(),
          dailyQuota: Number(gDaily) || 500,
          monthlyQuota: Number(gMonthly) || 10000,
          rateLimitPerMin: Number(gRate) || 30,
          allowedChannels: gChannels,
        },
      });
      onNotify('success', `Group "${gName.trim()}" created`);
      setGroupModal(false);
      setGName('');
      setGDesc('');
      await onRefresh();
    } catch (err) {
      setGError(err instanceof ApiError ? err.message : 'Failed to create group');
    }
  };

  const handleDeleteGroup = async (g: UserGroup) => {
    try {
      await apiRequest(`/api/groups/${g.id}`, { method: 'DELETE' });
      onNotify('warning', `Deleted group "${g.name}"`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Cannot delete group');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uName.trim() || !uEmail.trim() || uPassword.length < 8) {
      setUError('Username, valid email, and password (min 8 chars) are required');
      return;
    }
    setUError(null);
    try {
      const res = await apiRequest<{ user: UserAccount; apiKey: string }>('/api/users', {
        method: 'POST',
        body: {
          username: uName.trim(),
          email: uEmail.trim(),
          displayName: uDisplay.trim() || uName.trim(),
          password: uPassword,
          role: uRole,
          groupId: uGroupId || groups[0]?.id,
          preferredChannels: channels.filter((c) => c.enabled).slice(0, 2).map((c) => c.id),
        },
      });
      setRevealedKey({ username: res.user.username, apiKey: res.apiKey });
      onNotify('success', `User "${res.user.username}" created`);
      setUserModal(false);
      setUName('');
      setUEmail('');
      setUDisplay('');
      setUPassword('');
      await onRefresh();
    } catch (err) {
      setUError(err instanceof ApiError ? err.message : 'Failed to create user');
    }
  };

  const handleToggleLock = async (user: UserAccount) => {
    const nextStatus = user.status === 'active' ? 'locked' : 'active';
    try {
      await apiRequest(`/api/users/${user.id}`, { method: 'PUT', body: { status: nextStatus } });
      onNotify(nextStatus === 'locked' ? 'warning' : 'success', `${user.username} is now ${nextStatus}`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Status update failed');
    }
  };

  const handleRotateKey = async (user: UserAccount) => {
    try {
      const res = await apiRequest<{ user: UserAccount; apiKey: string }>(`/api/users/${user.id}/rotate-key`, {
        method: 'POST',
      });
      setRevealedKey({ username: res.user.username, apiKey: res.apiKey });
      onNotify('success', `Rotated API key for ${user.username}`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Rotation failed');
    }
  };

  const handleChangeUserGroup = async (user: UserAccount, groupId: string) => {
    try {
      await apiRequest(`/api/users/${user.id}`, { method: 'PUT', body: { groupId } });
      onNotify('success', `Updated group assignment for ${user.username}`);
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
            onClick={() => {
              setGError(null);
              setGroupModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <Plus className="h-3.5 w-3.5" />
            {t.users.addGroup}
          </button>
          <button
            type="button"
            onClick={() => {
              setUError(null);
              setUGroupId(groups[0]?.id || 'grp_starter');
              setUserModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            {t.users.addUser}
          </button>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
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
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-5 py-3 font-medium whitespace-nowrap">Group</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">{t.users.dailyQuota}</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">{t.users.monthlyQuota}</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">{t.users.rateLimit}</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">{t.users.allowedChannels}</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">{t.users.members}</th>
                <th className="px-5 py-3 text-right font-medium whitespace-nowrap">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {groups.map((g) => (
                <tr key={g.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-5 py-3.5">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{g.name}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{g.description || g.slug}</div>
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
                  <td className="max-w-[220px] px-4 py-3.5 text-[11px] text-slate-600 dark:text-slate-400">
                    {g.allowedChannels.join(' · ')}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {g.memberCount ?? 0}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => handleDeleteGroup(g)}
                      aria-label={`Delete group ${g.name}`}
                      className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full min-w-[860px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-5 py-3 font-medium whitespace-nowrap">User</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">Role</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">{t.users.boundIdentities}</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">Group</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">API Key</th>
                <th className="px-5 py-3 text-right font-medium whitespace-nowrap">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {users.map((u) => {
                const identities = u.oauthIdentities || [];
                const isSoleMethod = !u.hasLocalPassword && identities.length <= 1;
                return (
                  <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {u.displayName}{' '}
                        <span className="font-mono font-normal text-slate-500 dark:text-slate-400">@{u.username}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{u.email}</div>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      {u.role}
                    </td>
                    <td className="px-4 py-3.5">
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
                    <td className="px-4 py-3.5">
                      <select
                        aria-label={`Group for ${u.username}`}
                        value={u.groupId}
                        onChange={(e) => handleChangeUserGroup(u, e.target.value)}
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                      >
                        {groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      {u.apiKeyMasked}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleRotateKey(u)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          <KeyRound className="h-3 w-3" />
                          {t.users.rotateKey}
                        </button>
                        {u.role !== 'super_admin' && (
                          <button
                            type="button"
                            onClick={() => handleToggleLock(u)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            {u.status === 'active' ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                            {u.status === 'active' ? t.users.lock : t.users.unlock}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Group Modal */}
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
                {t.users.addGroup}
              </h2>
              <button type="button" aria-label="Close" onClick={() => setGroupModal(false)} className="p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateGroup} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="grp-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Group Name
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
                  Description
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
                  {t.common.create}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* User Modal */}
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
                {t.users.addUser}
              </h2>
              <button type="button" aria-label="Close" onClick={() => setUserModal(false)} className="p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="usr-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Username
                  </label>
                  <input
                    id="usr-name"
                    type="text"
                    value={uName}
                    onChange={(e) => setUName(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="usr-display" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Display Name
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
                  Email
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
                  Initial Password (min 8 chars)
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
                    Role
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
                    Group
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
                  {t.common.create}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
