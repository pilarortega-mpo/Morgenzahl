// Morgenzahl: holt die Stromerzeugung eines Tages in Österreich von Energy-Charts,
// rechnet den Windanteil aus und legt das Ergebnis in daten/morgenzahl.json ab.
// Aufruf: node rechne.mjs            (rechnet für gestern)
//         node rechne.mjs 2026-12-15 (rechnet für einen bestimmten Tag)
import { readFile, writeFile, mkdir } from "node:fs/promises";

const NAMEN = {
  "Hydro Run-of-River": "Laufwasser", "Hydro water reservoir": "Speicherwasser",
  "Hydro pumped storage": "Pumpspeicher", "Fossil gas": "Erdgas", "Fossil oil": "Öl",
  "Fossil hard coal": "Steinkohle", "Fossil brown coal / lignite": "Braunkohle",
  "Wind onshore": "Wind", "Wind offshore": "Wind", "Solar": "Solar", "Biomass": "Biomasse",
  "Waste": "Müll", "Geothermal": "Geothermie", "Nuclear": "Kernkraft", "Others": "Sonstige",
};
// Diese Reihen sind keine Erzeugung und zählen nicht zur Gesamtsumme.
const KEINE_ERZEUGUNG = /consumption|cross border|load|share/i;

function gestern() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna" }).format(new Date(Date.now() - 864e5));
}

export function berechne(api, datum) {
  const zeit = api.unix_seconds ?? [];
  if (zeit.length < 90) throw new Error(`Nur ${zeit.length} Zeitpunkte für ${datum}, der Tag ist noch nicht vollständig.`);
  const stunden = (zeit[1] - zeit[0]) / 3600; // 0,25 bei Viertelstundenwerten
  const summen = new Map();
  let luecken = 0;
  for (const reihe of api.production_types) {
    if (KEINE_ERZEUGUNG.test(reihe.name)) continue;
    const name = NAMEN[reihe.name] ?? reihe.name;
    let mwh = 0;
    for (const wert of reihe.data) { if (wert === null) luecken++; else mwh += wert * stunden; }
    summen.set(name, (summen.get(name) ?? 0) + mwh);
  }
  if (luecken > 40) throw new Error(`${luecken} fehlende Werte für ${datum}, die Daten sind noch nicht vollständig.`);
  if (!summen.has("Wind")) throw new Error("Keine Wind-Reihe in den Daten gefunden.");
  const gesamt = [...summen.values()].reduce((a, b) => a + b, 0);
  if (!(gesamt > 0)) throw new Error("Gesamterzeugung ist 0.");

  // Sehr kleine Posten (unter 0,2 %) wandern zu "Sonstige".
  let sonstige = 0; const mix = [];
  for (const [name, mwh] of summen) {
    if (name !== "Wind" && (name === "Sonstige" || mwh / gesamt < 0.002)) sonstige += mwh;
    else mix.push({ name, mwh: Math.round(mwh) });
  }
  mix.sort((a, b) => b.mwh - a.mwh);
  if (sonstige > 0) mix.push({ name: "Sonstige", mwh: Math.round(sonstige) });

  const wind = summen.get("Wind");
  return {
    datum,
    windProzent: Math.round((wind / gesamt) * 1000) / 10,
    windMWh: Math.round(wind),
    gesamtMWh: Math.round(gesamt),
    mix,
    abgerufen: new Date().toISOString(),
    quelle: "Energy-Charts (Fraunhofer ISE), öffentliche Nettostromerzeugung Österreich",
  };
}

const datum = process.argv[2] ?? gestern();
let api;
if (process.env.MORGENZAHL_TESTDATEI) {
  api = JSON.parse(await readFile(process.env.MORGENZAHL_TESTDATEI, "utf8"));
} else {
  const url = `https://api.energy-charts.info/public_power?country=at&start=${datum}&end=${datum}`;
  const antwort = await fetch(url);
  if (!antwort.ok) throw new Error(`Energy-Charts antwortet mit Fehler ${antwort.status}.`);
  api = await antwort.json();
}
const ergebnis = berechne(api, datum);
await mkdir("daten", { recursive: true });
await writeFile("daten/morgenzahl.json", JSON.stringify(ergebnis, null, 2) + "\n");
console.log(`${datum}: Wind ${ergebnis.windProzent} % (${ergebnis.windMWh} von ${ergebnis.gesamtMWh} MWh)`);
