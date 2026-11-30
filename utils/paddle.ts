import { Environment, Paddle } from "@paddle/paddle-node-sdk";
import type { OfferKind } from "@/utils/offers";

/**
 * Client Paddle côté serveur (Paddle = merchant of record : il vend, facture et reverse la TVA).
 * NEXT_PUBLIC_PADDLE_ENV est partagé avec Paddle.js (navigateur) pour que les deux pointent
 * toujours vers le même environnement (sandbox ou production).
 */
let client: Paddle | null = null;

export function getPaddle(): Paddle {
    if (!client) {
        client = new Paddle(process.env.PADDLE_API_KEY!, {
            environment: process.env.NEXT_PUBLIC_PADDLE_ENV === "production" ? Environment.production : Environment.sandbox,
        });
    }
    return client;
}

/**
 * Le type d'offre est écrit dans les custom_data du Price Paddle quand l'admin l'enregistre
 * (cf. updateOfferSettings). Le webhook s'y fie plutôt qu'aux custom_data du checkout, qui sont
 * fournies par le navigateur et donc falsifiables, et plutôt qu'à offer_settings, dont le Price ID
 * peut changer alors que d'anciens abonnements tournent encore sur l'ancien prix.
 */
export function offerKindFromPriceCustomData(customData: unknown): OfferKind | null {
    const kind = (customData as { offer_kind?: unknown } | null)?.offer_kind;
    return kind === "SUBSCRIPTION" || kind === "LIFETIME" || kind === "LIFETIME_ADDON" ? kind : null;
}

/**
 * Retrouve (ou crée) le client Paddle correspondant à cet email. Paddle n'autorise qu'un client
 * par email : si un précédent checkout l'a déjà créé sans qu'on ait pu enregistrer son id, on le
 * récupère au lieu d'échouer.
 */
export async function findOrCreatePaddleCustomer(email: string, userId: string): Promise<string> {
    const paddle = getPaddle();
    const existing = await paddle.customers.list({ email: [email] }).next();
    if (existing[0]) return existing[0].id;

    const customer = await paddle.customers.create({ email, customData: { supabase_user_id: userId } });
    return customer.id;
}
