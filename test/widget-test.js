// Ablauftest für SpargelPoll.html im Headless-Chromium.
// Server (/token, /api/twitch/poll/current) und Twitch Helix (/polls, /chat/messages) werden per Playwright abgefangen
// und nachgebildet; es geht keine Anfrage an echte Server. Die Uhr ist künstlich (page.clock), Wartezeiten laufen im Zeitraffer.
// Start: node test/widget-test.js   (braucht Playwright: npm install, einmalig npx playwright install chromium)
// Ausgabe: OK …/FAIL …, Exit-Code 1 bei Fehlern.

const path = require('path');
const { chromium } = require('playwright');

// WIDGET=<Pfad> prüft eine andere Fassung, z. B. einen Entwurf: WIDGET=entwuerfe/SpargelPoll-1.0.html node test/widget-test.js
const FILE = 'file://' + path.resolve(__dirname, '..', process.env.WIDGET || 'SpargelPoll.html');
const T0 = new Date('2026-11-14T20:00:00Z').getTime();
const CORS = { 'Access-Control-Allow-Origin': '*' };
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'OK   ' : 'FAIL ') + msg); if (!cond) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Stand wie GET /api/twitch/poll/current (Server-Spec wetten-abstimmungen.md, Schritt 2); extra Feld prüft, dass Unbekanntes nicht stört
function serverPoll(o) {
  return {
    pollId: o.id || 'poll1', title: o.title || 'Welches Boot nehmen wir heute?', status: o.status || 'ACTIVE',
    choices: (o.votes || [0, 0, 0]).map((v, i) => ({ id: 'c' + i, title: ['Typ VII', 'Typ IX', 'Typ XXI', 'Typ II', 'Typ XIV'][i], votes: v, channelPointsVotes: 0, bitsVotes: 0 })),
    channelPointsVoting: { isEnabled: false, amountPerVote: 0 }, bitsVoting: { isEnabled: false, amountPerVote: 0 },
    startedAt: new Date(o.now - 10000).toISOString(), endsAt: new Date(o.now + (o.left || 60) * 1000).toISOString(),
    endedAt: null, duration: (o.left || 60) + 10, updatedAt: new Date(o.now).toISOString(), kuenftigesFeld: { x: 1 }
  };
}

// Helix GET /polls (nur für den Legacy-Rückfall)
function helixPoll(o) {
  return {
    id: o.id || 'poll1', title: o.title || 'Helix-Abstimmung', status: o.status || 'ACTIVE',
    choices: (o.votes || [0, 0]).map((v, i) => ({ id: 'h' + i, title: 'Antwort ' + (i + 1), votes: v })),
    started_at: new Date(o.now - 10000).toISOString(), duration: 70
  };
}

async function open(browser, state, query) {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const page = await ctx.newPage();
  state.tokenCalls = 0; state.serverCalls = 0; state.helixCalls = 0; state.chat = []; state.console = []; state.urls = [];
  page.on('request', r => { if (!r.url().startsWith('file:')) state.urls.push(r.url()); });
  page.on('console', m => state.console.push(m.text()));
  page.on('pageerror', e => state.console.push('PAGEERROR ' + e.message));
  await page.clock.install({ time: T0 });
  await page.route('http://localhost:3000/token**', route => {
    state.tokenCalls++;
    if (state.authDown) return route.abort();
    route.fulfill({ status: 200, contentType: 'application/json', headers: CORS,
      body: JSON.stringify({ access_token: 'tok', client_id: 'cid', broadcaster_id: '123', expires_at: new Date(T0 + 3600000).toISOString() }) });
  });
  await page.route('http://localhost:3000/api/twitch/poll/current**', route => {
    state.serverCalls++;
    if (state.serverDown) return route.abort();
    if (state.oldServer) return route.fulfill({ status: 404, body: 'Cannot GET', headers: CORS });
    route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(state.poll || { status: 'WAITING' }) });
  });
  // Meldungen und Debug-Schalter (1.2.0, Server-Spec widget-meldungen.md); noWidgetLog = älterer Server (404)
  state.widgetLog = []; state.widgetLogTries = 0; state.settingsCalls = 0;
  await page.route('http://localhost:3000/api/widget/log**', route => {
    const req = route.request();
    state.widgetLogTries++;
    if (state.noWidgetLog) return route.fulfill({ status: 404, body: 'Cannot POST', headers: CORS });
    const body = JSON.parse(req.postData() || '{}');
    state.widgetLog.push(Object.assign({}, body, { url: req.url(), contentType: req.headers()['content-type'] || '' }));
    if (state.widgetLog429) {
      state.widgetLog429 = false;
      return route.fulfill({ status: 429, contentType: 'application/json', headers: CORS, body: JSON.stringify({ error: 'zu viele', retryAfterS: 30, debug: !!state.widgetDebug }) });
    }
    route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ ok: true, shown: body.level !== 'debug' || !!state.widgetDebug, debug: !!state.widgetDebug }) });
  });
  await page.route('http://localhost:3000/api/widget/settings**', route => {
    state.settingsCalls++;
    if (state.noWidgetLog) return route.fulfill({ status: 404, body: 'Cannot GET', headers: CORS });
    route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ client: 'spargelpoll', debug: !!state.widgetDebug }) });
  });
  await page.route('https://api.twitch.tv/helix/polls**', route => {
    state.helixCalls++;
    route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ data: state.helix ? [state.helix] : [] }) });
  });
  await page.route('https://api.twitch.tv/helix/chat/messages', route => {
    state.chat.push(JSON.parse(route.request().postData() || '{}'));
    route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ data: [{ message_id: 'm1', is_sent: true }] }) });
  });
  await page.route('https://api.twitch.tv/helix/users**', route => route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: '{"data":[{"id":"123"}]}' }));
  await page.goto(FILE + (query || ''));
  // Zähler für Endsequenzen (gestartete triggerPollEnded) und Sound; Sound selbst wird nicht abgespielt.
  // Unabhängig von der Darstellung, damit dieselbe Testreihe auch Entwürfe prüft.
  await page.evaluate(() => {
    window.__overlays = 0; window.__sounds = 0;
    const orig = triggerPollEnded;
    triggerPollEnded = function(p) { if (!pollEndedInProgress) window.__overlays++; return orig(p); };
    playResultSound = function() { window.__sounds++; };
  });
  return page;
}

// Zeit vorspulen; zwischendurch echte Pausen, damit abgefangene Anfragen beantwortet werden
async function advance(page, ms) {
  for (let t = 0; t < ms; t += 500) { await page.clock.runFor(Math.min(500, ms - t)); await sleep(25); }
}
const now = page => page.evaluate(() => Date.now());
const visible = page => page.evaluate(() => document.getElementById('widgetContainer').classList.contains('visible'));
const text = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); return e ? e.textContent : null; }, sel);
const counts = page => page.evaluate(() => ({ overlays: window.__overlays, sounds: window.__sounds }));
// Restzeit in Sekunden, ob als „55“ oder als „0:55“ angezeigt
const seconds = t => { const m = String(t || '').match(/(?:(\d+):)?(\d+)\s*$/); return m ? (Number(m[1] || 0) * 60 + Number(m[2])) : NaN; };
const connected = page => page.evaluate(() => document.getElementById('statusIndicator').classList.contains('connected'));

(async () => {
  const browser = await chromium.launch();

  // 1) Normalablauf über den Server: WAITING, ACTIVE, Aktualisierung, COMPLETED, danach ARCHIVED
  {
    const st = {};
    const page = await open(browser, st);
    await advance(page, 1000);
    ok(st.tokenCalls === 0, '1.1.0: Start ohne /token-Abruf bei aktuellem Server (Issue #5)');
    ok(st.serverCalls >= 1, 'Start: Abstimmung vom Server abgefragt');
    ok(!(await visible(page)), 'WAITING: Widget ausgeblendet');
    st.poll = serverPoll({ now: await now(page), votes: [0, 0, 0] });
    await advance(page, 5000);
    ok(await visible(page), 'ACTIVE: Widget sichtbar');
    ok((await page.locator('.poll-option').count()) === 3, 'ACTIVE: drei Spargelstangen');
    ok((await text(page, '#pollQuestion')) === 'Welches Boot nehmen wir heute?', 'ACTIVE: Frage angezeigt');
    const t1 = seconds(await text(page, '#timer'));
    ok(t1 > 50 && t1 <= 60, 'ACTIVE: Timer aus endsAt (' + t1 + ' s)');
    await page.evaluate(() => { window.__firstBar = document.querySelector('.poll-option'); });
    st.poll = serverPoll({ now: await now(page) - 6000, votes: [5, 3, 2] });
    await advance(page, 2500);
    ok((await text(page, '.label-group .option-percentage')) === '50%', 'Aktualisierung: neue Prozentwerte');
    ok(await page.evaluate(() => window.__firstBar === document.querySelector('.poll-option')), 'Aktualisierung: kein Neuaufbau der Stangen');
    ok(await page.evaluate(() => {
      const bar = document.querySelector('.poll-option');
      const segs = bar.querySelectorAll('.spargel-mitte').length;
      if (segs) return segs === 5;                                                        // bis 0.9.5: ein Mittelteil je 10 %
      return getComputedStyle(bar).getPropertyValue('--h').trim() === stalkHeight(50) + 'px'; // ab 1.0: Höhe nach Prozent
    }), 'Aktualisierung: Stangenlänge entspricht 50 %');
    ok(st.helixCalls === 0, 'Kein GET /helix/polls');
    st.poll = Object.assign({}, st.poll, { status: 'COMPLETED', endedAt: new Date(await now(page)).toISOString() });
    await advance(page, 2000);
    ok((await counts(page)).overlays === 1, 'COMPLETED: Endsequenz gestartet');
    ok((await text(page, '#statusChip')).includes('Beendet'), '1.0: Statusschild „Beendet“');
    await advance(page, 1500);
    ok(await page.evaluate(() => document.getElementById('winnerAnnouncement').classList.contains('visible')), '1.0: Ergebnis-Banner sichtbar');
    ok((await text(page, '#bannerLabel')) === 'Ergebnis' && (await text(page, '#bannerText')).includes('»Typ VII« gewinnt mit 50 %'), '1.0: Banner nennt den Sieger');
    ok(await page.evaluate(() => {
      const cols = Array.from(document.querySelectorAll('.poll-option'));
      return cols[0].classList.contains('winner') && cols.slice(1).every(c => c.classList.contains('dim') && !c.classList.contains('winner'));
    }), '1.0: Sieger hervorgehoben, übrige abgedunkelt');
    await sleep(1000); // Übergang der Stangenhöhe läuft in Echtzeit
    const rays = await page.evaluate(() => {
      const col = document.querySelector('.poll-option.winner');
      const r = col.querySelector('.winner-tip-deco').getBoundingClientRect(), t = col.querySelector('.tip').getBoundingClientRect();
      return { dx: (r.left + r.width / 2) - (t.left + t.width * 61 / 112), dy: (r.top + r.height / 2) - (t.top + 30) };
    });
    ok(Math.abs(rays.dx) <= 2 && Math.abs(rays.dy) <= 3, `1.0.1: Strahlenkranz mittig auf dem Spargelkopf (Abweichung ${rays.dx.toFixed(1)} / ${rays.dy.toFixed(1)} px)`);
    ok(await page.evaluate(() => window.__firstBar === document.querySelector('.poll-option')), '1.0: Endsequenz ohne Neuaufbau der Stangen');
    st.poll = Object.assign({}, st.poll, { status: 'ARCHIVED' });
    await advance(page, 14000);
    let c = await counts(page);
    ok(c.overlays === 1, 'ARCHIVED nach COMPLETED: keine zweite Endsequenz');
    ok(c.sounds === 1, 'Sound genau einmal');
    ok(!(await visible(page)), 'Nach der Endsequenz ausgeblendet');
    await advance(page, 10000);
    c = await counts(page);
    ok(c.overlays === 1 && c.sounds === 1, 'ARCHIVED bleibt stehen: nichts wiederholt');
    ok(st.chat.length === 0, 'Vorgabe: Widget sendet keine Chat-Zeile');
    ok(st.tokenCalls === 0, 'Kein /token-Abruf während und nach der Endsequenz (Issue #5)');
    ok(st.console.some(l => l.includes('sendet der Server') && l.includes('Den längsten Spargel hat "Typ VII" mit 50 Prozent')), 'Ergebniszeile nur im Log, Text wie bisher');
    const ver = await page.evaluate(() => WIDGET_VERSION);
    ok(st.widgetLog.some(m => m.level === 'info' && m.message.startsWith('SpargelPoll ' + ver + ' gestartet')), '1.2.0: Start mit Version im Server-Log');
    ok(st.widgetLog.every(m => m.contentType.includes('application/json') && m.url.includes('client=spargelpoll&client_version=' + ver)), '1.2.0: Meldungen als JSON mit Kennung');
    ok(st.settingsCalls >= 1, '1.2.0: Debug-Schalter beim Start gelesen');
    ok(!st.widgetLog.some(m => m.level === 'debug'), '1.2.0: Debug aus: keine Debug-Meldungen');
    ok(!st.console.some(l => l.startsWith('PAGEERROR')), 'Keine Skriptfehler');
    await page.context().close();
  }

  // 2) TERMINATED mit 0:0 → Endsequenz, Gleichstand, Sound einmal
  {
    const st = {};
    const page = await open(browser, st);
    await advance(page, 500);
    st.poll = serverPoll({ now: await now(page), votes: [0, 0] });
    await advance(page, 5500);
    st.poll = Object.assign({}, st.poll, { status: 'TERMINATED' });
    await advance(page, 6000);
    const c = await counts(page);
    ok(c.overlays === 1 && c.sounds === 1, 'TERMINATED: eine Endsequenz, Sound einmal');
    ok((await text(page, '#winnerAnnouncement')).includes('Gleichstand'), 'TERMINATED 0:0: Gleichstand-Banner');
    ok((await page.locator('.poll-option.winner').count()) === 0, '0:0: kein Sieger-Styling');
    ok((await page.locator('.poll-option.dim').count()) === 0, '0:0: keine Option abgedunkelt');
    await page.context().close();
  }

  // 3) Älterer Server (404) → Legacy-Rückfall auf GET /helix/polls
  {
    const st = { oldServer: true };
    const page = await open(browser, st);
    st.helix = helixPoll({ now: T0, votes: [3, 1] });
    await advance(page, 4500);
    ok(st.serverCalls === 1, '404: Server-Adresse nur einmal versucht');
    ok(st.tokenCalls === 1, '1.1.0: Token erst für den Rückfall, genau einmal');
    ok(st.helixCalls >= 1, '404: Rückfall auf GET /helix/polls');
    ok(await visible(page), '404: Abstimmung aus Helix angezeigt');
    ok((await text(page, '.label-group .option-percentage')) === '75%', '404: Werte aus Helix');
    ok(st.console.some(l => l.includes('Rückfall')), '404: Rückfall im Log');
    st.helix = Object.assign({}, st.helix, { status: 'COMPLETED' });
    await advance(page, 3000);
    ok((await counts(page)).overlays === 1, '404: Endsequenz auch im Rückfall');
    await page.context().close();
  }

  // 4) Server während laufender Abstimmung nicht erreichbar, danach wieder da
  {
    const st = {};
    const page = await open(browser, st);
    await advance(page, 500);
    st.poll = serverPoll({ now: await now(page), votes: [2, 2, 1] });
    await advance(page, 5500);
    st.serverDown = true;
    await advance(page, 6000);
    ok(await visible(page), 'Server weg: Abstimmung bleibt sichtbar');
    ok((await page.locator('.poll-option').count()) === 3, 'Server weg: letzter Stand bleibt');
    ok(!(await connected(page)), 'Server weg: Statuspunkt rot');
    ok(st.console.filter(l => l.includes('Abfrage fehlgeschlagen')).length === 1, 'Server weg: Warnung nur einmal');
    st.serverDown = false;
    st.poll = serverPoll({ now: await now(page) - 12000, votes: [6, 2, 2] });
    await advance(page, 2500);
    ok(await connected(page), 'Server wieder da: Statuspunkt grün');
    ok((await text(page, '.label-group .option-percentage')) === '60%', 'Server wieder da: Aktualisierung läuft weiter');
    ok(st.widgetLog.filter(m => m.level === 'warn' && m.message.includes('wieder erreichbar')).length === 1, '1.2.0: „Server war nicht erreichbar … wieder erreichbar“ genau einmal gemeldet');
    ok(!st.widgetLog.some(m => m.message.includes('Abfrage fehlgeschlagen')), '1.2.0: kein Meldeversuch, solange der Server weg ist');
    await page.context().close();
  }

  // 5) Kurzes WAITING nach Server-Neustart während einer Abstimmung; danach dauerhaft ohne Stand
  {
    const st = {};
    const page = await open(browser, st);
    await advance(page, 500);
    st.poll = serverPoll({ now: await now(page), votes: [1, 1, 1], left: 20 });
    await advance(page, 5500);
    st.poll = { status: 'WAITING' };
    await advance(page, 4000);
    ok(await visible(page), 'WAITING während Abstimmung: bleibt sichtbar');
    await advance(page, 50000);
    ok(!(await visible(page)), 'Dauerhaft WAITING nach Ablauf + 30 s: ausgeblendet');
    ok((await counts(page)).overlays === 0, 'Dauerhaft WAITING: keine Endsequenz erfunden');
    await page.context().close();
  }

  // 6) Neuladen während laufender Abstimmung
  {
    const st = {};
    st.poll = serverPoll({ now: T0, votes: [7, 3], left: 45 });
    const page = await open(browser, st);
    await advance(page, 1500);
    ok(await visible(page), 'Neuladen: laufende Abstimmung sofort sichtbar');
    ok((await text(page, '.label-group .option-percentage')) === '70%', 'Neuladen: aktueller Stand');
    const t = seconds(await text(page, '#timer'));
    ok(t > 40 && t <= 45, 'Neuladen: Restzeit aus endsAt (' + t + ' s)');
    await page.context().close();
  }

  // 7) Ungültige Serverantwort während einer Abstimmung
  {
    const st = {};
    const page = await open(browser, st);
    await advance(page, 500);
    st.poll = serverPoll({ now: await now(page), votes: [1, 0, 0] });
    await advance(page, 5500);
    st.poll = { status: 'ACTIVE', title: 'kaputt' };
    await advance(page, 4000);
    ok(await visible(page) && (await page.locator('.poll-option').count()) === 3, 'Antwort ohne pollId/choices: letzter Stand bleibt');
    ok(!st.console.some(l => l.startsWith('PAGEERROR')), 'Antwort ohne pollId/choices: kein Skriptfehler');
    await page.context().close();
  }

  // 8) Schalter WIDGET_CHAT_MESSAGE (ältere Server ohne Ergebniszeilen): genau eine Zeile beim Overlay-Ende
  {
    const st = {};
    const page = await open(browser, st);
    await page.evaluate(() => { CONFIG.WIDGET_CHAT_MESSAGE = true; });
    await advance(page, 500);
    st.poll = serverPoll({ now: await now(page), votes: [4, 4, 2] });
    await advance(page, 5500);
    st.poll = Object.assign({}, st.poll, { status: 'COMPLETED' });
    await advance(page, 2000);
    st.poll = Object.assign({}, st.poll, { status: 'ARCHIVED' });
    await advance(page, 14000);
    ok(st.chat.length === 1, 'Schalter an: genau eine Chat-Zeile, auch mit ARCHIVED');
    ok(st.tokenCalls === 1, '1.1.0: Token erst für den eigenen Versand, genau einmal');
    ok(st.chat[0] && st.chat[0].message.includes('Gleichstand') && st.chat[0].message.includes('"Typ VII" mit 40 Prozent der Stimmen sowie "Typ IX" mit 40 Prozent'), 'Schalter an: Gleichstand-Text wie bisher');
    await page.context().close();
  }

  // 9) Server beim Start nicht erreichbar → Start-Wiederholung wie bisher
  {
    const st = { serverDown: true };
    const page = await open(browser, st);
    await advance(page, 500);
    ok((await text(page, '#pollQuestion')) === 'Auth-Server nicht erreichbar!', 'Start ohne Server: Hinweis angezeigt');
    st.serverDown = false;
    st.poll = serverPoll({ now: await now(page) + 10000, votes: [1, 2] });
    await advance(page, 11000);
    ok(await visible(page), 'Start ohne Server: nach Wiederholung läuft die Abfrage');
    await page.context().close();
  }

  // 9b) /token nicht erreichbar, Server-Endpunkt schon: Das Widget läuft trotzdem (1.1.0)
  {
    const st = { authDown: true };
    st.poll = serverPoll({ now: T0, votes: [2, 1] });
    const page = await open(browser, st);
    await advance(page, 1500);
    ok(await visible(page) && st.tokenCalls === 0, '1.1.0: Anzeige ohne /token');
    await page.context().close();
  }

  // 10) Zwei Instanzen: beide zeigen an, keine sendet in der Vorgabe
  {
    const st1 = {}, st2 = {};
    const [p1, p2] = [await open(browser, st1), await open(browser, st2)];
    for (const [p, st] of [[p1, st1], [p2, st2]]) { await advance(p, 500); st.poll = serverPoll({ now: await now(p), votes: [2, 1] }); }
    for (const [p, st] of [[p1, st1], [p2, st2]]) { await advance(p, 5500); st.poll = Object.assign({}, st.poll, { status: 'COMPLETED' }); }
    for (const p of [p1, p2]) await advance(p, 13000);
    ok((await counts(p1)).overlays === 1 && (await counts(p2)).overlays === 1, 'Zwei Instanzen: je eine Endsequenz');
    ok(st1.chat.length + st2.chat.length === 0, 'Zwei Instanzen: keine Chat-Zeile vom Widget');
    await p1.context().close(); await p2.context().close();
  }

  // 11) Demo-Modus (0.9.5): ohne Server, Twitch und Chat; Ablauf wie im Stream
  {
    const st = {};
    const page = await open(browser, st, '?demo=zwei');
    await advance(page, 2000);
    ok(!(await visible(page)), 'Demo: vor dem Start unsichtbar');
    await advance(page, 6000);
    ok(await visible(page), 'Demo: Abstimmung sichtbar');
    ok((await text(page, '#pollQuestion')) === 'Tauchen oder auftauchen?', 'Demo: Beispiel „zwei“');
    await advance(page, 42000);
    ok((await counts(page)).overlays === 1, 'Demo: Endsequenz');
    await advance(page, 30000);
    const c = await counts(page);
    ok(c.overlays === 1 && c.sounds === 1, 'Demo: ARCHIVED ohne zweite Endsequenz, Ton einmal');
    ok(!(await visible(page)), 'Demo: danach ausgeblendet');
    ok(st.tokenCalls === 0 && st.serverCalls === 0 && st.helixCalls === 0 && st.chat.length === 0, 'Demo: keine Anfrage an Server oder Twitch, kein Chat');
    ok(st.widgetLogTries === 0 && st.settingsCalls === 0, 'Demo: keine Meldungen, kein Debug-Schalter');
    ok(!st.console.some(l => l.startsWith('PAGEERROR')), 'Demo: keine Skriptfehler');
    await page.context().close();
  }

  // 12) Demo „null“ mit always=1: dauerhaft sichtbar (AUTO_HIDE aus), 0:0 als Gleichstand; Abbruch-Beispiel endet früher
  {
    const st = {};
    const page = await open(browser, st, '?demo=null&always=1');
    await advance(page, 1000);
    ok(await visible(page), 'always=1: ohne Abstimmung sichtbar (AUTO_HIDE aus)');
    await advance(page, 55000);
    ok((await text(page, '#winnerAnnouncement')).includes('Gleichstand'), 'Demo 0:0: Gleichstand-Banner');
    await advance(page, 10000);
    ok(await visible(page), 'always=1: nach der Endsequenz weiter sichtbar');
    await page.context().close();
    const st2 = {};
    const p2 = await open(browser, st2, '?demo=abbruch');
    await advance(p2, 32000);
    ok((await counts(p2)).overlays === 1, 'Demo Abbruch: Endsequenz nach 27 s Laufzeit');
    await p2.context().close();
  }

  // 13) demo.html: lädt ohne Fehler und ohne Anfragen nach außen
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const errs = [], ext = [];
    page.on('pageerror', e => errs.push(e.message));
    page.on('request', r => { if (!r.url().startsWith('file:')) ext.push(r.url()); });
    await page.goto('file://' + path.resolve(__dirname, '..', 'demo.html'));
    await sleep(1500);
    ok(errs.length === 0, 'demo.html: keine Skriptfehler');
    ok(ext.length === 0, 'demo.html: keine Anfragen nach außen');
    ok((await page.frameLocator('#frameA').locator('#widgetContainer').count()) === 1, 'demo.html: Widget eingebunden');
    ok(await page.evaluate(() => getComputedStyle(document.getElementById('boxB')).display === 'none'), 'demo.html: ohne Entwurf nur ein Widget');
    await ctx.close();
  }

  // 15) Verspäteter Endstatus der vorigen Abstimmung während einer neuen (Stream 17.11.2026, 1.0.1)
  {
    const st = {};
    const page = await open(browser, st);
    await advance(page, 500);
    const old = serverPoll({ id: 'alt', title: 'Alte Abstimmung', now: await now(page) - 90000, votes: [9, 1] });
    st.poll = serverPoll({ id: 'neu', now: await now(page), votes: [1, 3, 0] });
    await advance(page, 5500);
    st.poll = Object.assign({}, old, { status: 'ARCHIVED' });
    await advance(page, 4000);
    ok((await counts(page)).overlays === 0, 'Fremder Endstatus: keine Endsequenz');
    ok(await visible(page) && (await text(page, '#pollQuestion')) === 'Welches Boot nehmen wir heute?', 'Fremder Endstatus: neue Abstimmung bleibt sichtbar');
    st.poll = serverPoll({ id: 'neu', now: await now(page) - 9500, votes: [1, 7, 2] });
    await advance(page, 2500);
    ok((await text(page, '.label-group .option-percentage')) !== null && (await page.evaluate(() => document.querySelectorAll('.option-percentage')[1].textContent)) === '70%', 'Fremder Endstatus: Aktualisierung läuft danach weiter');
    st.poll = Object.assign({}, st.poll, { status: 'COMPLETED' });
    await advance(page, 4000);
    ok((await counts(page)).overlays === 1 && (await text(page, '#bannerText')).includes('»Typ IX«'), 'Danach: eine Endsequenz mit dem Ergebnis der neuen Abstimmung');
    await page.context().close();
  }

  // 17) Zeitversatz der PC-Uhr (1.1.2, Issue #14): PC-Uhr geht 8 s nach, Twitch schließt in 30 s
  {
    const st = {};
    const page = await open(browser, st);
    await advance(page, 500);
    const pc = await now(page);
    st.poll = Object.assign(serverPoll({ now: pc + 8000, left: 30 }), { clockOffsetMs: 8000, clockOffsetAt: new Date(pc).toISOString() });
    await advance(page, 5500);
    const chip = () => page.evaluate(() => document.getElementById('statusChip').className);
    let t = seconds(await text(page, '#timer'));
    ok(t >= 23 && t <= 25, `Versatz +8 s: Restzeit nach Twitch-Zeit (${t} s statt 33 s ohne Ausgleich)`);
    await advance(page, 10000);
    t = seconds(await text(page, '#timer'));
    ok((await chip()).includes('pulse') && !(await chip()).includes('hurry'), `Versatz +8 s: pulsiert nach Twitch-Zeit (${t} s)`);
    await advance(page, 5000);
    ok((await chip()).includes('hurry'), 'Versatz +8 s: rot nach Twitch-Zeit');
    st.poll = Object.assign({}, st.poll, { clockOffsetMs: 0 });
    await advance(page, 2500);
    t = seconds(await text(page, '#timer'));
    ok(t >= 13 && t <= 15, `Neuer Versatz gilt ab der nächsten Abfrage (${t} s)`);
    await page.context().close();
  }
  for (const [label, extra] of [['fehlt', {}], ['null', { clockOffsetMs: null, clockOffsetAt: null }], ['keine Zahl', { clockOffsetMs: '8000' }], ['über 20 s', { clockOffsetMs: 25000 }]]) {
    const st = {};
    const page = await open(browser, st);
    await advance(page, 500);
    st.poll = Object.assign(serverPoll({ now: await now(page), left: 30 }), extra);
    await advance(page, 5500);
    const t = seconds(await text(page, '#timer'));
    ok(t >= 24 && t <= 26, `Versatz ${label}: kein Ausgleich (${t} s)`);
    await page.context().close();
  }

  // 18) Debug-Modus (1.2.0): Ablauf je Abstimmung als Debug-Meldungen
  {
    const st = { widgetDebug: true };
    const page = await open(browser, st);
    await advance(page, 500);
    st.poll = serverPoll({ now: await now(page), votes: [3, 1, 0], left: 20 });
    await advance(page, 5500);
    st.poll = Object.assign({}, st.poll, { status: 'COMPLETED' });
    await advance(page, 14000);
    const dbg = st.widgetLog.filter(m => m.level === 'debug').map(m => m.message);
    ok(dbg.some(m => m.startsWith('Abstimmung erkannt: „Welches Boot nehmen wir heute?“, 3 Optionen')), 'Debug: Abstimmung erkannt');
    ok(dbg.some(m => m.startsWith('Abstimmung beendet (COMPLETED)') && m.endsWith('4 Stimmen')), 'Debug: Ende mit Status und Stimmen');
    ok(dbg.some(m => m === 'Ergebnis: Sieger „Typ VII“ mit 75 %'), 'Debug: Ergebnis');
    ok(dbg.some(m => m.startsWith('Ergebnis ausgeblendet')), 'Debug: ausgeblendet');
    ok(st.widgetLog.some(m => m.level === 'info' && m.message.includes('Debug-Meldungen an')), 'Debug: Startmeldung nennt den Debug-Modus');
    await page.context().close();
  }

  // 19) Debug-Schalter wird etwa jede Minute neu gelesen
  {
    const st = {};
    const page = await open(browser, st);
    await advance(page, 1500);
    ok(!(await page.evaluate(() => widgetDebug)), 'Schalter: anfangs aus');
    st.widgetDebug = true;
    await advance(page, 61000);
    ok(st.settingsCalls >= 2 && (await page.evaluate(() => widgetDebug)), 'Schalter: nach einer Minute an');
    await page.context().close();
  }

  // 20) Älterer Server ohne Meldungs-Endpunkt (404): einmal versucht, danach nur lokal
  {
    const st = { noWidgetLog: true };
    const page = await open(browser, st);
    await advance(page, 1500);
    await page.evaluate(() => { reportToServer('warn', 'eins'); reportToServer('warn', 'zwei'); });
    await sleep(100);
    await advance(page, 62000);
    ok(st.widgetLogTries === 1, `404: Meldungs-Endpunkt nur einmal versucht (${st.widgetLogTries})`);
    ok(st.settingsCalls === 1, '404: Debug-Schalter danach nicht mehr abgefragt');
    ok(!st.console.some(l => l.startsWith('PAGEERROR')), '404: kein Skriptfehler');
    await page.context().close();
  }

  // 21) 429: Pause bis retryAfterS, danach wieder Meldungen
  {
    const st = { widgetLog429: true };
    const page = await open(browser, st);
    await advance(page, 1500);
    await page.evaluate(() => reportToServer('warn', 'während der Pause'));
    await sleep(100);
    ok(st.widgetLog.length === 1, '429: während der Pause nichts gesendet');
    await advance(page, 31000);
    await page.evaluate(() => reportToServer('warn', 'nach der Pause'));
    await sleep(100);
    ok(st.widgetLog.length === 2 && st.widgetLog[1].message === 'nach der Pause', '429: nach retryAfterS wieder gesendet');
    await page.context().close();
  }

  // 22) Entdoppeln und höchstens 20 Meldungen je Minute
  {
    const st = {};
    const page = await open(browser, st);
    await advance(page, 1500);
    await page.evaluate(() => {
      for (let i = 0; i < 3; i++) reportToServer('warn', 'gleiche Meldung');
      for (let i = 0; i < 30; i++) reportToServer('info', 'Meldung ' + i);
    });
    await sleep(300);
    ok(st.widgetLog.filter(m => m.message === 'gleiche Meldung').length === 1, 'Gleiche Meldung nur einmal');
    ok(st.widgetLog.length === 20, `Höchstens 20 je Minute (${st.widgetLog.length})`);
    await page.context().close();
  }

  // 14) Statusschild (1.0): pulsiert in den letzten 15 s, rot in den letzten 10 s
  {
    const st = {};
    st.poll = serverPoll({ now: T0, votes: [1, 2], left: 20 });
    const page = await open(browser, st);
    await advance(page, 1500);
    const chip = () => page.evaluate(() => document.getElementById('statusChip').className);
    ok(!(await chip()).includes('pulse'), 'Schild: bei 18 s noch ruhig');
    await advance(page, 6000);
    ok((await chip()).includes('pulse') && !(await chip()).includes('hurry'), 'Schild: bei 12 s pulsierend');
    await advance(page, 4000);
    ok((await chip()).includes('hurry'), 'Schild: bei 8 s rot');
    await page.context().close();
  }

  // 16) Kennung am Server (1.1.1, Issue #11, Server-Spec verbraucher-kennung.md): client und client_version an jeder Anfrage an den Server,
  //     nicht an Twitch. Die Nachbildung übergeht die Parameter wie ein älterer Server; alle übrigen Tests laufen damit wie bisher.
  {
    const ident = (u, v) => { const q = new URL(u).searchParams; return q.get('client') === 'spargelpoll' && q.get('client_version') === v; };
    const st = {};
    st.poll = serverPoll({ now: T0, votes: [2, 1] });
    const page = await open(browser, st);
    await advance(page, 3000);
    const version = await page.evaluate(() => WIDGET_VERSION);
    const server = st.urls.filter(u => u.startsWith('http://localhost:3000/'));
    ok(server.length >= 2 && server.every(u => ident(u, version)), `Kennung: alle ${server.length} Abfragen beim Server mit client=spargelpoll&client_version=${version}`);
    ok(/^[0-9A-Za-z.+-]{1,32}$/.test(version), 'Kennung: Version erfüllt die Regel der Server-Spec');
    ok(await visible(page), 'Kennung: Abstimmung wird trotz Zusatzparametern angezeigt');
    await page.context().close();

    // Älterer Server (404): Legacy-Rückfall mit /token; /token trägt die Kennung, Twitch nicht
    const st2 = { oldServer: true };
    st2.helix = helixPoll({ now: T0, votes: [1, 1] });
    const p2 = await open(browser, st2);
    await advance(p2, 3000);
    const tok = st2.urls.filter(u => u.startsWith('http://localhost:3000/token'));
    const twitch = st2.urls.filter(u => u.startsWith('https://api.twitch.tv/'));
    ok(tok.length >= 1 && tok.every(u => ident(u, version)), 'Kennung: /token im Legacy-Rückfall mit Name und Version');
    ok(twitch.length >= 1 && twitch.every(u => !/[?&]client(_version)?=/.test(u)), 'Kennung: Anfragen an Twitch ohne Kennung');
    await p2.context().close();
  }

  await browser.close();
  console.log(fails ? `\n${fails} FAIL` : '\n0 FAIL');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
