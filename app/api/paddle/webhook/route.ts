import {
    EventName,
    type EventEntity,
    type SubscriptionNotification,
    type TransactionNotification,
} from "@paddle/paddle-node-sdk";
import { getPaddle, offerKindFromPriceCustomData } from "@/utils/paddle";
import { stripe } from "@/utils/stripe";
import { createAdminClient } from "@/utils/supabase/admin";
import { isLifetimeStatus } from "@/utils/subscription";
import type { OfferKind } from "@/utils/offers";
import {
    sendSubscriptionActivatedEmail,
    sendSubscriptionCanceledEmail,
    sendAdminNewSubscriptionEmail,
    sendAdminSubscriptionCanceledEmail,
    sendPaymentFailedEmail,
    sendAdminPaymentFailedEmail,
    sendLifetimeActivatedEmail,
    sendAdminNewLifetimeEmail,
    sendLifetimeMainframeEndedEmail,
} from "@/utils/mail";

export const runtime = "nodejs";

/**
 * Webhook Paddle : pilote tous les achats faits depuis la bascule vers Paddle (merchant of record).
 * Les abonnements Stripe antérieurs restent gérés par /api/stripe/webhook.
 *
 * Identité : l'utilisateur est retrouvé par son client Paddle (paddle_customer_id, créé côté
 * serveur par createCheckout), jamais par les custom_data du checkout, qui viennent du navigateur.
 * Offre : lue dans les custom_data du Price Paddle (posées par l'admin, cf. updateOfferSettings).
 */

type AdminClient = ReturnType<typeof createAdminClient>;

const OWNER_COLUMNS = "id, email, name, subscription_status, stripe_subscription_id, paddle_subscription_id";

interface Owner {
    id: string;
    email: string | null;
    name: string | null;
    subscription_status: string | null;
    stripe_subscription_id: string | null;
    paddle_subscription_id: string | null;
}

async function findOwner(supabase: AdminClient, customerId: string | null): Promise<Owner | null> {
    if (!customerId) return null;
    const { data, error } = await supabase.from("users").select(OWNER_COLUMNS).eq("paddle_customer_id", customerId).maybeSingle();
    if (error) console.error("Failed to load user for Paddle customer:", customerId, error);
    return (data as Owner | null) ?? null;
}

function offerKindOfItems(items: { price: { customData: unknown } | null }[]): OfferKind | null {
    for (const item of items) {
        const kind = offerKindFromPriceCustomData(item.price?.customData);
        if (kind) return kind;
    }
    return null;
}

async function trySend(label: string, send: () => Promise<unknown>) {
    try {
        await send();
    } catch (mailError) {
        console.error(`${label} email failed:`, mailError);
    }
}

async function blockTsoAccount(supabase: AdminClient, userId: string, reason: string) {
    const { error } = await supabase
        .from("tso_users")
        .update({ status: "BLOCKED" })
        .eq("assigned_to_user_id", userId)
        .eq("status", "ASSIGNED");
    if (error) console.error(`Failed to block TSO account on ${reason}:`, error);
}

/**
 * Arrête un ancien abonnement remplacé par un nouvel achat, pour ne pas facturer deux fois.
 * `atPeriodEnd` : l'abonnement court jusqu'à la fin de la période déjà payée (abonné ACTIVE qui
 * passe à l'offre à vie) ; sinon il est annulé tout de suite (impayé en cours de relances).
 * Les évènements qui en découlent sont ignorés : l'id n'est plus celui enregistré sur le profil
 * (Paddle), ou le profil est passé chez Paddle / à l'offre à vie (gardes du webhook Stripe).
 * Retourne true si un abonnement a bien été arrêté.
 */
async function stopPreviousSubscription(
    previous: Pick<Owner, "stripe_subscription_id" | "paddle_subscription_id">,
    atPeriodEnd: boolean,
    exceptPaddleSubscriptionId?: string
): Promise<boolean> {
    let stopped = false;

    if (previous.paddle_subscription_id && previous.paddle_subscription_id !== exceptPaddleSubscriptionId) {
        try {
            const paddle = getPaddle();
            const current = await paddle.subscriptions.get(previous.paddle_subscription_id);
            if (current.status !== "canceled") {
                await paddle.subscriptions.cancel(previous.paddle_subscription_id, {
                    effectiveFrom: atPeriodEnd ? "next_billing_period" : "immediately",
                });
                stopped = true;
            }
        } catch (err) {
            // À traiter à la main dans Paddle : l'abonnement pourrait continuer à facturer.
            console.error("Failed to stop previous Paddle subscription:", previous.paddle_subscription_id, err);
        }
    }

    if (previous.stripe_subscription_id) {
        try {
            const current = await stripe.subscriptions.retrieve(previous.stripe_subscription_id);
            if (current.status !== "canceled" && current.status !== "incomplete_expired") {
                if (atPeriodEnd) {
                    await stripe.subscriptions.update(previous.stripe_subscription_id, { cancel_at_period_end: true });
                } else {
                    await stripe.subscriptions.cancel(previous.stripe_subscription_id);
                }
                stopped = true;
            }
        } catch (err) {
            // À traiter à la main dans Stripe : l'abonnement pourrait continuer à facturer.
            console.error("Failed to stop previous Stripe subscription:", previous.stripe_subscription_id, err);
        }
    }

    return stopped;
}

/**
 * Paiement unique de l'offre à vie : modules à vie, plus mainframe pendant `mainframe_months` mois
 * (durée lue dans offer_settings au moment de l'achat). Idempotent : une seconde livraison de
 * l'évènement ne modifie aucune ligne et ne renvoie pas les emails.
 */
async function activateLifetime(supabase: AdminClient, transaction: TransactionNotification) {
    const owner = await findOwner(supabase, transaction.customerId);
    if (!owner) {
        console.error("Paddle lifetime purchase for an unknown customer:", transaction.customerId, transaction.id);
        return;
    }

    const { data: offer } = await supabase.from("offer_settings").select("mainframe_months").eq("kind", "LIFETIME").single();

    const mainframeEndsAt = new Date();
    mainframeEndsAt.setUTCMonth(mainframeEndsAt.getUTCMonth() + (offer?.mainframe_months ?? 3));

    const { data: updatedUser, error } = await supabase
        .from("users")
        .update({
            subscription_status: "LIFETIME",
            mainframe_ends_at: mainframeEndsAt.toISOString(),
            // Un éventuel ancien abonnement ne doit plus être piloté depuis ce profil.
            stripe_subscription_id: null,
            paddle_subscription_id: null,
            cancel_at_period_end: false,
            current_period_end: null,
        })
        .eq("id", owner.id)
        .or("subscription_status.is.null,subscription_status.not.in.(LIFETIME,LIFETIME_EXPIRED,LIFETIME_ADDON)")
        .select("email, name")
        .maybeSingle();

    if (error) {
        console.error("Failed to activate lifetime access:", error);
        return;
    }
    // Aucune ligne modifiée : l'évènement a déjà été traité.
    if (!updatedUser?.email) return;

    // Abonné ACTIVE : l'ancien abonnement court jusqu'à la fin de la période payée. Impayé : arrêt immédiat.
    let replacedSubscription = false;
    if (owner.subscription_status === "ACTIVE" || owner.subscription_status === "UNPAID") {
        const atPeriodEnd = owner.subscription_status === "ACTIVE";
        const stopped = await stopPreviousSubscription(owner, atPeriodEnd);
        replacedSubscription = stopped && atPeriodEnd;
    }

    const name = updatedUser.name || "Student";
    await trySend("Lifetime activated", () =>
        sendLifetimeActivatedEmail(updatedUser.email, name, mainframeEndsAt.toISOString(), replacedSubscription)
    );
    await trySend("Admin new lifetime", () => sendAdminNewLifetimeEmail(name, updatedUser.email));
}

/** Nouvel abonnement (standard ou offre préférentielle Mainframe Access). */
async function activateSubscription(supabase: AdminClient, subscription: SubscriptionNotification) {
    if (subscription.status !== "active") return;

    const kind = offerKindOfItems(subscription.items);
    if (kind !== "SUBSCRIPTION" && kind !== "LIFETIME_ADDON") {
        console.error("Paddle subscription with an unknown offer (missing offer_kind on the price):", subscription.id);
        return;
    }
    const isAddon = kind === "LIFETIME_ADDON";

    const owner = await findOwner(supabase, subscription.customerId);
    if (!owner) {
        console.error("Paddle subscription for an unknown customer:", subscription.customerId, subscription.id);
        return;
    }

    // L'offre préférentielle est réservée aux membres de l'offre à vie, l'abonnement standard aux autres
    // (createCheckout le vérifie déjà ; ceci ne peut arriver que par un checkout manipulé).
    if (isLifetimeStatus(owner.subscription_status) !== isAddon) {
        console.error("Paddle subscription doesn't match the user's plan, to review manually:", subscription.id, owner.id);
        return;
    }

    const { data: updatedUser, error } = await supabase
        .from("users")
        .update({
            subscription_status: isAddon ? "LIFETIME_ADDON" : "ACTIVE",
            paddle_subscription_id: subscription.id,
            stripe_subscription_id: null,
            cancel_at_period_end: false,
            current_period_end: subscription.currentBillingPeriod?.endsAt ?? null,
        })
        .eq("id", owner.id)
        // Idempotence : subscription.created et subscription.activated peuvent tous deux arriver.
        .or(`paddle_subscription_id.is.null,paddle_subscription_id.neq.${subscription.id}`)
        .select("email, name")
        .maybeSingle();

    if (error) {
        console.error("Failed to activate Paddle subscription:", error);
        return;
    }
    if (!updatedUser?.email) return;

    // Un ancien abonnement (Stripe ou Paddle) encore en relances de paiement ne doit pas reprendre
    // la facturation à côté du nouveau : on l'annule tout de suite.
    await stopPreviousSubscription(owner, false, subscription.id);

    const name = updatedUser.name || "Student";
    await trySend("Subscription activated", () => sendSubscriptionActivatedEmail(updatedUser.email, name));
    await trySend("Admin new subscription", () => sendAdminNewSubscriptionEmail(name, updatedUser.email));
}

/**
 * Charge l'utilisateur d'un abonnement, en ignorant les évènements d'un abonnement qui n'est pas
 * (ou plus) celui enregistré sur son profil, et ceux qui ne correspondent pas à son type d'offre.
 */
async function loadSubscriptionOwner(supabase: AdminClient, subscription: SubscriptionNotification) {
    const owner = await findOwner(supabase, subscription.customerId);
    if (!owner || owner.paddle_subscription_id !== subscription.id) return null;

    const isAddon = offerKindOfItems(subscription.items) === "LIFETIME_ADDON";
    if (isLifetimeStatus(owner.subscription_status) !== isAddon) return null;

    return { owner, isAddon };
}

/**
 * Suivi d'un abonnement en cours : impayé, rétabli, annulation programmée ou retirée.
 * Abonnement standard : impayé => UNPAID (accès suspendu), rétabli => ACTIVE.
 * Offre préférentielle : impayé => LIFETIME_EXPIRED (modules conservés, mainframe suspendu),
 * rétabli => LIFETIME_ADDON.
 */
async function syncSubscription(supabase: AdminClient, subscription: SubscriptionNotification) {
    // La fin effective est traitée par subscription.canceled (évite de l'appliquer deux fois).
    if (subscription.status === "canceled") return;

    const loaded = await loadSubscriptionOwner(supabase, subscription);
    if (!loaded) return;
    const { owner, isAddon } = loaded;

    const isUnpaid = subscription.status === "past_due" || subscription.status === "paused";
    const suspendedStatus = isAddon ? "LIFETIME_EXPIRED" : "UNPAID";
    const activeStatus = isAddon ? "LIFETIME_ADDON" : "ACTIVE";

    const wasSuspended = owner.subscription_status === suspendedStatus;
    // Une fois débloqué manuellement (CANCELED/EXPIRED), on ne réactive l'accès que si le paiement
    // était en échec (suspendu) et vient de repasser à jour — jamais dans les autres cas.
    const shouldSuspend = isUnpaid && owner.subscription_status === activeStatus;
    const nextStatus = shouldSuspend
        ? suspendedStatus
        : wasSuspended && subscription.status === "active"
            ? activeStatus
            : owner.subscription_status;

    const cancelScheduled = subscription.scheduledChange?.action === "cancel";

    const { error } = await supabase
        .from("users")
        .update({
            subscription_status: nextStatus,
            cancel_at_period_end: cancelScheduled,
            current_period_end: cancelScheduled
                ? subscription.scheduledChange!.effectiveAt
                : subscription.currentBillingPeriod?.endsAt ?? null,
        })
        .eq("id", owner.id);

    if (error) console.error("Failed to sync Paddle subscription update:", error);

    if (shouldSuspend) {
        await blockTsoAccount(supabase, owner.id, "payment failure");

        if (owner.email) {
            const name = owner.name || "Student";
            const email = owner.email;
            await trySend("Payment failed", () =>
                isAddon ? sendLifetimeMainframeEndedEmail(email, name, "addon_payment_failed") : sendPaymentFailedEmail(email, name)
            );
            await trySend("Admin payment failed", () => sendAdminPaymentFailedEmail(name, email));
        }
    }
}

/** Fin effective de l'abonnement (fin de période après annulation, ou relances épuisées). */
async function endSubscription(supabase: AdminClient, subscription: SubscriptionNotification) {
    const loaded = await loadSubscriptionOwner(supabase, subscription);
    if (!loaded) return;
    const { owner, isAddon } = loaded;

    // Fin de l'offre préférentielle => retour LIFETIME_EXPIRED (modules conservés).
    const { error } = await supabase
        .from("users")
        .update({
            subscription_status: isAddon ? "LIFETIME_EXPIRED" : "CANCELED",
            cancel_at_period_end: false,
            current_period_end: null,
        })
        .eq("id", owner.id);

    if (error) console.error("Failed to end Paddle subscription:", error);

    if (owner.email) {
        const name = owner.name || "Student";
        const email = owner.email;
        await trySend("Subscription canceled", () =>
            isAddon ? sendLifetimeMainframeEndedEmail(email, name, "addon_ended") : sendSubscriptionCanceledEmail(email, name)
        );
        await trySend("Admin subscription canceled", () => sendAdminSubscriptionCanceledEmail(name, email));
    }

    await blockTsoAccount(supabase, owner.id, "cancellation");
}

export async function POST(request: Request) {
    const body = await request.text();
    const signature = request.headers.get("paddle-signature");

    if (!signature) {
        return new Response("Missing paddle-signature header", { status: 400 });
    }

    let event: EventEntity;
    try {
        event = await getPaddle().webhooks.unmarshal(body, process.env.PADDLE_WEBHOOK_SECRET!, signature);
    } catch (err) {
        console.error("Paddle webhook signature verification failed:", err);
        return new Response("Invalid signature", { status: 400 });
    }

    const supabase = createAdminClient();

    switch (event.eventType) {
        case EventName.TransactionCompleted: {
            // Les abonnements (premier paiement et renouvellements) sont suivis par les évènements
            // subscription.* ; seul le paiement unique de l'offre à vie est traité ici.
            const transaction = event.data;
            if (!transaction.subscriptionId && offerKindOfItems(transaction.items) === "LIFETIME") {
                await activateLifetime(supabase, transaction);
            }
            break;
        }

        case EventName.SubscriptionCreated:
        case EventName.SubscriptionActivated:
            await activateSubscription(supabase, event.data);
            break;

        case EventName.SubscriptionUpdated:
        case EventName.SubscriptionPastDue:
        case EventName.SubscriptionPaused:
        case EventName.SubscriptionResumed:
            await syncSubscription(supabase, event.data);
            break;

        case EventName.SubscriptionCanceled:
            await endSubscription(supabase, event.data);
            break;

        default:
            break;
    }

    return Response.json({ received: true });
}
