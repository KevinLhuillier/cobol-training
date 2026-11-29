"use client";

import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getPaddleClient } from "@/lib/paddle-client";
import { createCheckout } from "@/app/actions/billing";
import type { OfferKind } from "@/utils/offers";

interface CheckoutButtonProps {
    className?: string;
    children?: React.ReactNode;
    offerKind?: OfferKind;
    promoCode?: string;
}

/**
 * Ouvre réellement le checkout Paddle en overlay (contrairement à SubscribeButton, qui se contente
 * de rediriger vers la page de présentation de l'offre /dashboard/subscribe). Paddle détecte le
 * pays du client, applique le prix local éventuel et calcule la taxe du pays.
 */
export function CheckoutButton({ className, children, offerKind = "SUBSCRIPTION", promoCode }: CheckoutButtonProps) {
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const onClick = async () => {
        setIsLoading(true);
        setError(null);
        try {
            const [params, paddle] = await Promise.all([createCheckout(offerKind, promoCode), getPaddleClient()]);
            if (!paddle) throw new Error("The payment page couldn't be loaded. Please try again.");

            paddle.Checkout.open({
                items: [{ priceId: params.priceId, quantity: 1 }],
                customer: { id: params.customerId },
                customData: params.customData,
                ...(params.discountCode ? { discountCode: params.discountCode } : {}),
                settings: {
                    displayMode: "overlay",
                    allowLogout: false,
                    successUrl: `${window.location.origin}/dashboard?subscribed=true`,
                },
            });
        } catch (err) {
            setError(err instanceof Error ? err.message : "Something went wrong.");
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="flex flex-col items-center gap-2">
            <Button
                onClick={onClick}
                disabled={isLoading}
                className={cn("bg-ui-ink hover:bg-ui-ink-hover text-white rounded-lg h-11 px-5 cursor-pointer disabled:cursor-not-allowed", className)}
            >
                {isLoading ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                    <Sparkles className="mr-2 h-4 w-4" />
                )}
                {children || "Upgrade"}
            </Button>
            {error && <p className="text-xs text-red-500 font-medium text-center max-w-[280px]">{error}</p>}
        </div>
    );
}
