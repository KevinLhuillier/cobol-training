"use client";

import { useEffect, useState } from "react";
import { getPaddleClient } from "@/lib/paddle-client";
import { cn } from "@/lib/utils";
import { formatOfferPrice } from "@/utils/offers";

/**
 * Prix d'un Price Paddle pour le pays du visiteur (devise locale et éventuel prix spécifique au pays
 * défini dans Paddle). Paddle.js détermine le pays à partir de l'IP du visiteur ; le montant est
 * celui qu'il verra au checkout, taxes comprises (prix Paddle en mode taxe incluse).
 *
 * Tant que Paddle n'a pas répondu, `loading` est vrai : l'appelant affiche un loader plutôt que le
 * prix de base, pour que le visiteur ne voie pas un prix en euros remplacé une seconde plus tard.
 * `price` vaut null en cas d'échec (ou si Paddle ne répond pas sous PREVIEW_TIMEOUT_MS) ou quand le
 * visiteur voit exactement le prix de base en euros : l'appelant affiche alors le prix de base.
 */
const PREVIEW_TIMEOUT_MS = 5000;

function useLocalizedPrice(priceId: string | null, priceCents: number): { loading: boolean; price: string | null } {
    const [result, setResult] = useState<{ key: string; price: string | null } | null>(null);
    const key = `${priceId}:${priceCents}`;

    useEffect(() => {
        if (!priceId) return;
        let cancelled = false;
        const settle = (price: string | null) => {
            if (!cancelled) setResult({ key, price });
        };
        // Paddle.js bloqué (bloqueur de pub, réseau lent) : on retombe sur le prix de base.
        const timeout = setTimeout(() => settle(null), PREVIEW_TIMEOUT_MS);

        (async () => {
            try {
                const paddle = await getPaddleClient();
                if (!paddle) return settle(null);
                const preview = await paddle.PricePreview({ items: [{ priceId, quantity: 1 }] });
                const lineItem = preview.data.details.lineItems[0];
                if (!lineItem) return settle(null);

                const isBasePrice = preview.data.currencyCode === "EUR" && Number(lineItem.unitTotals.total) === priceCents;
                settle(isBasePrice ? null : lineItem.formattedUnitTotals.total);
            } catch (err) {
                // Le prix de base est affiché : le checkout appliquera de toute façon le bon prix.
                console.error("Paddle price preview failed:", err);
                settle(null);
            } finally {
                clearTimeout(timeout);
            }
        })();

        return () => {
            cancelled = true;
            clearTimeout(timeout);
        };
    }, [priceId, priceCents, key]);

    if (!priceId) return { loading: false, price: null };
    if (result?.key !== key) return { loading: true, price: null };
    return { loading: false, price: result.price };
}

/**
 * Loader à la taille du prix de base (texte invisible) pour éviter que la carte ne saute à l'arrivée
 * du prix ; la couleur du texte (bg-current) l'adapte aux fonds clairs comme sombres.
 */
function PriceSkeleton({ priceCents, className }: { priceCents: number; className?: string }) {
    return (
        <span className={cn("relative inline-block", className)} aria-busy="true">
            <span className="sr-only">Loading price…</span>
            <span aria-hidden="true" className="invisible">€{formatOfferPrice(priceCents)}</span>
            <span aria-hidden="true" className="absolute inset-0 rounded-md bg-current opacity-15 animate-pulse" />
        </span>
    );
}

interface LocalizedOfferPriceProps {
    /** Price Paddle de l'offre ; sans lui, seul le prix de base est affiché. */
    priceId: string | null;
    /** Prix de base (EUR, TTC) synchronisé depuis Paddle : affiché si Paddle échoue ou si c'est le prix du visiteur. */
    priceCents: number;
    /** Prix barré facultatif, en EUR : masqué dès que le visiteur voit un autre prix que le prix de base. */
    originalPriceCents: number | null;
    priceClassName: string;
    originalClassName: string;
}

/** Prix principal d'une carte d'offre, avec son éventuel prix barré. */
export function LocalizedOfferPrice({ priceId, priceCents, originalPriceCents, priceClassName, originalClassName }: LocalizedOfferPriceProps) {
    const { loading, price: localizedPrice } = useLocalizedPrice(priceId, priceCents);
    if (loading) return <PriceSkeleton priceCents={priceCents} className={priceClassName} />;

    const showOriginal = !localizedPrice && originalPriceCents != null && originalPriceCents > priceCents;

    return (
        <>
            {showOriginal && (
                <span className={originalClassName}>
                    <span className="sr-only">Original price: </span>€{formatOfferPrice(originalPriceCents)}
                </span>
            )}
            <span className={priceClassName}>{localizedPrice ?? `€${formatOfferPrice(priceCents)}`}</span>
        </>
    );
}

/** Prix inséré dans une phrase (ex. tarif de renouvellement Mainframe Access), sans mise en forme. */
export function LocalizedPriceText({ priceId, priceCents }: { priceId: string; priceCents: number }) {
    const { loading, price: localizedPrice } = useLocalizedPrice(priceId, priceCents);
    if (loading) return <PriceSkeleton priceCents={priceCents} />;
    return <>{localizedPrice ?? `€${formatOfferPrice(priceCents)}`}</>;
}
