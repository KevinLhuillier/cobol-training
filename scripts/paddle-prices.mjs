/**
 * Applique la grille tarifaire par pays aux 3 prix Paddle (abonnement, Lifetime, Mainframe Access).
 *
 * Le tableau de bord Paddle ne permet de saisir les prix locaux que pays par pays ; l'API, elle,
 * accepte des groupes de pays. Ce script fixe le prix de base (EUR, taxe incluse) et REMPLACE toutes
 * les exceptions par pays de chaque prix par les groupes de GROUPS ci-dessous.
 * Les prix sont retrouvés grâce au marqueur custom_data.offer_kind posé par l'admin des offres.
 *
 * Usage (depuis la racine du projet, clé lue dans .env.local) :
 *   node scripts/paddle-prices.mjs                  aperçu (rien n'est modifié)
 *   node scripts/paddle-prices.mjs --apply          applique en sandbox
 *   node scripts/paddle-prices.mjs --apply --live   applique en production (clé live requise)
 *
 * Après application : ré-enregistrer chaque offre dans /dashboard/admin/offer pour que l'application
 * relise le prix de base.
 */
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(".env.local","utf8").split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>{const i=l.indexOf("=");return [l.slice(0,i),l.slice(i+1).trim().replace(/^"|"$/g,"")]}));
const key = env.PADDLE_API_KEY;
const LIVE = process.argv.includes("--live");
if (!key?.startsWith(LIVE ? "pdl_live_" : "pdl_sdbx_")) {
  console.error(LIVE ? "--live needs a live API key (pdl_live_...) in .env.local — aborting." : "Not a sandbox key (pdl_sdbx_...) — add --live for production. Aborting.");
  process.exit(1);
}
console.log(`Environment: ${LIVE ? "PRODUCTION" : "sandbox"}`);
const BASE = LIVE ? "https://api.paddle.com" : "https://sandbox-api.paddle.com";
const H={Authorization:`Bearer ${key}`,"Content-Type":"application/json"};
const APPLY = process.argv.includes("--apply");

// [label, currency, countries, [SUBSCRIPTION, LIFETIME, LIFETIME_ADDON]] — montants en unités majeures
const GROUPS = [
 ["USA","USD",["US"],[29,199,19]],
 ["Canada","CAD",["CA"],[39,269,25]],
 ["UK","GBP",["GB"],[25,169,16]],
 ["Suisse","CHF",["CH","LI"],[29,199,19]],
 ["Australie","AUD",["AU"],[45,299,29]],
 ["Plein tarif USD","USD",["JP","SG","KR","HK","TW","IL","NZ","AE","QA","KW","SA","BH","OM"],[29,199,19]],
 ["Niveau 2 Europe","EUR",["PL","CZ","HU","RO","BG","SK","SI","HR","EE","LV","LT","GR","PT","CY","RS","BA","ME","MK","AL"],[19,129,12]],
 ["Niveau 2 monde","USD",["MX","BR","CL","AR","UY","CR","PA","TR","ZA","MY","TH","CN","KZ","MU","BW"],[19,129,12]],
 ["Inde","INR",["IN"],[799,4999,499]],
 ["Niveau 3","USD",["MA","TN","DZ","EG","NG","KE","GH","SN","CI","CM","BJ","BF","ML","NE","TG","GA","CG","CD","MG","RW","UG","TZ","ET","ZM","ZW","MZ","AO","PK","BD","LK","NP","VN","PH","ID","KH","LA","MN","CO","PE","EC","BO","PY","GT","HN","SV","NI","DO","JM","UA","MD"],[10,69,7]],
];
const BASE_EUR = {SUBSCRIPTION:29, LIFETIME:199, LIFETIME_ADDON:19};
const IDX = {SUBSCRIPTION:0, LIFETIME:1, LIFETIME_ADDON:2};
const all = GROUPS.flatMap(g=>g[2]); const dup = all.filter((c,i)=>all.indexOf(c)!==i);
if (dup.length) { console.error("Duplicate countries:", dup); process.exit(1); }

const prices = (await (await fetch(`${BASE}/prices?status=active&per_page=100`,{headers:H})).json()).data ?? [];
for (const kind of Object.keys(IDX)) {
  const p = prices.find(x=>x.custom_data?.offer_kind===kind);
  if (!p) { console.log(`${kind}: no tagged Paddle price found — skipped`); continue; }
  const body = {
    // Taxes comprises partout : sans ça, un prix en tax_mode "location" ajoute la taxe au montant
    // affiché dans les pays où Paddle présente les prix hors taxe (ex. Canada : $25 -> $26.25).
    tax_mode: "internal",
    unit_price: { amount: String(BASE_EUR[kind]*100), currency_code: "EUR" },
    unit_price_overrides: GROUPS.map(([,cur,countries,amounts])=>({ country_codes: countries, unit_price: { amount: String(amounts[IDX[kind]]*100), currency_code: cur } })),
  };
  console.log(`\n${kind} (${p.id}) tax_mode ${p.tax_mode} -> internal ; base ${p.unit_price.amount/100} ${p.unit_price.currency_code} -> ${BASE_EUR[kind]} EUR ; overrides ${p.unit_price_overrides.length} -> ${GROUPS.length}`);
  if (!APPLY) continue;
  const r = await fetch(`${BASE}/prices/${p.id}`,{method:"PATCH",headers:H,body:JSON.stringify(body)});
  const j = await r.json();
  if (!r.ok) { console.log("  ERROR", r.status, JSON.stringify(j.error)); continue; }
  console.log("  updated OK");
}
if (APPLY) {
  console.log("\nVerification (pricing-preview):");
  const fresh = (await (await fetch(`${BASE}/prices?status=active&per_page=100`,{headers:H})).json()).data ?? [];
  for (const kind of Object.keys(IDX)) {
    const p = fresh.find(x=>x.custom_data?.offer_kind===kind); if (!p) continue;
    const out=[];
    for (const cc of ["FR","DE","US","CA","IN","PL","MA","JP"]) {
      const j = await (await fetch(`${BASE}/pricing-preview`,{method:"POST",headers:H,body:JSON.stringify({items:[{price_id:p.id,quantity:1}],address:{country_code:cc}})})).json();
      out.push(`${cc} ${j.data?.details?.line_items?.[0]?.formatted_unit_totals?.total ?? j.error?.code}`);
    }
    console.log(`  ${kind}: ${out.join(" | ")}`);
  }
}
