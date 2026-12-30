import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Link } from "wouter";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { track } from "@/lib/analytics";

type ConfirmState = "idle" | "confirming" | "done" | "pending";

export default function CheckoutSuccess() {
  const [state, setState] = useState<ConfirmState>("idle");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // Paddle appends the transaction id as ?_ptxn=… on the return URL.
    const txnId = params.get("_ptxn") || params.get("transaction_id");
    if (!txnId) return;

    let cancelled = false;
    setState("confirming");

    // The transaction may not be fully finalized the instant Paddle redirects,
    // so retry a few times before falling back to "the webhook will handle it".
    const confirm = async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const r = await fetch("/api/billing/checkout/confirm", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ transactionId: txnId }),
          });
          if (cancelled) return;
          if (r.ok) {
            const data = (await r.json()) as { provisioned?: boolean };
            if (data.provisioned) {
              setState("done");
              track("start_trial", { transaction_id: txnId, plan: params.get("plan") || undefined });
              return;
            }
          }
        } catch {
          /* transient — retry */
        }
        if (cancelled) return;
        await new Promise((res) => setTimeout(res, 2500));
        if (cancelled) return;
      }
      if (!cancelled) setState("pending");
    };

    confirm();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#F8F7F4] flex items-center justify-center pt-16 pb-24 px-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="max-w-lg w-full bg-white/70 backdrop-blur border border-[#B8892F]/20 rounded-3xl shadow-sm p-10 text-center"
      >
        <div className="flex justify-center mb-6">
          <div className="w-16 h-16 rounded-full bg-[#B8892F]/10 flex items-center justify-center">
            <CheckCircle2 className="w-9 h-9 text-[#B8892F]" />
          </div>
        </div>

        <h1 className="text-3xl font-bold font-serif mb-3">{state === "done" ? "Your trial has started!" : "Thank you!"}</h1>
        <p className="text-muted-foreground mb-6">
          {state === "idle"
            ? "If you have just finished checkout, check your inbox for a confirmation from Paddle and a setup email from us."
            : "Check your inbox: you'll receive a confirmation from Paddle and a setup email from us shortly."}
        </p>

        {state === "confirming" && (
          <div className="flex items-center justify-center gap-2 text-sm text-[#B8892F] mb-6">
            <Loader2 className="w-4 h-4 animate-spin" />
            Setting up your workspace…
          </div>
        )}
        {state === "pending" && (
          <div className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2 mb-6">
            We're still confirming your checkout with Paddle. If no setup email arrives within
            15 minutes, write to us and we'll sort it out.
          </div>
        )}
        {state === "done" && (
          <div className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2 mb-6">
            Your workspace is ready. Check your email for the setup link.
          </div>
        )}

        <div className="bg-[#B8892F]/8 border border-[#B8892F]/20 rounded-2xl p-4 text-sm text-left space-y-2 mb-8">
          <p className="font-semibold text-foreground">What's next?</p>
          <ol className="list-decimal list-inside space-y-1 text-muted-foreground">
            <li>Check your email for a workspace setup link.</li>
            <li>Log in to your new OmniCore dashboard.</li>
            <li>Add your team, configure your brand, and go live.</li>
            <li>After 14 days, billing starts automatically at your plan rate.</li>
          </ol>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <a href="/dashboard/">
            <Button className="rounded-full px-8 bg-[#B8892F] hover:bg-[#9A7426] text-white font-semibold w-full sm:w-auto">
              Go to Dashboard
            </Button>
          </a>
          <Link href="/help">
            <Button variant="outline" className="rounded-full px-8 border-[#B8892F]/40 text-[#B8892F] hover:bg-[#B8892F]/10 w-full sm:w-auto">
              Read Help Docs
            </Button>
          </Link>
        </div>

        <p className="text-xs text-muted-foreground mt-8">
          Questions? Email us at{" "}
          <a href="mailto:malikrayad110@gmail.com" className="text-[#B8892F] hover:underline">
            malikrayad110@gmail.com
          </a>
        </p>
      </motion.div>
    </div>
  );
}
