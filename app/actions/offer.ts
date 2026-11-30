"use server";

import { revalidatePath } from "next/cache";
import type { Price } from "@paddle/paddle-node-sdk";
import { createClient } from "@/utils/supabase/server";
import { getPaddle } from "@/utils/paddle";
import type { OfferKind } from "@/utils/offers";

interface UpdateOfferSettingsInput {
    kind: OfferKind;
    title: string;
    originalPriceCents: number | null;
    features: string[];
    paddlePriceId: string;
    /** Durée d'accès mainframe + feedback incluse (offre à vie uniquement). */
    mainframeMonths: number | null;
}

export async function updateOfferSettings(input: UpdateOfferSettingsInput) {
    const supabase = await createClient();

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error("Unauthorized");

    const { data: profile } = await supabase
        .from("users")
        .select("role")
        .eq("id", user.id)
        .single();

    if (!profile || profile.role !== "ADMIN") throw new Error("Forbidden");

    const kind = input.kind;
    if (kind !== "SUBSCRIPTION" && kind !== "LIFETIME" && kind !== "LIFETIME_ADDON") {
        throw new Error("Unknown offer.");
    }

    const title = input.title.trim();
    if (!title) throw new Error("Please enter a title.");

    const features = input.features.map((f) => f.trim()).filter(Boolean);
    if (features.length === 0) throw new Error("Please add at least one feature.");

    // La durée mainframe n'a de sens que pour l'offre à vie ; ailleurs elle reste NULL.
    let mainframeMonths: number | null = null;
    if (kind === "LIFETIME") {
        mainframeMonths = input.mainframeMonths === null ? NaN : Math.round(input.mainframeMonths);
        if (!Number.isInteger(mainframeMonths) || mainframeMonths < 1) {
            throw new Error("Please enter a valid number of months (1 or more).");
        }
    }

    // L'abonnement standard ne peut pas exister sans prix Paddle. Les deux autres offres peuvent
    // rester sans prix : les laisser vides les masque aux étudiants tant qu'elles ne sont pas prêtes.
    const trimmedPriceId = input.paddlePriceId.trim();
    if (!trimmedPriceId && kind === "SUBSCRIPTION") throw new Error("Please enter a Paddle Price ID.");
    const paddlePriceId = trimmedPriceId || null;

    // Le prix n'est plus saisi dans l'admin : c'est le prix de base du Price Paddle (EUR, taxe incluse),
    // recopié ici pour l'affichage côté serveur. Paddle reste la seule source : les prix par pays sont
    // gérés dans Paddle et affichés aux visiteurs via Paddle.js. Sans Price ID, on garde l'ancien prix.
    let priceCents: number;

    // On vérifie que le Price ID existe bien côté Paddle et qu'il correspond au type d'offre avant de
    // l'enregistrer : une faute de frappe ici casse le checkout pour tout le monde immédiatement.
    if (paddlePriceId) {
        if (!paddlePriceId.startsWith("pri_")) throw new Error("A Paddle Price ID starts with \"pri_\".");

        const paddle = getPaddle();
        let price: Price;
        try {
            price = await paddle.prices.get(paddlePriceId);
        } catch {
            throw new Error("This Paddle Price ID does not exist.");
        }
        if (price.status !== "active") throw new Error("This Paddle price is archived in Paddle.");
        if (kind === "LIFETIME") {
            if (price.billingCycle) throw new Error("This Paddle price is a recurring price — the lifetime offer needs a one-time price.");
        } else if (price.billingCycle?.interval !== "month" || price.billingCycle.frequency !== 1) {
            throw new Error("This Paddle price is not a monthly recurring price.");
        }
        if (price.unitPrice.currencyCode !== "EUR") {
            throw new Error("The base price of this Paddle price must be in EUR (use price overrides for other currencies).");
        }
        if (price.taxMode === "external") {
            throw new Error("This Paddle price excludes tax — set its tax mode to \"Including tax\" in Paddle.");
        }
        priceCents = Number(price.unitPrice.amount);
        if (!Number.isInteger(priceCents) || priceCents < 0) throw new Error("This Paddle price has an invalid amount.");

        // Le webhook Paddle reconnaît l'offre achetée grâce à ce marqueur posé sur le Price lui-même :
        // il reste valable pour les abonnements en cours même si l'admin change de prix plus tard.
        const otherKind = (price.customData as { offer_kind?: string } | null)?.offer_kind;
        if (otherKind && otherKind !== kind) {
            throw new Error(`This Paddle price is already used by the ${otherKind} offer.`);
        }
        if (otherKind !== kind) {
            try {
                await paddle.prices.update(paddlePriceId, { customData: { ...(price.customData ?? {}), offer_kind: kind } });
            } catch {
                throw new Error("Couldn't tag this Paddle price with the offer. Please try again.");
            }
        }
    } else {
        const { data: current } = await supabase.from("offer_settings").select("price_cents").eq("kind", kind).single();
        priceCents = current?.price_cents ?? 0;
    }

    // Prix barré facultatif : s'il est renseigné, il doit être supérieur au prix courant, sinon
    // l'étudiant verrait une "remise" absurde (prix barré ≤ prix affiché).
    const originalPriceCents = input.originalPriceCents === null ? null : Math.round(input.originalPriceCents);
    if (originalPriceCents !== null) {
        if (!Number.isFinite(originalPriceCents) || originalPriceCents < 0) {
            throw new Error("Please enter a valid original price.");
        }
        if (originalPriceCents <= priceCents) {
            throw new Error(`The original price must be higher than the current price (€${(priceCents / 100).toFixed(2)} in Paddle).`);
        }
    }

    const { error } = await supabase
        .from("offer_settings")
        .update({
            title,
            price_cents: priceCents,
            original_price_cents: originalPriceCents,
            features,
            paddle_price_id: paddlePriceId,
            mainframe_months: mainframeMonths,
        })
        .eq("kind", kind);

    if (error) throw new Error("Failed to update offer settings.");

    revalidatePath("/dashboard/admin/offer");
    revalidatePath("/dashboard/subscribe");

    return { kind, title, priceCents, originalPriceCents, features, paddlePriceId, mainframeMonths };
}
