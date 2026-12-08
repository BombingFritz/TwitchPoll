# Meldungen ins Server-Log und Debug-Modus

## Ziel
Die Browser-Konsole von OBS ist nicht einsehbar. Fehler und wichtige Hinweise von SpargelPoll sollen deshalb im Log des Servers stehen, Fehler zusätzlich im Fehlerprotokoll der Webkonsole. Für die Fehlersuche gibt es einen Debug-Modus, geschaltet in der Webkonsole des Servers (Reiter „Einstellungen“, Karte „Debug-Meldungen der Widgets“). Issue #16, Vertrag: Server-Spec [`widget-meldungen.md`](https://github.com/BombingFritz/Twitch-Companion-JS-server/blob/main/docs/specs/widget-meldungen.md).

## Verhalten
- Meldungen gehen als `POST /api/widget/log?client=spargelpoll&client_version=<Version>` mit JSON `{level, message}` an den Server. Lokal stehen sie zusätzlich wie bisher in der Browser-Konsole.
- **Was auf welcher Stufe:**

| Stufe | Meldung |
|---|---|
| `info` | Start mit Version (bei Start nach Wiederholung, Rückfall auf Twitch oder eingeschaltetem Debug-Modus mit Hinweis); Stand des Uhr-Ausgleichs, wenn er sich ändert |
| `warn` | Server war nicht erreichbar seit … und ist wieder erreichbar (erst nach der Rückkehr meldbar); Rückfall auf Twitch; ungültige Antworten oder HTTP-Fehler des Servers; fremder Endstatus; Ausblenden ohne Ende nach Ablauf der Zeit |
| `error` | Legacy-Wege: Token-Abruf oder -Erneuerung gescheitert, Client-ID fehlt, Ergebniszeile nicht gesendet |
| `debug` | nur im Debug-Modus, je Abstimmung: erkannt (Titel, Zahl der Optionen, Restzeit, Quelle), beendet (Status, Stimmen gesamt), Ergebnis (Sieger mit Prozent oder Gleichstand), ausgeblendet |

- **Debug-Schalter:** `GET /api/widget/settings?client=spargelpoll` beim Start und danach jede Minute (`WIDGET_SETTINGS_REFRESH_MS`). Den Stand übernimmt das Widget auch aus jeder Antwort von `/api/widget/log`.
- **Inhalt:** keine Zuschauernamen, keine Tokens. Titel und Optionen legt der Kanal fest; sie erscheinen gekürzt auf 60 Zeichen. Ganze Meldung höchstens 280 Zeichen.
- **Menge:** Gleiche Meldung höchstens einmal je Minute; höchstens 20 Meldungen je Minute. Bei 429 Pause bis `retryAfterS`.
- **Älterer Server:** Antwortet `/api/widget/log` bzw. `/api/widget/settings` mit 404, versucht das Widget es bis zum Neuladen nicht mehr und loggt nur lokal.
- **Demo:** keine Meldungen, kein Abruf des Schalters.

## Nicht-Ziele
Meldungen mit Zuschauernamen; eigene Debug-Anzeige im Bild; Meldungen über jede Aktualisierung der Stimmen.

## Akzeptanzkriterien
- Start mit Version erscheint im Server-Log.
- Nach einem Ausfall des Servers kommt genau eine Meldung „… wieder erreichbar“; während des Ausfalls kein Meldeversuch.
- Debug-Meldungen nur bei eingeschaltetem Schalter; ein umgeschalteter Schalter gilt spätestens nach einer Minute.
- 404: ein Versuch, danach nur lokal; 429: Pause; gleiche Meldungen entdoppelt; höchstens 20 je Minute.
- Demo ohne Meldungen.

## Berührte Dateien/Funktionen
`SpargelPoll.html`: reportToServer, setWidgetDebug, refreshWidgetSettings, startWidgetSettings, shortTitle, reportFallback, warnPollOnce, checkForActivePoll, handlePollFromAPI, triggerPollEnded, keepOrGiveUp, init. Test: `test/widget-test.js` (Teile 18–22 und Ergänzungen in 1, 4 und 11).

## Status
umgesetzt in 1.2.0. Geprüft gegen Attrappen im Headless-Browser; real offen.
