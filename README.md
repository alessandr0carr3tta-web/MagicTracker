# MagicTracker · controllo cloud per Limited Tracker

Automazione gratuita (GitHub Actions) che gira anche a PC spento:

- **ogni 3 ore** chiede a 17Lands la lista dei mazzi da 6-7 vittorie dei set e formati in `config.json` e li salva in `data/trofei/<SET>.json`;
- **una volta a settimana** (giorno in `config.json`, 1 = lunedì … 7 = domenica) legge i prezzi dei box Cardmarket con Firecrawl e li salva in `data/prezzi-box.json`.

Quando il PC si accende, Limited Tracker legge questi file: mette in coda i mazzi nuovi (l'agent li scarica da casa) e importa i prezzi.

La chiave Firecrawl va salvata come secret `FIRECRAWL_API_KEY` (Settings → Secrets and variables → Actions).
Per un controllo immediato: Actions → "Controllo mazzi trofeo e prezzi box" → Run workflow.
