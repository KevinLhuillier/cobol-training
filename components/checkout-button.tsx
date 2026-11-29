import Link from "next/link";
import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import type { OfferKind } from "@/utils/offers";

interface CheckoutButtonProps {
    className?: string;
    children?: React.ReactNode;
    offerKind?: OfferKind;
    promoCode?: string;
}

/**
 * Mène au paiement de l'offre, sur la page de checkout intégré /dashboard/checkout (contrairement à
 * SubscribeButton, qui redirige vers la page de présentation des offres /dashboard/subscribe).
 */
export function CheckoutButton({ className, children, offerKind = "SUBSCRIPTION", promoCode }: CheckoutButtonProps) {
    const params = new URLSearchParams({ offer: offerKind });
    if (promoCode) params.set("promo", promoCode);

    return (
        <Link
            href={`/dashboard/checkout?${params.toString()}`}
            className={cn(
                "inline-flex items-center bg-ui-ink hover:bg-ui-ink-hover text-white rounded-lg h-11 px-5 text-sm font-medium transition-colors",
                className
            )}
        >
            <Sparkles className="mr-2 h-4 w-4" />
            {children || "Upgrade"}
        </Link>
    );
}
