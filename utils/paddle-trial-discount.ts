import { randomBytes } from "node:crypto";
import { getPaddle } from "@/utils/paddle";

const DISCOUNT_VALIDITY_MS = 48 * 60 * 60 * 1000;

/** Préfixe des codes générés ici : distingue un code Paddle d'un ancien Promotion Code Stripe. */
export const TRIAL_DISCOUNT_CODE_PREFIX = "TRIAL20-";

export function isPaddleTrialDiscountCode(code: string | null | undefined): code is string {
    return !!code && code.startsWith(TRIAL_DISCOUNT_CODE_PREFIX);
}

/**
 * Crée une remise Paddle individuelle pour relancer un utilisateur dont l'essai vient d'expirer :
 * -20 % sur l'abonnement mensuel, appliquée à chaque renouvellement (recur), valable 48 h et
 * utilisable une seule fois. Paddle ne permet pas de restreindre une remise à un client : c'est le
 * caractère aléatoire du code, et le fait qu'il ne soit pré-appliqué au checkout que pour son
 * destinataire (cf. createCheckout), qui en limitent l'usage.
 */
export async function createTrialDiscountCode(subscriptionPriceId: string): Promise<{ code: string; expiresAt: string }> {
    const code = `${TRIAL_DISCOUNT_CODE_PREFIX}${randomBytes(5).toString("hex").toUpperCase()}`;
    const expiresAt = new Date(Date.now() + DISCOUNT_VALIDITY_MS).toISOString();

    await getPaddle().discounts.create({
        amount: "20",
        type: "percentage",
        description: "Trial ending discount (-20%)",
        enabledForCheckout: true,
        code,
        recur: true,
        usageLimit: 1,
        restrictTo: [subscriptionPriceId],
        expiresAt,
    });

    return { code, expiresAt };
}
