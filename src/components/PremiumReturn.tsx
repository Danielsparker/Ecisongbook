
import { useEffect, useState } from "react";

type PaymentStatus = "verifying" | "pending" | "error";

export default function PremiumReturn() {
  const [status, setStatus] = useState<PaymentStatus>("verifying");

  useEffect(() => {
    // Give the Dodo webhook a little time to process the payment.
    const timer = setTimeout(() => {
      setStatus("pending");
    }, 3000);

    return () => clearTimeout(timer);
  }, []);

  const goHome = () => {
    window.location.href = "/";
  };

  return (
    <div className="min-h-screen bg-[#0b1020] flex items-center justify-center px-4">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#151c30] p-8 text-center shadow-2xl">

        {/* Logo / Brand */}
        <div className="mb-6">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-400/10 text-3xl">
            ✨
          </div>

          <h1 className="mt-4 text-xl font-bold text-white">
            Tamil Worship Lyrics
          </h1>
        </div>

        {/* Verification state */}
        {status === "verifying" && (
          <>
            <div className="mx-auto mb-5 h-10 w-10 animate-spin rounded-full border-4 border-white/20 border-t-amber-400" />

            <h2 className="text-xl font-semibold text-white">
              Confirming your payment
            </h2>

            <p className="mt-3 text-sm leading-6 text-gray-400">
              We're waiting for payment confirmation. Please don't close this
              page.
            </p>
          </>
        )}

        {/* Waiting for webhook */}
        {status === "pending" && (
          <>
            <div className="mb-5 text-4xl">🙏</div>

            <h2 className="text-xl font-semibold text-white">
              Thank you!
            </h2>

            <p className="mt-3 text-sm leading-6 text-gray-400">
              Your checkout has been submitted. We're waiting for secure
              confirmation from our payment provider.
            </p>

            <p className="mt-3 text-sm text-amber-300">
              Premium access will activate once your payment is verified.
            </p>
          </>
        )}

        {/* Error state */}
        {status === "error" && (
          <>
            <div className="mb-5 text-4xl">⚠️</div>

            <h2 className="text-xl font-semibold text-white">
              Something went wrong
            </h2>

            <p className="mt-3 text-sm text-gray-400">
              We couldn't confirm your payment right now. Please check your
              account again shortly.
            </p>
          </>
        )}

        <button
          onClick={goHome}
          className="mt-8 w-full rounded-xl bg-amber-400 px-6 py-3 font-semibold text-gray-950 transition hover:bg-amber-300"
        >
          Return to Tamil Worship Lyrics
        </button>

        <p className="mt-5 text-xs text-gray-500">
          Need help? Contact our support team.
        </p>
      </div>
    </div>
  );
}
