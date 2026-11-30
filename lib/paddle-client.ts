"use client";

import { initializePaddle, type Paddle, type PaddleEventData } from "@paddle/paddle-js";

/**
 * Instance Paddle.js partagée par toute la page (checkout intégré + aperçu des prix localisés).
 * Initialisée une seule fois, à la première utilisation : Paddle.js n'est téléchargé que sur les
 * pages qui en ont besoin.
 */
let paddlePromise: Promise<Paddle | undefined> | null = null;

// Paddle.js n'accepte qu'un seul eventCallback, fixé à l'initialisation : on le relaie aux
// composants abonnés (ex. récapitulatif de commande du checkout intégré).
type PaddleEventListener = (event: PaddleEventData) => void;
const listeners = new Set<PaddleEventListener>();

export function subscribeToPaddleEvents(listener: PaddleEventListener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function getPaddleClient(): Promise<Paddle | undefined> {
    if (!paddlePromise) {
        const token = process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN;
        if (!token) {
            console.error("NEXT_PUBLIC_PADDLE_CLIENT_TOKEN is not set");
            return Promise.resolve(undefined);
        }
        paddlePromise = initializePaddle({
            token,
            environment: process.env.NEXT_PUBLIC_PADDLE_ENV === "production" ? "production" : "sandbox",
            eventCallback: (event) => listeners.forEach((listener) => listener(event)),
        }).catch((err) => {
            console.error("Failed to load Paddle.js:", err);
            paddlePromise = null;
            return undefined;
        });
    }
    return paddlePromise;
}
