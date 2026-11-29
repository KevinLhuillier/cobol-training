"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import type { CheckoutEventsData } from "@paddle/paddle-js";
import { getPaddleClient, subscribeToPaddleEvents } from "@/lib/paddle-client";
import { createCheckout } from "@/app/actions/billing";
import type { OfferKind } from "@/utils/offers";

// Classe du conteneur dans lequel Paddle.js insère son iframe (settings.frameTarget).
const FRAME_TARGET = "paddle-checkout-frame";

// Événements qui transportent l'état à jour de la transaction (totaux, taxe, remise, devise).
const DATA_EVENTS = new Set([
    "checkout.loaded",
    "checkout.updated",
    "checkout.items.updated",
    "checkout.customer.updated",
    "checkout.discount.applied",
    "checkout.discount.removed",
]);

interface InlineCheckoutProps {
    offerKind: OfferKind;
    promoCode?: string;
    /** Présentation de l'offre (titre, avantages), rendue côté serveur au-dessus des totaux. */
    summary: React.ReactNode;
}

function formatMoney(amount: number, currency: string): string {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
}

/**
 * Checkout Paddle intégré à la page (mode inline) : le formulaire de paiement est l'iframe Paddle,
 * stylée depuis Paddle > Checkout > Checkout configuration > Styling ; le récapitulatif autour est
 * le nôtre. En mode inline, Paddle n'affiche ni les articles ni les totaux : on les lit dans les
 * événements Paddle.js (montants en unités majeures, dans la devise du client, taxes comprises).
 *
 * Les paramètres viennent de createCheckout (serveur) comme pour l'ancien overlay : le webhook
 * identifie toujours l'acheteur par son client Paddle, jamais par ce que transmet le navigateur.
 */
export function InlineCheckout({ offerKind, promoCode, summary }: InlineCheckoutProps) {
    const [status, setStatus] = useState<"loading" | "ready" | "completed" | "error">("loading");
    const [error, setError] = useState<string | null>(null);
    const [checkout, setCheckout] = useState<CheckoutEventsData | null>(null);

    useEffect(() => {
        let cancelled = false;

        const unsubscribe = subscribeToPaddleEvents((event) => {
            if (cancelled || !event.name) return;
            if (event.data && DATA_EVENTS.has(event.name)) {
                setCheckout(event.data);
                setStatus((current) => (current === "loading" ? "ready" : current));
            } else if (event.name === "checkout.completed") {
                // Paddle redirige ensuite vers successUrl ; le webhook active l'accès.
                setStatus("completed");
            } else if (event.name === "checkout.error") {
                console.error("Paddle checkout error:", event);
                setError("The payment form couldn't be loaded. Please refresh the page or try again later.");
                setStatus("error");
            }
        });

        (async () => {
            try {
                const [params, paddle] = await Promise.all([createCheckout(offerKind, promoCode), getPaddleClient()]);
                if (cancelled) return;
                if (!paddle) throw new Error("The payment form couldn't be loaded. If you use an ad blocker, please disable it for this page.");

                paddle.Checkout.open({
                    items: [{ priceId: params.priceId, quantity: 1 }],
                    customer: { id: params.customerId },
                    customData: params.customData,
                    ...(params.discountCode ? { discountCode: params.discountCode } : {}),
                    settings: {
                        displayMode: "inline",
                        variant: "one-page",
                        theme: "light",
                        frameTarget: FRAME_TARGET,
                        frameInitialHeight: 450,
                        frameStyle: "width: 100%; min-width: 312px; background-color: transparent; border: none;",
                        allowLogout: false,
                        successUrl: `${window.location.origin}/dashboard?subscribed=true`,
                    },
                });
            } catch (err) {
                if (cancelled) return;
                console.error("Inline checkout error:", err);
                setError(err instanceof Error ? err.message : "Something went wrong while preparing your checkout.");
                setStatus("error");
            }
        })();

        return () => {
            cancelled = true;
            unsubscribe();
            // Quitter la page (ou le double montage du mode strict en dev) ne doit pas laisser
            // d'iframe Paddle orpheline.
            getPaddleClient().then((paddle) => paddle?.Checkout.close());
        };
    }, [offerKind, promoCode]);

    const currency = checkout?.currency_code;
    const totals = checkout?.totals;
    const recurring = checkout?.recurring_totals;
    const isRecurring = offerKind !== "LIFETIME";

    return (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] items-start">
            {/* FORMULAIRE DE PAIEMENT (iframe Paddle) */}
            <section aria-label="Payment" className="relative bg-white rounded-xl border border-ui-line p-4 sm:p-6 min-h-[480px] order-last lg:order-first">
                {status === "loading" && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-ui-muted">
                        <Loader2 className="h-6 w-6 animate-spin" />
                        <p className="text-sm">Loading secure payment form…</p>
                    </div>
                )}
                {status === "error" && error && (
                    <div className="flex items-start gap-2 p-4 rounded-lg bg-red-50 text-red-700 text-sm font-medium border border-red-100">
                        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                        {error}
                    </div>
                )}
                {status === "completed" && (
                    <div className="flex items-center gap-2 p-4 mb-4 rounded-lg bg-emerald-50 text-emerald-800 text-sm font-semibold">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        Payment successful — redirecting to your dashboard…
                    </div>
                )}
                <div className={FRAME_TARGET} />
            </section>

            {/* RÉCAPITULATIF */}
            <aside aria-label="Order summary" className="bg-white rounded-xl border border-ui-line p-6 flex flex-col gap-5 lg:sticky lg:top-6">
                {summary}

                <dl className="border-t border-ui-line pt-4 space-y-2 text-sm">
                    {totals && currency ? (
                        <>
                            <div className="flex justify-between text-slate-600">
                                <dt>Subtotal</dt>
                                <dd>{formatMoney(totals.subtotal, currency)}</dd>
                            </div>
                            {totals.discount > 0 && (
                                <div className="flex justify-between text-emerald-700">
                                    <dt>Discount{checkout?.discount?.code ? ` (${checkout.discount.code})` : ""}</dt>
                                    <dd>−{formatMoney(totals.discount, currency)}</dd>
                                </div>
                            )}
                            <div className="flex justify-between text-slate-600">
                                <dt>Tax</dt>
                                <dd>{formatMoney(totals.tax, currency)}</dd>
                            </div>
                            <div className="flex justify-between pt-2 border-t border-ui-line text-base font-bold text-slate-900">
                                <dt>{isRecurring ? "Due today" : "Total"}</dt>
                                <dd>{formatMoney(totals.total, currency)}</dd>
                            </div>
                            {isRecurring && recurring && (
                                <p className="text-xs text-ui-muted">
                                    Then {formatMoney(recurring.total, currency)} per month. Cancel anytime from Settings.
                                </p>
                            )}
                        </>
                    ) : status === "error" ? null : (
                        <div className="space-y-2.5" aria-hidden="true">
                            {[0, 1, 2].map((i) => (
                                <div key={i} className="h-4 rounded bg-slate-100 animate-pulse" />
                            ))}
                        </div>
                    )}
                </dl>

                <p className="text-xs text-ui-muted">
                    Secure checkout by Paddle, our reseller. Taxes are calculated for your country.
                </p>
            </aside>
        </div>
    );
}
