# Countdown

## Ziel
Restzeit im Statusschild anzeigen.

## Verhalten
getPollEndsAt nutzt ends_at (vom Server: `endsAt`), falls vorhanden, sonst started_at plus duration (nur noch im Helix-Rückfall). Seit 1.0 (ADR 0010) im Statusschild oben rechts als „Läuft m:ss“, Aktualisierung alle 250 ms; in den letzten 15 s pulsiert das Schild, in den letzten 10 s ist es rot. Bei Poll-Ende zeigt es „Beendet“, ohne Abstimmung ist es ausgeblendet.

Seit 1.1.2 (Issue #14): Restzeit = `endsAt` minus (PC-Zeit + `clockOffsetMs`), auch für Pulsieren und Rot. `clockOffsetMs` liefert der Server in `/api/twitch/poll/current` (Twitch-Zeit minus PC-Zeit in ms, positiv: PC-Uhr geht nach; Server-Spec `wetten-abstimmungen.md`, „Zeitversatz der PC-Uhr“). Das Widget übernimmt den Wert bei jeder Antwort, auch bei `WAITING`. Fehlt er, ist er `null`, keine Zahl oder sein Betrag über 20000, gleicht es nicht aus. Im Demo-Modus und im Rückfall auf Twitch gibt es keinen Ausgleich.

## Nicht-Ziele
Eigene Sekundenanzeige außerhalb des Schilds.

## Akzeptanzkriterien
- Bei aktiver Poll ist der Timer sichtbar.
- Ein Start während laufender Poll zeigt die Restzeit.
- Nach Poll-Ende zeigt das Schild „Beendet“; ohne Abstimmung ist es ausgeblendet.
- Letzte 15 s pulsierend, letzte 10 s rot, jeweils nach Twitch-Zeit.
- Geht die PC-Uhr nach, steht das Schild beim Ende von Twitch auf 0:00, nicht auf dem Versatz.
- Ohne gültigen Versatz (fehlt, `null`, keine Zahl, über 20 s) rechnet das Schild mit der PC-Uhr wie vor 1.1.2.
- Ein neuer Wert gilt ab der nächsten Abfrage.

## Berührte Dateien/Funktionen
`SpargelPoll.html`: getPollEndsAt, setChip, startTimer, stopTimer, updateTimer.

## Status
umgesetzt. Akzeptanzkriterien sind Prüfanforderungen, kein Nachweis einer hier durchgeführten Laufzeitprüfung.
