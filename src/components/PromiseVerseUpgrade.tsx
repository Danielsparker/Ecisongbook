import { useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Loader2,
  LogIn,
  MonitorPlay,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  PROMISE_VERSE_PRODUCT_DESCRIPTION,
  type BillingPlan,
  type PremiumStatusResponse,
} from '../lib/premiumLifecycle';
import { getDefaultClientPlans, premiumService } from '../services/premiumService';

interface PromiseVerseUpgradeProps {
  user: any;
  status: PremiumStatusResponse | null;
  checkoutReturnNotice?: boolean;
  onLogin: () => Promise<void> | void;
  onRefreshStatus: () => Promise<void>;
  onOpenManageAccount?: () => void;
}

const INCLUDED_FEATURES = [
  'Multiple promise verse image uploads in one batch',
  'Persistent church & personal Promise Verse gallery',
  'Custom gallery organization & slide reordering',
  'High-resolution preview before projecting live',
  'Full-screen slideshow with Next & Previous slide navigation',
  'External TV, projector & multi-screen live compatibility',
  'Shared Promise Verse access across invited church team emails',
];

export function PromiseVerseUpgrade({
  user,
  status,
  checkoutReturnNotice = false,
  onLogin,
  onRefreshStatus,
  onOpenManageAccount,
}: PromiseVerseUpgradeProps) {
  const [subscribingPlan, setSubscribingPlan] = useState<BillingPlan | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [errorState, setErrorState] = useState<{ plan?: BillingPlan; message: string } | null>(null);
  const [pendingCheckout, setPendingCheckout] = useState<{ plan: BillingPlan; url: string } | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);

  const plans = status?.plans || getDefaultClientPlans();
  const subStatus = status?.entitlement?.status || 'none';
  const isPending = subStatus === 'pending' || checkoutReturnNotice;

  const isEmbeddedIframe = () => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  };

  const handleSubscribe = async (plan: BillingPlan) => {
    setErrorState(null);
    setPendingCheckout(null);

    if (!user) {
      try {
        await onLogin();
      } catch (err: any) {
        setErrorState({
          plan,
          message: err?.message || 'Sign-in was cancelled or blocked. Please allow popups and sign in to subscribe.',
        });
        return;
      }
    }

    try {
      setSubscribingPlan(plan);
      const session = await premiumService.createCheckoutSession(plan);
      if (session.checkoutUrl) {
        if (isEmbeddedIframe()) {
          // Hosted checkouts block iframe embedding (X-Frame-Options: DENY).
          // Expose a direct new-tab link and attempt top-level navigation if permitted.
          setPendingCheckout({ plan, url: session.checkoutUrl });
          try {
            window.top?.location.assign(session.checkoutUrl);
          } catch {
            // Sandboxed cross-origin iframe blocks window.top navigation; user can click the direct link shown.
          }
          setSubscribingPlan(null);
        } else {
          window.location.assign(session.checkoutUrl);
        }
      } else {
        setErrorState({ plan, message: 'Checkout URL was not returned. Please try again.' });
        setSubscribingPlan(null);
      }
    } catch (err: any) {
      setErrorState({
        plan,
        message: err?.message || 'Unable to launch checkout right now.',
      });
      setSubscribingPlan(null);
      requestAnimationFrame(() => {
        errorBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setErrorState(null);
    try {
      await onRefreshStatus();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="w-full max-w-5xl mx-auto py-4 space-y-8 font-sans">
      {/* Header / Value Summary */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-6 sm:p-10 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              <Sparkles className="h-4 w-4" />
              <span>Promise Verse Premium</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
              Unlock Promise Verse Premium
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
              {PROMISE_VERSE_PRODUCT_DESCRIPTION}
            </p>
          </div>

          <div className="shrink-0 flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end gap-3">
            {status?.subscription && onOpenManageAccount && (
              <Button
                type="button"
                variant="outline"
                onClick={onOpenManageAccount}
                className="rounded-xl border-slate-300 dark:border-slate-700 text-xs font-semibold h-10 px-4 cursor-pointer whitespace-nowrap"
              >
                View Billing Status
              </Button>
            )}
            <div className="text-xs text-slate-500 dark:text-slate-400 lg:text-right">
              Tamil worship songbook &amp; live lyric presentation stay free.
            </div>
          </div>
        </div>

        {/* Status / Verification Banner when returning from checkout or expired/on-hold */}
        {isPending && (
          <div className="mt-6 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                Verifying your payment confirmation
              </p>
              <p className="text-xs text-amber-800/80 dark:text-amber-300/80">
                Premium access activates automatically as soon as your verified payment webhook is confirmed.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleRefresh}
              disabled={refreshing}
              className="rounded-xl border-amber-500/40 bg-white/80 dark:bg-slate-900 text-amber-900 dark:text-amber-200 gap-1.5 h-9 px-3.5 shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh Status</span>
            </Button>
          </div>
        )}

        {(subStatus === 'on_hold' || subStatus === 'failed' || subStatus === 'expired' || subStatus === 'refunded' || (subStatus === 'cancelled' && !status?.hasAccess)) && (
          <div className="mt-6 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-rose-800 dark:text-rose-200">
                {subStatus === 'refunded'
                  ? 'Subscription refunded'
                  : subStatus === 'on_hold'
                    ? 'Subscription renewal on hold'
                    : subStatus === 'failed'
                      ? 'Last payment did not succeed'
                      : 'Your Promise Verse Premium access has ended'}
              </p>
              <p className="text-xs text-rose-700/80 dark:text-rose-300/80">
                Choose a plan below or update your billing details to restore Promise Verse uploads and projection.
              </p>
            </div>
            {onOpenManageAccount && status?.subscription?.dodoCustomerId && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onOpenManageAccount}
                className="rounded-xl border-rose-500/40 text-rose-800 dark:text-rose-200 h-9 px-3.5 shrink-0 cursor-pointer"
              >
                Manage Billing
              </Button>
            )}
          </div>
        )}

        {errorState && (
          <div
            ref={errorBannerRef}
            role="alert"
            className="mt-6 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300"
          >
            {errorState.message}
          </div>
        )}

        {/* Pricing Cards: Monthly ₹99 & Annual ₹999 */}
        <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          {/* Monthly Plan */}
          <div className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  {plans.monthly.name}
                </h3>
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {plans.monthly.intervalLabel}
                </span>
              </div>

              <div className="flex items-baseline gap-1.5 tabular-nums">
                <span className="text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
                  ₹{plans.monthly.priceInr.toLocaleString('en-IN')}
                </span>
                <span className="text-sm text-slate-500 dark:text-slate-400">
                  {plans.monthly.billingCycleShort}
                </span>
              </div>

              <p className="text-sm text-slate-600 dark:text-slate-400">
                {plans.monthly.description}
              </p>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                {INCLUDED_FEATURES.map((feat) => (
                  <div key={feat} className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                    <Check className="h-4 w-4 text-brand-600 dark:text-brand-400 shrink-0 mt-0.5" />
                    <span>{feat}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-6 pt-4 space-y-3">
              {pendingCheckout?.plan === 'monthly' ? (
                <a
                  href={pendingCheckout.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full h-11 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold flex items-center justify-center gap-2 text-sm shadow-sm"
                >
                  <span>Continue to Dodo Checkout</span>
                  <ExternalLink className="h-4 w-4" />
                </a>
              ) : (
                <Button
                  type="button"
                  onClick={() => handleSubscribe('monthly')}
                  disabled={subscribingPlan !== null}
                  variant="outline"
                  className="w-full h-11 rounded-xl border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-slate-900 dark:text-white font-semibold gap-2 cursor-pointer"
                >
                  {subscribingPlan === 'monthly' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Redirecting to Checkout...</span>
                    </>
                  ) : !user ? (
                    <>
                      <LogIn className="h-4 w-4" />
                      <span>Sign In to Subscribe Monthly</span>
                    </>
                  ) : (
                    <span>Subscribe Monthly</span>
                  )}
                </Button>
              )}
              {errorState?.plan === 'monthly' && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {errorState.message}
                </p>
              )}
            </div>
          </div>

          {/* Annual Plan (Best Value) */}
          <div className="flex flex-col justify-between rounded-2xl border-2 border-brand-600 dark:border-brand-500 bg-white dark:bg-slate-900 p-6 shadow-md">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  {plans.annual.name}
                </h3>
                <span className="text-xs font-semibold text-brand-700 dark:text-brand-300 bg-brand-500/10 border border-brand-500/20 rounded-md px-2.5 py-0.5 whitespace-nowrap">
                  {plans.annual.badgeText || 'Best Value'}
                </span>
              </div>

              <div className="space-y-1">
                <div className="flex items-baseline gap-2 tabular-nums">
                  <span className="text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
                    ₹{plans.annual.priceInr.toLocaleString('en-IN')}
                  </span>
                  <span className="text-sm text-slate-500 dark:text-slate-400">
                    {plans.annual.billingCycleShort}
                  </span>
                  {plans.annual.regularAnnualInr && (
                    <span className="text-sm text-slate-400 line-through">
                      ₹{plans.annual.regularAnnualInr.toLocaleString('en-IN')}
                    </span>
                  )}
                </div>
                {plans.annual.savingsText && (
                  <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {plans.annual.savingsText}
                  </p>
                )}
              </div>

              <p className="text-sm text-slate-600 dark:text-slate-400">
                {plans.annual.description}
              </p>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                {INCLUDED_FEATURES.map((feat) => (
                  <div key={feat} className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-200">
                    <Check className="h-4 w-4 text-brand-600 dark:text-brand-400 shrink-0 mt-0.5" />
                    <span>{feat}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-6 pt-4 space-y-3">
              {pendingCheckout?.plan === 'annual' ? (
                <a
                  href={pendingCheckout.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full h-11 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold flex items-center justify-center gap-2 text-sm shadow-sm"
                >
                  <span>Continue to Dodo Checkout</span>
                  <ExternalLink className="h-4 w-4" />
                </a>
              ) : (
                <Button
                  type="button"
                  onClick={() => handleSubscribe('annual')}
                  disabled={subscribingPlan !== null}
                  className="w-full h-11 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold gap-2 shadow-sm cursor-pointer"
                >
                  {subscribingPlan === 'annual' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Redirecting to Checkout...</span>
                    </>
                  ) : !user ? (
                    <>
                      <LogIn className="h-4 w-4" />
                      <span>Sign In to Subscribe Annually</span>
                    </>
                  ) : (
                    <span>Subscribe Annually</span>
                  )}
                </Button>
              )}
              {errorState?.plan === 'annual' && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {errorState.message}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Feature Summary Row */}
        <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex items-start gap-2.5">
            <ImageIcon className="h-4 w-4 text-brand-600 dark:text-brand-400 shrink-0 mt-0.5" />
            <span>Batch multi-image upload &amp; persistent storage</span>
          </div>
          <div className="flex items-start gap-2.5">
            <Layers className="h-4 w-4 text-brand-600 dark:text-brand-400 shrink-0 mt-0.5" />
            <span>Drag or step reorder gallery slides cleanly</span>
          </div>
          <div className="flex items-start gap-2.5">
            <MonitorPlay className="h-4 w-4 text-brand-600 dark:text-brand-400 shrink-0 mt-0.5" />
            <span>Next / Previous slideshow projection on church TVs</span>
          </div>
          <div className="flex items-start gap-2.5">
            <Users className="h-4 w-4 text-brand-600 dark:text-brand-400 shrink-0 mt-0.5" />
            <span>Shared access for your authorized church team</span>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between flex-wrap gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            Secure hosted billing via Dodo Payments · Cancel anytime from Account Settings
          </span>
          <span>Both plans include the exact same Promise Verse Premium capabilities.</span>
        </div>
      </div>
    </div>
  );
}
