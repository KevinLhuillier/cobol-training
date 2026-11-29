import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, CheckCircle2, Tag } from "lucide-react";
import { createClient } from "@/utils/supabase/server";
import { InlineCheckout } from "@/components/inline-checkout";
import { DEFAULT_SUBSCRIPTION_OFFER, getPurchasableOffers, type OfferKind, type OfferRow } from "@/utils/offers";
import { getEffectiveStatus } from "@/utils/subscription";
import { isPaddleTrialDiscountCode } from "@/utils/paddle-trial-discount";

export const metadata = { title: "Checkout" };

const OFFER_KINDS: OfferKind[] = ["SUBSCRIPTION", "LIFETIME", "LIFETIME_ADDON"];

const EYEBROW: Record<OfferKind, string> = {
    SUBSCRIPTION: "Monthly",
    LIFETIME: "Lifetime",
    LIFETIME_ADDON: "Special rate for lifetime members",
};

/**
 * Paiement d'une offre dans le site (checkout Paddle intégré) : /dashboard/checkout?offer=LIFETIME.
 * Une offre absente, non configurée ou non proposée à ce statut renvoie vers la page des offres ;
 * createCheckout revérifie de toute façon l'éligibilité côté serveur.
 */
export default async function CheckoutPage({
    searchParams,
}: {
    searchParams: Promise<{ offer?: string; promo?: string }>;
}) {
    const { offer: offerParam, promo: promoCode } = await searchParams;
    const offerKind = OFFER_KINDS.find((kind) => kind === offerParam);
    if (!offerKind) return redirect("/dashboard/subscribe");

    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return redirect("/auth/login");

    const [{ data: profile }, { data: offerRow }] = await Promise.all([
        supabase
            .from("users")
            .select("subscription_status, trial_discount_code, trial_discount_expires_at, mainframe_ends_at")
            .eq("id", user.id)
            .single(),
        supabase
            .from("offer_settings")
            .select("kind, title, price_cents, original_price_cents, features, paddle_price_id, mainframe_months")
            .eq("kind", offerKind)
            .maybeSingle(),
    ]);
    const offer = offerRow as OfferRow | null;

    const status = getEffectiveStatus({
        subscription_status: profile?.subscription_status ?? null,
        trial_ends_at: null,
        mainframe_ends_at: profile?.mainframe_ends_at ?? null,
    });
    if (!offer?.paddle_price_id || !getPurchasableOffers(status).includes(offerKind)) {
        return redirect("/dashboard/subscribe");
    }

    // Même règle que /dashboard/subscribe : seul le code -20 % généré pour cet utilisateur, non
    // expiré, et pour l'abonnement standard, est transmis (createCheckout le revérifie).
    const isPromoValid = !!(
        offerKind === "SUBSCRIPTION" &&
        isPaddleTrialDiscountCode(promoCode) &&
        profile?.trial_discount_code === promoCode &&
        profile.trial_discount_expires_at &&
        new Date(profile.trial_discount_expires_at) > new Date()
    );

    const isSubscription = offerKind === "SUBSCRIPTION";
    const isLifetimeFamily = !isSubscription;
    const title = offer.title || (isSubscription ? DEFAULT_SUBSCRIPTION_OFFER.title : "");
    const features = offer.features?.length ? offer.features : isSubscription ? DEFAULT_SUBSCRIPTION_OFFER.features : [];
    const checkColor = isLifetimeFamily ? "text-violet-600" : "text-emerald-600";

    const summary = (
        <>
            <div>
                <p className={`text-xs font-semibold uppercase tracking-wider ${isLifetimeFamily ? "text-violet-700" : "text-ui-muted"}`}>
                    {EYEBROW[offerKind]}
                </p>
                <h2 className="mt-2 text-lg font-bold text-slate-900">{title}</h2>
            </div>
            <ul className="space-y-2.5">
                {offerKind === "LIFETIME" && offer.mainframe_months && (
                    <li className="flex items-start gap-2.5">
                        <CheckCircle2 className={`h-4 w-4 shrink-0 mt-0.5 ${checkColor}`} />
                        <span className="text-sm font-semibold text-slate-900">
                            {offer.mainframe_months} month{offer.mainframe_months > 1 ? "s" : ""} of Mainframe access
                        </span>
                    </li>
                )}
                {features.map((feature) => (
                    <li key={feature} className="flex items-start gap-2.5">
                        <CheckCircle2 className={`h-4 w-4 shrink-0 mt-0.5 ${checkColor}`} />
                        <span className="text-sm text-slate-700">{feature}</span>
                    </li>
                ))}
            </ul>
            {isPromoValid && (
                <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-emerald-50 text-emerald-800 text-sm font-semibold">
                    <Tag className="h-4 w-4 shrink-0" />
                    20% discount applied
                </div>
            )}
            {status === "ACTIVE" && offerKind === "LIFETIME" && (
                <p className="text-xs text-ui-muted">
                    Your monthly subscription will stop at the end of your current billing period — you won&apos;t be charged for it again.
                </p>
            )}
        </>
    );

    return (
        <div className="max-w-5xl mx-auto font-sans flex flex-col gap-8">
            <div>
                <Link
                    href={`/dashboard/subscribe${isPromoValid ? `?promo=${encodeURIComponent(promoCode!)}` : ""}`}
                    className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ui-accent hover:underline mb-4"
                >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Back to plans
                </Link>
                <h1 className="text-2xl md:text-[26px] font-bold text-slate-900 tracking-tight">Checkout</h1>
                <p className="mt-1 text-sm text-ui-muted">Complete your payment to unlock your access right away.</p>
            </div>

            <InlineCheckout offerKind={offerKind} promoCode={isPromoValid ? promoCode : undefined} summary={summary} />
        </div>
    );
}
