"use server";

import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { stripe } from "@/utils/stripe";
import { getPaddle, findOrCreatePaddleCustomer } from "@/utils/paddle";
import { isPaddleTrialDiscountCode } from "@/utils/paddle-trial-discount";
import { sendSubscriptionCancellationScheduledEmail } from "@/utils/mail";
import { getPurchasableOffers, type OfferKind } from "@/utils/offers";
import { getEffectiveStatus } from "@/utils/subscription";

export interface PaddleCheckoutParams {
    priceId: string;
    customerId: string;
    discountCode: string | null;
    customData: { supabase_user_id: string; offer_kind: OfferKind };
}

/**
 * Prépare l'ouverture du checkout Paddle (overlay Paddle.js côté navigateur). Toutes les nouvelles
 * ventes passent par Paddle ; Stripe ne sert plus qu'aux abonnements souscrits avant la bascule.
 *
 * Le checkout est ouvert par le navigateur, donc ses paramètres sont falsifiables : le webhook
 * identifie l'utilisateur par son client Paddle (créé et enregistré ici) et le type d'offre par
 * les custom_data du Price, jamais par les custom_data du checkout.
 */
export async function createCheckout(offerKind: OfferKind = "SUBSCRIPTION", promoCode?: string): Promise<PaddleCheckoutParams> {
    const supabase = await createClient();

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error("Unauthorized");

    const { data: profile } = await supabase
        .from("users")
        .select("email, paddle_customer_id, subscription_status, mainframe_ends_at, trial_discount_code, trial_discount_expires_at")
        .eq("id", user.id)
        .single();

    if (!profile?.email) throw new Error("Profile not found");

    // La page d'offres masque déjà ce qui n'est pas proposé, mais cette action est appelable
    // directement : on revérifie ici (ex. un abonné ACTIVE ne doit pas pouvoir reprendre un abonnement).
    const status = getEffectiveStatus({
        subscription_status: profile.subscription_status,
        trial_ends_at: null,
        mainframe_ends_at: profile.mainframe_ends_at,
    });
    if (!getPurchasableOffers(status).includes(offerKind)) {
        throw new Error("This offer isn't available for your account.");
    }

    const { data: offer } = await supabase
        .from("offer_settings")
        .select("paddle_price_id")
        .eq("kind", offerKind)
        .single();

    if (!offer?.paddle_price_id) throw new Error("No offer configured");

    let customerId = profile.paddle_customer_id;
    if (!customerId) {
        customerId = await findOrCreatePaddleCustomer(profile.email, user.id);

        // RLS interdit à l'utilisateur d'écrire sur les colonnes de facturation : client admin,
        // restreint à sa propre ligne (identité vérifiée par auth.getUser() ci-dessus).
        const { error } = await createAdminClient()
            .from("users")
            .update({ paddle_customer_id: customerId })
            .eq("id", user.id)
            .is("paddle_customer_id", null);
        if (error) {
            console.error("Failed to persist paddle_customer_id:", error);
            throw new Error("Something went wrong while preparing your checkout.");
        }
    }

    // Le code -20 % de relance fin d'essai n'est pré-appliqué que s'il appartient bien à cet
    // utilisateur, n'a pas expiré, et concerne l'abonnement standard. Les anciens codes Stripe
    // (générés avant la bascule) ne sont pas reconnus par Paddle : on les ignore.
    const discountCode =
        offerKind === "SUBSCRIPTION" &&
        promoCode &&
        isPaddleTrialDiscountCode(promoCode) &&
        profile.trial_discount_code === promoCode &&
        profile.trial_discount_expires_at &&
        new Date(profile.trial_discount_expires_at) > new Date()
            ? promoCode
            : null;

    return {
        priceId: offer.paddle_price_id,
        customerId,
        discountCode,
        customData: { supabase_user_id: user.id, offer_kind: offerKind },
    };
}

/**
 * Programme l'annulation de l'abonnement à la fin de la période en cours (pas immédiate).
 * Un abonnement souscrit via Paddle est annulé chez Paddle ; un ancien abonnement Stripe, chez Stripe.
 */
export async function cancelSubscription() {
    const supabase = await createClient();

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error("Unauthorized");

    const { data: profile } = await supabase
        .from("users")
        .select("email, name, stripe_subscription_id, paddle_subscription_id")
        .eq("id", user.id)
        .single();

    let currentPeriodEnd: string | null;

    if (profile?.paddle_subscription_id) {
        const subscription = await getPaddle().subscriptions.cancel(profile.paddle_subscription_id, {
            effectiveFrom: "next_billing_period",
        });
        currentPeriodEnd = subscription.scheduledChange?.effectiveAt ?? subscription.currentBillingPeriod?.endsAt ?? null;
    } else if (profile?.stripe_subscription_id) {
        const subscription = await stripe.subscriptions.update(profile.stripe_subscription_id, {
            cancel_at_period_end: true,
        });
        const periodEndSeconds = subscription.items.data[0]?.current_period_end;
        currentPeriodEnd = periodEndSeconds ? new Date(periodEndSeconds * 1000).toISOString() : null;
    } else {
        throw new Error("No active subscription found");
    }

    // RLS interdit à l'utilisateur d'écrire sur ces colonnes : on utilise le client admin,
    // en le restreignant à sa propre ligne (identité déjà vérifiée par auth.getUser() ci-dessus).
    const admin = createAdminClient();
    const { error } = await admin
        .from("users")
        .update({ cancel_at_period_end: true, current_period_end: currentPeriodEnd })
        .eq("id", user.id);

    if (error) throw new Error("Failed to update subscription status");

    if (profile.email) {
        try {
            await sendSubscriptionCancellationScheduledEmail(profile.email, profile.name || "Student", currentPeriodEnd);
        } catch (mailError) {
            console.error("Cancellation scheduled email failed:", mailError);
        }
    }

    return { cancelAtPeriodEnd: true, currentPeriodEnd };
}
