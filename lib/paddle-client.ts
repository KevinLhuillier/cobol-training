"use client";

import { initializePaddle, type Paddle } from "@paddle/paddle-js";

/**
 * Instance Paddle.js partagée par toute la page (checkout overlay + aperçu des prix localisés).
 * Initialisée une seule fois, à la première utilisation : Paddle.js n'est téléchargé que sur les
 * pages qui en ont besoin.
 */
let paddlePromise: Promise<Paddle | undefined> | null = null;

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
        }).catch((err) => {
            console.error("Failed to load Paddle.js:", err);
            paddlePromise = null;
            return undefined;
        });
    }
    return paddlePromise;
}
