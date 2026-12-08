import { useState } from 'react';
import {
  CreditCard,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { PremiumStatusResponse, WorkspaceMemberRecord } from '../lib/premiumLifecycle';
import { premiumService } from '../services/premiumService';

interface PremiumAccountSectionProps {
  status: PremiumStatusResponse;
  onStatusUpdated: (next?: PremiumStatusResponse) => Promise<void> | void;
}

function formatDateLabel(iso?: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function getStatusDisplay(status: PremiumStatusResponse): {
  label: string;
  toneClass: string;
} {
  const { entitlement } = status;
  if (entitlement.isCancelledButActive) {
    return {
      label: 'Cancelled (active until period end)',
      toneClass: 'text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/30',
    };
  }
  switch (entitlement.status) {
    case 'active':
    case 'renewed':
      return {
        label: entitlement.status === 'renewed' ? 'Active (Renewed)' : 'Active',
        toneClass: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
      };
    case 'pending':
      return {
        label: 'Payment Pending Verification',
        toneClass: 'text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/30',
      };
    case 'on_hold':
      return {
        label: 'On Hold (Payment Retry)',
        toneClass: 'text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/30',
      };
    case 'failed':
      return {
        label: 'Payment Failed',
        toneClass: 'text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/30',
      };
    case 'refunded':
      return {
        label: 'Refunded',
        toneClass: 'text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/30',
      };
    case 'expired':
    case 'cancelled':
      return {
        label: 'Expired / Cancelled',
        toneClass: 'text-slate-700 dark:text-slate-300 bg-slate-500/10 border-slate-500/30',
      };
    default:
      return {
        label: 'Inactive',
        toneClass: 'text-slate-600 dark:text-slate-400 bg-slate-500/10 border-slate-500/20',
      };
  }
}

export function PremiumAccountSection({ status, onStatusUpdated }: PremiumAccountSectionProps) {
  const sub = status.subscription;
  const workspace = status.workspace;

  const [portalLoading, setPortalLoading] = useState(false);
  const [refreshLoading, setRefreshLoading] = useState(false);
  const [memberEmail, setMemberEmail] = useState('');
  const [memberBusy, setMemberBusy] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  if (!sub) return null;

  const isOwner = workspace?.userRole === 'owner';
  const statusBadge = getStatusDisplay(status);
  const planTitle = sub.billingPlan === 'annual' ? 'Annual Premium' : 'Monthly Premium';
  const billingFreq = sub.billingPlan === 'annual' ? '₹999 / year' : '₹99 / month';

  const handleOpenPortal = async () => {
    setFeedbackError(null);
    setPortalLoading(true);
    try {
      const { portalUrl } = await premiumService.createCustomerPortalSession();
      window.location.assign(portalUrl);
    } catch (err: any) {
      setFeedbackError(err?.message || 'Unable to open Dodo billing portal.');
    } finally {
      setPortalLoading(false);
    }
  };

  const handleRefresh = async () => {
    setFeedbackError(null);
    setRefreshLoading(true);
    try {
      await onStatusUpdated();
    } finally {
      setRefreshLoading(false);
    }
  };

  const handleAddMember = async () => {
    const cleaned = memberEmail.trim().toLowerCase();
    if (!cleaned || memberBusy) return;
    setFeedbackError(null);
    setMemberBusy(true);
    try {
      await premiumService.addWorkspaceMember(cleaned);
      setMemberEmail('');
      await onStatusUpdated();
    } catch (err: any) {
      setFeedbackError(err?.message || 'Failed to invite team member.');
    } finally {
      setMemberBusy(false);
    }
  };

  const handleRemoveMember = async (member: WorkspaceMemberRecord) => {
    if (memberBusy || member.role === 'owner') return;
    setFeedbackError(null);
    setMemberBusy(true);
    try {
      await premiumService.removeWorkspaceMember(member.id);
      await onStatusUpdated();
    } catch (err: any) {
      setFeedbackError(err?.message || 'Failed to remove workspace member.');
    } finally {
      setMemberBusy(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-2">
          <CreditCard className="h-4 w-4" /> Promise Verse Premium
        </h3>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshLoading}
          className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 dark:text-brand-400 hover:underline cursor-pointer"
        >
          <RefreshCw className={`h-3 w-3 ${refreshLoading ? 'animate-spin' : ''}`} />
          <span>Sync</span>
        </button>
      </div>

      <div className="rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5">
            <p className="text-base font-bold text-slate-900 dark:text-white">{planTitle}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {billingFreq} · {isOwner ? 'Workspace Owner' : 'Shared Church Team Member'}
            </p>
          </div>
          <span
            className={`text-xs font-semibold px-2.5 py-1 rounded-lg border ${statusBadge.toneClass}`}
          >
            {statusBadge.label}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
          <div>
            <span className="text-slate-500 dark:text-slate-400 block">
              {status.entitlement.isCancelledButActive || sub.status === 'cancelled' || sub.status === 'expired'
                ? 'Access End Date'
                : 'Next Renewal Date'}
            </span>
            <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
              {formatDateLabel(status.entitlement.effectivePeriodEnd || sub.currentPeriodEnd)}
            </span>
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400 block">Cancellation Status</span>
            <span className="font-semibold text-slate-900 dark:text-white">
              {sub.cancelledAt || sub.cancelAtNextBillingDate
                ? `Cancelled${sub.cancelledAt ? ` (${formatDateLabel(sub.cancelledAt)})` : ' at period end'}`
                : 'Auto-renews'}
            </span>
          </div>
        </div>

        {feedbackError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {feedbackError}
          </div>
        )}

        {isOwner && sub.dodoCustomerId && (
          <Button
            type="button"
            variant="outline"
            onClick={handleOpenPortal}
            disabled={portalLoading}
            className="w-full justify-center gap-2 h-10 rounded-xl border-slate-300 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 text-xs font-semibold cursor-pointer"
          >
            {portalLoading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Opening Billing Portal...</span>
              </>
            ) : (
              <>
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Manage Subscription, Invoices &amp; Cancellation</span>
              </>
            )}
          </Button>
        )}
      </div>

      {/* Church Workspace Sharing (Owner only when entitled) */}
      {isOwner && status.hasAccess && (
        <div className="rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-brand-600 dark:text-brand-400" />
              <span className="text-sm font-semibold text-slate-900 dark:text-white">
                Church Workspace Access
              </span>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">
              {status.members.length} / 25
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Invite your church media team by their Google sign-in email to share Promise Verse Premium uploads and projection.
          </p>

          <div className="flex gap-2">
            <Input
              type="email"
              placeholder="media@yourchurch.org"
              value={memberEmail}
              onChange={(e) => setMemberEmail(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddMember();
                }
              }}
              className="rounded-xl text-xs dark:bg-slate-950 dark:border-slate-800 dark:text-white"
            />
            <Button
              type="button"
              onClick={handleAddMember}
              disabled={memberBusy || !memberEmail.trim()}
              className="bg-brand-600 hover:bg-brand-700 text-white rounded-xl px-3.5 shrink-0 cursor-pointer"
            >
              {memberBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            </Button>
          </div>

          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {status.members.map((member) => (
              <div
                key={member.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-medium text-slate-900 dark:text-white truncate block">
                    {member.email}
                  </span>
                  <span className="text-[11px] text-slate-500 capitalize">{member.role}</span>
                </div>
                {member.role !== 'owner' && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={memberBusy}
                    onClick={() => handleRemoveMember(member)}
                    aria-label={`Remove ${member.email}`}
                    className="h-7 w-7 text-slate-400 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
