import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { premiumService } from '../services/premiumService';

type PaymentStatus = 'verifying' | 'active' | 'pending' | 'error';

interface PremiumReturnProps {
  onGoPromiseVerse?: () => void;
  onGoHome?: () => void;
}

export default function PremiumReturn({
  onGoPromiseVerse,
  onGoHome,
}: PremiumReturnProps) {
  const [status, setStatus] = useState<PaymentStatus>('verifying');
  const [checking, setChecking] = useState(false);

  const checkEntitlement = async (): Promise<boolean> => {
    try {
      const res = await premiumService.getPremiumStatus();
      if (res.hasAccess) {
        setStatus('active');
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  useEffect(() => {
    let cancelled = false;
    let attempts = 0;

    const runPoll = async () => {
      const unlocked = await checkEntitlement();
      if (cancelled || unlocked) return;

      const interval = window.setInterval(async () => {
        attempts += 1;
        const ok = await checkEntitlement();
        if (ok || cancelled) {
          window.clearInterval(interval);
          return;
        }
        if (attempts >= 5) {
          window.clearInterval(interval);
          if (!cancelled) setStatus('pending');
        }
      }, 2500);

      return interval;
    };

    let intervalId: number | undefined;
    runPoll().then((id) => {
      intervalId = id;
    });

    return () => {
      cancelled = true;
      if (intervalId !== undefined) {
        window.clearInterval(intervalId);
      }
    };
  }, []);

  const handleManualRefresh = async () => {
    setChecking(true);
    try {
      const unlocked = await checkEntitlement();
      if (!unlocked) {
        setStatus('pending');
      }
    } finally {
      setChecking(false);
    }
  };

  const goPromiseVerse = () => {
    if (onGoPromiseVerse) {
      onGoPromiseVerse();
      return;
    }
    window.location.href = '/?tab=promiseVerse&checkout=return';
  };

  const goHome = () => {
    if (onGoHome) {
      onGoHome();
      return;
    }
    window.location.href = '/';
  };

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-slate-900 p-8 text-center shadow-2xl">
        <div className="mb-6">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-400/10 text-amber-400">
            <ShieldCheck className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-white">
            Tamil Worship Lyrics
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Promise Verse Premium
          </p>
        </div>

        {status === 'verifying' && (
          <>
            <Loader2 className="mx-auto mb-5 h-10 w-10 animate-spin text-amber-400" />
            <h2 className="text-xl font-semibold text-white">
              Confirming your payment
            </h2>
            <p className="mt-3 text-sm leading-6 text-slate-400">
              We are verifying your subscription confirmation with our payment provider. Please wait a moment.
            </p>
          </>
        )}

        {status === 'active' && (
          <>
            <CheckCircle2 className="mx-auto mb-5 h-11 w-11 text-emerald-400" />
            <h2 className="text-xl font-semibold text-white">
              Promise Verse Premium Active
            </h2>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              Your subscription is verified. You can now upload, organize, and project Promise Verse slideshows for your church.
            </p>
          </>
        )}

        {status === 'pending' && (
          <>
            <div className="mx-auto mb-5 flex h-11 w-11 items-center justify-center rounded-full bg-amber-400/10 text-amber-300">
              <RefreshCw className="h-6 w-6" />
            </div>
            <h2 className="text-xl font-semibold text-white">
              Waiting for webhook confirmation
            </h2>
            <p className="mt-3 text-sm leading-6 text-slate-400">
              Your checkout has been submitted. Premium access activates automatically once the signed payment confirmation arrives.
            </p>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={checking}
              className="mt-4 inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-white/5 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? 'Checking...' : 'Check Verification Status'}</span>
            </button>
          </>
        )}

        {status === 'error' && (
          <>
            <h2 className="text-xl font-semibold text-white">
              Unable to confirm right now
            </h2>
            <p className="mt-3 text-sm leading-6 text-slate-400">
              Please open the Promise Verse tab or check your account again shortly.
            </p>
          </>
        )}

        <div className="mt-8 space-y-2.5">
          <button
            type="button"
            onClick={goPromiseVerse}
            className="w-full rounded-xl bg-amber-400 px-6 py-3 font-semibold text-slate-950 transition hover:bg-amber-300 cursor-pointer"
          >
            {status === 'active' ? 'Open Promise Verse Studio' : 'Continue to Promise Verse'}
          </button>
          <button
            type="button"
            onClick={goHome}
            className="w-full rounded-xl border border-white/10 px-6 py-2.5 text-sm font-medium text-slate-300 transition hover:bg-white/5 cursor-pointer"
          >
            Return to Tamil Worship Lyrics
          </button>
        </div>
      </div>
    </div>
  );
}
