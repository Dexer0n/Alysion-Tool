// Browser test against tests/dev-server.mjs + demo seed. Usage: npm run test:ui (resets demo data first)
// or: node tests/ui.cjs [outdir]  -- the demo data must be fresh; the test changes it.
const { chromium } = require('playwright');
const path = require('path');
const BASE = process.env.BASE || 'http://localhost:8787';
const OUT = process.argv[2] || path.join(__dirname, 'shots');
require('fs').mkdirSync(OUT, { recursive: true });

const uid = (i) => '00000000-0000-0000-0000-' + String(i).padStart(12, '0');
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function session(i) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = `${b64({ alg: 'HS256' })}.${b64({ sub: uid(i), role: 'authenticated', exp, aud: 'authenticated' })}.sig`;
  return { access_token: token, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: exp,
    user: { id: uid(i), aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } };
}

const errors = [];
const external = [];   // requests to any other site: the pages must not make any (privacy: no third parties)
let browser;
async function pageAs(i, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, ...opts });
  if (i) await ctx.addInitScript((s) => { if (location.protocol === 'http:') localStorage.setItem('sb-localhost-auth-token', s); }, JSON.stringify(session(i)));
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[u${i}] ${m.text()}`); });
  page.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !/^(data|blob|about):/.test(u)) external.push(`[u${i}] ${u}`); });
  page.on('pageerror', (e) => errors.push(`[u${i}] pageerror ${e.stack}`));
  return page;
}
async function go(page, hash) {
  if (page.url().startsWith(BASE)) await page.goto('about:blank');   // force a fresh load even for the same hash
  await page.goto(`${BASE}/${hash}`);
  await page.waitForFunction(() => !document.querySelector('#app .loading'));
  await page.waitForTimeout(150);
}
const shot = (page, name, full = true) => page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: full });
function expect(cond, msg) { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); }

(async () => {
  try { await fetch(BASE + '/js/config.js'); } catch {
    console.error(`Dev server not reachable at ${BASE}. Start it in another terminal with: npm run dev`);
    process.exit(1);
  }
  browser = await chromium.launch();

  // anonymous
  let p = await pageAs(null);
  await go(p, '#/');
  expect(await p.isVisible('#signin'), 'anonymous sees Discord sign-in');
  expect((await p.locator('.tc').count()) >= 3, 'home lists open/live tournaments');
  await shot(p, '01-home-anon', false);
  await go(p, '#/t/1');
  expect((await p.locator('.placements li').count()) === 10, 'finished DE shows 10 placements');
  await shot(p, '02-double-elim-finished');
  await go(p, '#/ladder');
  expect((await p.locator('.lb tbody tr').count()) >= 10, 'ladder lists rated players');
  expect((await p.locator('img.av').count()) === 0 && (await p.locator('.lb .av-i').count()) >= 10, 'initials instead of Discord pictures, even where a link is stored');
  expect(!(await p.isVisible('th:text("Win %")')) && !(await p.isVisible('th:text("W–L")')), 'ladder shows no win/loss records');
  await shot(p, '03-ladder');
  await go(p, '#/ladder/points');
  expect(await p.locator('#season').isVisible(), 'season points selector');
  await p.close();

  // organizer creates a tournament through the form
  const org = await pageAs(2);
  await go(org, '#/tournaments/new');
  await org.fill('input[name=name]', 'UI Test Cup');
  await org.fill('textarea[name=description]', 'Created by the browser test.');
  await org.selectOption('select[name=format]', 'swiss');
  expect(await org.isVisible('#league'), 'league points fieldset shows for swiss');
  await org.selectOption('select[name=format]', 'single_elim');
  await org.selectOption('select[name=best_of]', '1');
  await org.click('button[type=submit]');
  await org.waitForURL(/#\/t\/\d+$/);
  const tid = org.url().match(/#\/t\/(\d+)/)[1];
  await org.waitForSelector('.t-title h1');
  expect((await org.textContent('.t-title h1')) === 'UI Test Cup', `tournament ${tid} created via form`);

  // three players join through the UI
  for (const i of [3, 4, 5]) {
    const pl = await pageAs(i);
    await go(pl, `#/t/${tid}`);
    await pl.click('#join');
    await pl.waitForSelector('#leave');
    await pl.close();
  }
  await go(org, `#/t/${tid}`);
  expect((await org.locator('.plist li').count()) === 3, 'three players registered');
  // check-in (migration 006): two players check in themselves, the organizer checks in the third
  await org.click('#checkin-open');
  await org.waitForSelector('#checkin-close');
  for (const i of [3, 4]) {
    const pl = await pageAs(i);
    await go(pl, `#/t/${tid}`);
    await pl.click('#checkin');
    await pl.waitForSelector('#uncheck');
    await pl.close();
  }
  await go(org, `#/t/${tid}`);
  expect((await org.locator('.plist .chip.ok').count()) === 2, 'players check themselves in');
  await shot(org, '04-registration-organizer');
  await org.click('#start');
  await org.waitForSelector('dialog[open] #yes');
  expect((await org.textContent('dialog[open]')).includes('Start without 1 player'), 'starting warns about players not checked in');
  await org.click('dialog[open] [data-close]');
  await org.click('[data-ci][data-in="1"]');
  await org.waitForFunction(() => document.querySelectorAll('.plist .chip.ok').length === 3);
  expect(true, 'organizer checks a player in');
  await org.click('#start');
  await org.waitForSelector('.bk');
  expect((await org.locator('.bk-col').count()) === 2, 'bracket of 2 rounds generated');
  // deadline for the open matches
  await org.click('#deadline-form button[type=submit]');
  await org.waitForSelector('#toast.show');
  await org.waitForSelector('.mc-note:has-text("Play by")');
  expect(true, 'organizer sets a deadline, shown on open matches');

  // a player reports, opponent confirms
  const ready = await org.evaluate(async (t) => {
    const r = await fetch(`/rest/v1/matches?select=id,p1,p2&tournament_id=eq.${t}&status=eq.ready`);
    return (await r.json())[0];
  }, tid);
  const idx = (u) => parseInt(u.slice(-12), 10);
  const a = await pageAs(idx(ready.p1));
  await go(a, '#/matches');
  await a.click(`[data-act=report][data-id="${ready.id}"]`);
  await a.click('.opt >> text=I won 1–0');
  await a.waitForSelector('#toast.show');
  expect((await a.textContent('#toast')).includes('Waiting for your opponent'), 'first report awaits opponent');
  await a.waitForTimeout(400);
  await shot(a, '05-my-matches');
  const b = await pageAs(idx(ready.p2));
  await go(b, `#/t/${tid}`);
  expect((await b.textContent('.panel.yours')).includes('reported 1–0'), 'opponent sees pending report');
  await b.click(`.panel.yours [data-act=report][data-id="${ready.id}"]`);
  await b.click('.opt >> text=I lost 0–1');
  await b.waitForSelector('#toast.show');
  expect((await b.textContent('#toast')).includes('confirmed'), 'matching reports confirm the match');
  await go(b, `#/t/${tid}`);
  expect((await b.locator('.mc-completed').count()) >= 1, 'bracket shows completed match');

  // organizer resolves the dispute in tournament 4
  await go(org, '#/t/4');
  expect(await org.isVisible('.manage .warn'), 'organizer sees dispute warning');
  expect(await org.isVisible('.mc-note.warn:has-text("Overdue since")') && await org.isVisible('.manage .warn:has-text("past the deadline")'), 'overdue match flagged');
  await shot(org, '06-single-elim-dispute');
  await org.click('.mc-disputed [data-act=resolve]');
  await org.locator('.opt').first().click();
  await org.waitForSelector('#toast.show');
  await go(org, '#/t/4');
  expect((await org.locator('.mc-disputed').count()) === 0, 'dispute resolved by organizer');

  // swiss live + profile + admin
  await go(org, '#/t/3');
  expect((await org.locator('.tbl tbody tr').count()) === 13, 'swiss standings list 13 players');
  await shot(org, '07-swiss-live');
  const adm = await pageAs(1);
  await go(adm, `#/p/${uid(3)}`);
  expect(await adm.isVisible('#challenge'), 'challenge button on other profile');
  await shot(adm, '08-profile');
  // private records (migration 004): admin and owner see them, other players don't
  expect(/^\d+–\d+$/.test(await adm.textContent('.stats div:nth-child(2) .v')), 'admin sees another player\'s record');
  expect(await adm.isVisible('.trend') && await adm.isVisible('text=Recent matches'), 'admin sees trend and match list');
  await go(org, `#/p/${uid(3)}`);
  expect(!(await org.isVisible('text=Record')) && !(await org.isVisible('.trend')) && !(await org.isVisible('text=Recent matches')),
    'other players can\'t see record, trend or match list');
  expect(await org.isVisible('.stats') && await org.isVisible('text=Tournaments'), 'rating and tournaments stay public');
  await go(org, `#/p/${uid(2)}`);
  expect(/^\d+–\d+$/.test(await org.textContent('.stats div:nth-child(2) .v')) && await org.isVisible('.trend'), 'own profile shows record and trend');
  await go(adm, '#/admin/roles');
  expect((await adm.$eval(`select[data-user="${uid(1)}"]`, (el) => el.options[el.selectedIndex].text)) === 'Admin', 'own role shows as Admin');
  expect((await adm.$eval(`select[data-user="${uid(6)}"]`, (el) => [...el.options].map((o) => o.text).join(','))) === 'Player,Organizer,Admin', 'role labels capitalized');
  await adm.selectOption(`select[data-user="${uid(6)}"]`, 'organizer');
  await adm.waitForSelector('#toast.show');
  expect((await adm.textContent('#toast')).includes('Role updated'), 'admin changes a role');

  // players can't reach admin tools
  const plain = await pageAs(7);
  await go(plain, '#/admin');
  expect((await plain.textContent('#app')).includes('Admins only'), 'admin page hidden from players');
  await go(plain, '#/tournaments/new');
  expect((await plain.textContent('#app')).includes('Organizer role needed'), 'create page gated');

  // decks: a player enters a deck for an upcoming event (Spring Showdown, id 5; u4 is registered)
  const d4 = await pageAs(4);
  await go(d4, '#/t/5');
  await d4.fill('#deck-form input[name=deck]', 'Test Deck Alpha');
  await d4.click('#deck-form button[type=submit]');
  await d4.waitForSelector('#toast.show');
  await go(d4, '#/t/5');
  expect((await d4.inputValue('#deck-form input[name=deck]')) === 'Test Deck Alpha', 'player saves a deck');
  const d5 = await pageAs(5);
  await go(d5, '#/t/5');
  expect(!(await d5.textContent('.plist')).includes('Test Deck Alpha'), 'other players cannot see the deck before the event');
  await go(adm, '#/t/5');
  expect((await adm.textContent('.plist')).includes('Test Deck Alpha'), 'admin sees decks during registration');
  const pub = await pageAs(null);
  await go(pub, '#/t/3');
  expect((await pub.locator('.deck').count()) === 0, 'no decks shown for a live event');
  await go(pub, '#/t/1');
  expect((await pub.locator('.placements .deck').count()) >= 5, 'decks revealed in finished event placements');

  // admin analytics
  await go(adm, '#/admin');
  expect((await adm.locator('.tile').count()) === 6, 'analytics overview tiles');
  expect((await adm.locator('.bar-row').count()) === 12, 'weekly activity chart');
  await shot(adm, '14-admin-overview');
  await go(adm, '#/admin/players');
  const prow = await adm.locator('.an tbody tr').count();
  expect(prow >= 13, `player stats table (${prow} rows)`);
  await adm.click('.th-btn[data-k="matches"]');
  const firstMatches = await adm.locator('.an tbody tr:first-child td:nth-child(3)').textContent();
  const maxMatches = Math.max(...(await adm.locator('.an tbody tr td:nth-child(3)').allTextContents()).map(Number));
  expect(Number(firstMatches) === maxMatches, 'sorting by a column works');
  await adm.fill('#pq', 'kaito');
  expect((await adm.locator('.an tbody tr').count()) === 1, 'player search filters');
  await shot(adm, '15-admin-players');
  await go(adm, '#/admin/tournaments');
  expect((await adm.locator('.an tbody tr').count()) >= 5, 'tournament stats table');
  await go(adm, '#/admin/decks');
  expect((await adm.locator('.an tbody tr').count()) >= 6, 'deck stats table');
  await shot(adm, '16-admin-decks');
  await go(adm, '#/admin/roles');
  expect(await adm.isVisible('#rows'), 'roles tab');
  const nonAdmin = await pageAs(2);
  await go(nonAdmin, '#/admin/players');
  expect((await nonAdmin.textContent('#app')).includes('Admins only'), 'analytics hidden from organizers');

  // seasons and Hall of Fame (migration 006)
  await go(adm, '#/admin/seasons');
  expect((await adm.textContent('#tab')).includes('Finish or cancel'), 'season with live events cannot be closed');
  await adm.fill('[data-top="Preseason"]', '3');
  await adm.click('[data-close-season="Preseason"]');
  await adm.click('dialog[open] #yes');
  await adm.waitForSelector('#toast.show');
  await adm.waitForSelector('[data-reopen="Preseason"]');
  expect(true, 'admin closes a season');
  const hof = await pageAs(null);
  await go(hof, '#/hall');
  expect((await hof.locator('.hof-season').count()) === 1 && (await hof.locator('.hof-season li').count()) >= 3, 'Hall of Fame lists season champions');
  expect((await hof.locator('.hof-t tbody tr').count()) >= 2, 'Hall of Fame lists tournament winners');
  await shot(hof, '20-hall-of-fame');
  const champ = await hof.evaluate(async () => (await (await fetch('/rest/v1/season_awards?select=user_id&season=eq.Preseason&place=eq.1')).json())[0].user_id);
  await go(hof, `#/p/${champ}`);
  expect((await hof.textContent('.titles')).includes('Preseason Champion'), 'champion title on profile');
  await go(hof, '#/ladder/points');
  await hof.selectOption('#season', 'Preseason');
  expect(await hof.isVisible('#sp .chip.ok'), 'closed season marked on the points ladder');
  await hof.close();

  // admin deletes a cancelled tournament with no games from the list (migration 005)
  await go(adm, '#/tournaments/new');
  await adm.fill('input[name=name]', 'Cancelled Cup');
  await adm.click('button[type=submit]');
  await adm.waitForURL(/#\/t\/\d+$/);
  const ctid = adm.url().match(/#\/t\/(\d+)/)[1];
  await adm.waitForSelector('#cancel');
  await adm.click('#cancel');
  await adm.click('dialog #yes');
  await adm.waitForSelector('.badge, .chip');
  await go(org, '#/tournaments');
  expect((await org.locator(`a[href="#/t/${ctid}"]`).count()) === 1 && (await org.locator('[data-del]').count()) === 0, 'organizers get no delete button');
  await go(adm, '#/tournaments');
  expect((await adm.locator(`[data-del="${ctid}"]`).count()) === 1, 'admin sees delete on a cancelled tournament without games');
  await adm.click(`[data-del="${ctid}"]`);
  await adm.click('dialog #yes');
  await adm.waitForSelector('#toast.show');
  await go(adm, '#/tournaments');
  expect((await adm.locator(`a[href="#/t/${ctid}"]`).count()) === 0, 'tournament deleted from the list');

  // download my data (migration 007)
  await go(org, `#/p/${uid(2)}`);
  const [dl] = await Promise.all([org.waitForEvent('download'), org.click('#export')]);
  const exported = JSON.parse(require('fs').readFileSync(await dl.path(), 'utf8'));
  expect(exported.user_id === uid(2) && exported.profile?.username && exported.tournaments_organized?.length > 0
    && 'login' in exported && exported.privacy_notice?.endsWith('#/privacy') && /^my-data-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()),
    'player downloads their data as JSON');
  await go(org, `#/p/${uid(3)}`);
  expect(!(await org.isVisible('#export')), 'no data download on other players\' profiles');

  // privacy page
  const anon = await pageAs(null);
  await go(anon, '#/');
  await anon.click('.foot a[href="#/privacy"]');
  await anon.waitForSelector('.prose h1');
  expect((await anon.textContent('.prose')).includes('Deleting your account'), 'privacy page reachable from footer');
  const notice = await anon.textContent('.prose');
  expect(['Who is responsible', 'legal basis', 'Service providers', 'How long it', 'Your rights', 'Art. 77', 'Cookies'].every((s) => notice.includes(s)),
    'privacy notice covers controller, legal bases, recipients, retention and rights');
  expect(!(await anon.isVisible('.warn-box')), 'config reminder hidden from visitors');
  await go(adm, '#/privacy');
  expect(await adm.isVisible('.warn-box'), 'admins are told what the notice is missing');
  await shot(anon, '13-privacy');

  // deletion refused while playing in a live tournament (u3 is in the live Swiss event)
  const live = await pageAs(3);
  await go(live, `#/p/${uid(3)}`);
  await live.click('#delete');
  await live.fill('#confirm-del', 'DELETE');
  await live.click('#yes');
  await live.waitForSelector('#toast.show.t-err');
  expect((await live.textContent('#toast')).includes('live tournament'), 'deletion refused during live tournament');
  // the refused request is logged by the browser as a 400; that's the expected outcome here
  for (let i = errors.length - 1; i >= 0; i--) if (errors[i].startsWith('[u3]') && errors[i].includes('status of 400')) errors.splice(i, 1);

  // u14 deletes their account
  const del = await pageAs(14);
  await go(del, `#/p/${uid(14)}`);
  await del.click('#delete');
  expect(await del.isDisabled('#yes'), 'delete button disabled until DELETE typed');
  await del.fill('#confirm-del', 'DELETE');
  await del.click('#yes');
  await del.waitForSelector('#signin');
  expect((await del.textContent('#toast')).includes('deleted'), 'account deleted and signed out');
  await go(del, `#/p/${uid(14)}`);
  expect((await del.textContent('.prof-id h1')) === 'Deleted player', 'profile anonymized');
  await go(adm, '#/admin/roles');
  expect(!(await adm.locator(`select[data-user="${uid(14)}"]`).count()), 'deleted account hidden from admin list');

  // mobile
  const mob = await pageAs(2, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  for (const [h, n] of [['#/', '09-mobile-home'], ['#/t/1', '10-mobile-bracket'], ['#/t/3', '11-mobile-swiss'], ['#/ladder', '12-mobile-ladder'], ['#/hall', '21-mobile-hall']]) {
    await go(mob, h);
    const over = await mob.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over <= 0, `no horizontal overflow on mobile ${h} (${over}px)`);
    await shot(mob, n, h !== '#/t/1');
  }

  expect(!external.length, `no requests to other sites${external.length ? ':\n' + [...new Set(external)].join('\n') : ''}`);
  await browser.close();
  if (errors.length) { console.log('CONSOLE ERRORS:\n' + errors.join('\n')); process.exit(1); }
  console.log('UI TESTS PASSED');
})().catch(async (e) => { console.error(e.message); if (errors.length) console.log(errors.join('\n')); await browser?.close(); process.exit(1); });
