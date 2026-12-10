// Integration tests for My Shows V2 (CLAUDE.md TST-2, TST-3).
// Loads the real index.html into jsdom with mocked TVmaze and GitHub APIs
// and drives it through the UI. Run with: node app.test.js
// Requires jsdom (npm install jsdom).
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
// Same extraction rule as V1: first bare <script> to the LAST </script>.
// This is why no <script> tag may follow the main inline script (R-6).
const scriptBody = html.match(/<script>([\s\S]*)<\/script>/)[1];

const LIBRARY_KEY = 'my-shows-library-v2';
const SYNC_KEY = 'my-shows-sync-v2';
const SHOW_DATA_PREFIX = 'my-shows-show-v2:';
const T0 = '2026-07-01T00:00:00.000Z'; // "last synced" time used by seeded data

// ---------------------------------------------------------------------
// Mock TVmaze (V1 fixtures plus two extra shows for segment coverage)
// ---------------------------------------------------------------------

const shows = {
  501: {
    info: { id: 501, name: 'The Bear', status: 'Running', premiered: '2022-06-23', network: { name: 'FX' }, image: { medium: 'https://example.com/bear.jpg' } },
    episodes: [
      { id: 1001, season: 4, number: 1, name: 'Ready', airdate: '2026-06-11', runtime: 30, summary: '<p>Season opener.</p>' },
      { id: 1002, season: 4, number: 2, name: 'Sundae', airdate: '2026-06-18', runtime: 31, summary: '<p>Ep 2.</p>' },
      { id: 1003, season: 4, number: 3, name: 'Doors', airdate: '2026-06-25', runtime: 32, summary: '<p>Ep 3.</p>', image: { medium: 'https://example.com/s4e3-medium.jpg' } },
      { id: 1004, season: 4, number: 4, name: 'Future', airdate: '2026-08-20', runtime: 30, summary: '<p>Ep 4.</p>' }
    ]
  },
  // Real Downton Abbey S2 data: two specials share season 2, number null.
  251: {
    info: { id: 251, name: 'Downton Abbey', status: 'Ended', premiered: '2010-09-26', network: { name: 'ITV1' } },
    episodes: [
      { id: 20864, season: 2, number: 7, name: 'Episode 7', airdate: '2011-10-30', runtime: 75, summary: '<p>Ep 7.</p>' },
      { id: 20865, season: 2, number: 8, name: 'Episode 8', airdate: '2011-11-06', runtime: 90, summary: '<p>Ep 8.</p>' },
      { id: 20888, season: 2, number: null, name: 'Behind the Drama', airdate: '2011-12-21', runtime: 60, summary: '<p>Documentary.</p>' },
      { id: 623241, season: 2, number: null, name: 'Christmas at Downton Abbey', airdate: '2011-12-25', runtime: 120, summary: '<p>Christmas special.</p>' },
      { id: 20866, season: 3, number: 1, name: 'Episode 1', airdate: '2012-09-16', runtime: 90, summary: '<p>S3 opener.</p>' }
    ]
  },
  999: {
    info: { id: 999, name: 'Fresh Show', status: 'Running', premiered: '2020-01-01', network: { name: 'Test Network' } },
    episodes: [{ id: 9001, season: 1, number: 1, name: 'Pilot', airdate: '2020-01-01', runtime: 30, summary: '<p>Pilot.</p>' }]
  },
  777: {
    info: { id: 777, name: 'Severance', status: 'Running', premiered: '2022-02-18', webChannel: { name: 'Apple TV+' } },
    episodes: [
      { id: 7001, season: 2, number: 1, name: 'Hello', airdate: '2026-01-01', runtime: 50, summary: '<p>S2 opener.</p>' },
      { id: 7002, season: 2, number: 2, name: 'Goodbye', airdate: '2026-09-01', runtime: 50, summary: '<p>Next.</p>' }
    ]
  },
  888: {
    info: { id: 888, name: 'Fleabag', status: 'Ended', premiered: '2016-07-21', webChannel: { name: 'Prime Video' } },
    episodes: [{ id: 8001, season: 1, number: 1, name: 'Ep 1', airdate: '2016-07-21', runtime: 25, summary: '<p>Ep 1.</p>' }]
  }
};

const searchResults = [
  { score: 10, show: { id: 501, name: 'The Bear', premiered: '2022-06-23', network: { name: 'FX' }, image: { medium: 'x.jpg' } } },
  { score: 9, show: { id: 777, name: 'Severance', premiered: '2022-02-18', webChannel: { name: 'Apple TV+' }, image: null } },
  { score: 8, show: { id: 999, name: 'Fresh Show', premiered: '2020-01-01', image: null } },
  { score: 7, show: { id: 888, name: 'Fleabag', premiered: '2016-07-21', image: null } },
  { score: 6, show: { id: 4242, name: 'Unloadable Show', premiered: '2021-01-01', image: null } } // TVmaze details fail
];

// Minimal fetch Response stand-in.
function response(status, body, headers) {
  const h = {};
  Object.keys(headers || {}).forEach(k => { h[k.toLowerCase()] = String(headers[k]); });
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => (name.toLowerCase() in h ? h[name.toLowerCase()] : null) },
    json: () => Promise.resolve(typeof body === 'string' ? JSON.parse(body) : body),
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body))
  };
}

function tvmazeFetch(url) {
  if (url.startsWith('https://api.tvmaze.com/search/shows')) return Promise.resolve(response(200, searchResults));
  const m = url.match(/^https:\/\/api\.tvmaze\.com\/shows\/(\d+)(\/episodes\?specials=1)?$/);
  if (m && shows[m[1]]) return Promise.resolve(response(200, m[2] ? shows[m[1]].episodes : Object.assign({}, shows[m[1]].info)));
  return Promise.reject(new Error('unexpected fetch: ' + url));
}

// ---------------------------------------------------------------------
// Mock GitHub API (only what the app uses)
// ---------------------------------------------------------------------

function makeGitHub() {
  const gh = {
    tokens: { good: 'gist', other: 'gist', noscope: 'repo' },
    gists: {},
    seq: 0,
    offline: false,
    rateLimited: false,
    calls: [],
    addGist(content, extraFiles) {
      const id = 'gist' + (++gh.seq) + 'abcdef';
      const files = Object.assign({}, extraFiles || {});
      if (content !== undefined) files['myshows.json'] = { content: typeof content === 'string' ? content : JSON.stringify(content) };
      gh.gists[id] = { id, description: '', public: false, files };
      return id;
    },
    content(id) { return JSON.parse(gh.gists[id].files['myshows.json'].content); },
    writes() { return gh.calls.filter(c => c.method === 'PATCH' || c.method === 'POST'); },
    handle(url, options) {
      options = options || {};
      const method = options.method || 'GET';
      const pathPart = url.replace('https://api.github.com', '');
      if (gh.offline) return Promise.reject(new TypeError('Failed to fetch'));
      gh.calls.push({ method, path: pathPart });
      if (gh.rateLimited) {
        return Promise.resolve(response(403, { message: 'rate limit' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': Math.floor(Date.now() / 1000) + 3600 }));
      }
      const token = ((options.headers || {}).Authorization || '').replace('Bearer ', '');
      if (!(token in gh.tokens)) return Promise.resolve(response(401, { message: 'Bad credentials' }));

      if (method === 'GET' && pathPart === '/user') return Promise.resolve(response(200, { login: 'michael' }, { 'x-oauth-scopes': gh.tokens[token] }));
      if (method === 'GET' && pathPart.startsWith('/gists?')) {
        const page = Number(new URLSearchParams(pathPart.split('?')[1]).get('page'));
        const list = page === 1 ? Object.values(gh.gists).map(g => ({ id: g.id, files: Object.fromEntries(Object.keys(g.files).map(f => [f, { filename: f }])) })) : [];
        return Promise.resolve(response(200, list));
      }
      if (method === 'POST' && pathPart === '/gists') {
        const body = JSON.parse(options.body);
        const id = 'created' + (++gh.seq) + 'abcdef';
        gh.gists[id] = { id, description: body.description, public: body.public, files: body.files };
        return Promise.resolve(response(201, { id }));
      }
      const m = pathPart.match(/^\/gists\/([\w]+)$/);
      if (m) {
        const gist = gh.gists[m[1]];
        if (!gist) return Promise.resolve(response(404, { message: 'Not Found' }));
        if (method === 'GET') return Promise.resolve(response(200, { id: gist.id, files: gist.files }));
        if (method === 'PATCH') {
          const body = JSON.parse(options.body);
          Object.assign(gist.files, body.files);
          return Promise.resolve(response(200, { id: gist.id }));
        }
      }
      return Promise.reject(new Error('unexpected GitHub call: ' + method + ' ' + pathPart));
    }
  };
  return gh;
}

function payload(library, updatedAt) {
  return { app: 'myshows', schemaVersion: 1, updatedAt: updatedAt || T0, library };
}

// ---------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------

function freezeDate(window, iso) {
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) return new RealDate(iso);
      return new RealDate(...args);
    }
    static now() { return new RealDate(iso).getTime(); }
  }
  window.Date = FixedDate;
}

function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

// Every jsdom window opened by a test; closed at the end so pending app
// timers (e.g. a one-hour rate-limit retry) don't keep Node running.
const openWindows = [];

// Boots the app. With `library`, the device starts connected to a gist that
// already holds that library (in sync), unless `gistId`/`settings` say otherwise.
async function start(opts) {
  opts = opts || {};
  const gh = opts.gh || makeGitHub();
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://v2.myshows.fyi/', pretendToBeVisual: true });
  const { window } = dom;
  openWindows.push(window);
  freezeDate(window, '2026-07-12T12:00:00');
  // opts.tvmaze(url) may return a Promise<response> to override the mock
  // TVmaze for that request (failures, 404s, 429s); env.tvmazeLog records
  // each TVmaze request with the real time it started (LOAD-2).
  const env = { window, doc: window.document, gh, confirmAnswer: true, confirmMessages: [], tvmazeLog: [] };
  window.fetch = (url, options) => {
    if (url.startsWith('https://api.github.com')) return gh.handle(url, options);
    env.tvmazeLog.push({ url, at: performance.now() });
    const override = opts.tvmaze && opts.tvmaze(url);
    return override || tvmazeFetch(url);
  };
  window.confirm = (msg) => { env.confirmMessages.push(msg); return env.confirmAnswer; };

  if (opts.library) {
    const gistId = opts.gistId || gh.addGist(payload(opts.library));
    window.localStorage.setItem(LIBRARY_KEY, JSON.stringify(opts.localLibrary || opts.library));
    window.localStorage.setItem(SYNC_KEY, JSON.stringify(opts.settings || { gistId, token: 'good', lastSyncedAt: T0, lastLocalChangeAt: T0 }));
    env.gistId = gistId;
  }
  // opts.storage: extra localStorage entries (e.g. saved show data, DATA-10)
  // present before the app starts. opts.beforeEval(window) runs just before.
  Object.entries(opts.storage || {}).forEach(([key, value]) => window.localStorage.setItem(key, value));
  if (opts.beforeEval) opts.beforeEval(window);
  // opts.constants shortens TVmaze pacing/retry constants before the app
  // starts (its first load begins immediately). Defaults are checked in
  // testTvmazePacingDefaults.
  let body = scriptBody;
  Object.entries(opts.constants || {}).forEach(([name, value]) => {
    const pattern = new RegExp('^var ' + name + ' = [^;]+;', 'm');
    assert.ok(pattern.test(body), 'constant ' + name + ' exists');
    body = body.replace(pattern, 'var ' + name + ' = ' + value + ';');
  });
  window.eval(body);
  // The real debounce is 2 s (GST-4); checked once, then shortened for speed.
  assert.strictEqual(window.SYNC_DEBOUNCE_MS, 2000, 'push debounce is about 2 seconds');
  assert.strictEqual(window.CONFIRM_MS, 5000, 'add confirmation shows for about 5 seconds (ADD-5)');
  window.SYNC_DEBOUNCE_MS = 30;
  window.CONFIRM_MS = 60;
  await wait(80);
  return env;
}

function text(env, selector) {
  const el = env.doc.querySelector(selector);
  return el ? el.textContent : null;
}
function click(env, id) {
  const el = env.doc.getElementById(id);
  assert.ok(el, 'element #' + id + ' exists');
  el.click();
}
function type(env, id, value) {
  const el = env.doc.getElementById(id);
  assert.ok(el, 'input #' + id + ' exists');
  el.value = value;
  el.oninput({ target: el });
}
// Picks a "Where are you up to?" choice on the Add form (ADD-8).
function chooseProgress(env, value) {
  const radio = env.doc.querySelector('input[name="progress"][value="' + value + '"]');
  assert.ok(radio, 'progress choice ' + value + ' exists');
  radio.checked = true;
  radio.onchange();
}
// Searches on the Add screen and selects one result.
async function selectResult(env, query, showId) {
  click(env, 'tab-add');
  await wait(10);
  type(env, 'search-input', query);
  await wait(400);
  env.doc.querySelector('.search-result[data-id="' + showId + '"]').click();
  await wait(5);
}
// Maps each section heading on the main display to the show names under it.
function sectionTitles(env) {
  const out = {};
  env.doc.querySelectorAll('#list-body .section-label').forEach(label => {
    const list = label.nextElementSibling;
    out[label.textContent] = [...list.querySelectorAll('.row-title')].map(t => t.childNodes[0].textContent.trim());
  });
  return out;
}

function rowTitles(env) {
  return [...env.doc.querySelectorAll('.row-title')].map(el => el.childNodes[0].textContent.trim());
}
function segmentButtons(env) {
  return [...env.doc.querySelectorAll('.segments button')].map(b => b.textContent);
}
function clickSegment(env, key) {
  env.doc.querySelector('.segments button[data-segment="' + key + '"]').click();
}
function storedLibrary(env) { return JSON.parse(env.window.localStorage.getItem(LIBRARY_KEY)); }
function storedSettings(env) { return JSON.parse(env.window.localStorage.getItem(SYNC_KEY)); }
// Saved show data on the device (DATA-10): { key: raw JSON string }.
function savedShowData(env) {
  const out = {};
  const ls = env.window.localStorage;
  for (let i = 0; i < ls.length; i++) {
    const key = ls.key(i);
    if (key.startsWith(SHOW_DATA_PREFIX)) out[key] = ls.getItem(key);
  }
  return out;
}
function savedShowIds(env) {
  return Object.keys(savedShowData(env)).map(k => Number(k.slice(SHOW_DATA_PREFIX.length))).sort((a, b) => a - b);
}
// A TVmaze mock that answers nothing until release() (or fails, if failAll).
function heldTvmaze() {
  const held = { open: false, failAll: false, waiting: [] };
  held.handler = url => {
    if (held.failAll) return Promise.reject(new TypeError('Failed to fetch'));
    if (held.open) return null;
    return new Promise(resolve => held.waiting.push(() => resolve(tvmazeFetch(url))));
  };
  held.release = () => { held.open = true; held.waiting.splice(0).forEach(go => go()); };
  return held;
}

// The five-show library used by segment tests: one show per section.
function mixedLibrary() {
  return [
    { showId: 501, platform: 'Hulu', watchedEpisodeId: 1002 },  // next S4E3 aired      -> Watching
    { showId: 777, platform: '', watchedEpisodeId: 7001 },      // next 2026-09-01      -> Waiting (dated)
    { showId: 999, platform: '', watchedEpisodeId: 9001 },      // caught up, running   -> Waiting (no date)
    { showId: 888, platform: '', watchedEpisodeId: 8001 },      // ended, all watched   -> Done
    { showId: 251, platform: '', watchedEpisodeId: 20864, archived: true, archivedAt: '2026-07-01',
      archivedSnapshot: { lastWatchedCode: 'S02E07', episodesLeftInSeason: 3, seasonsRemaining: { remaining: 1, total: 2 } } } // -> Suspended
  ];
}

// =====================================================================
// Setup and first connect (SYN-1..4, GST-17)
// =====================================================================

async function testSetupBlocksAppUntilConnected() {
  const env = await start();
  assert.ok(env.doc.getElementById('token-input'), 'first launch shows Setup');
  assert.strictEqual(env.doc.getElementById('toolbar').className, 'hidden', 'tool bar is hidden on Setup (SYN-1)');
  assert.ok(!env.doc.getElementById('tab-show'), 'no way to reach the rest of the app');
  assert.ok(!env.doc.getElementById('gist-id-input'), 'Setup asks for the token only, never a gist id (SYN-2)');

  click(env, 'connect-btn');
  await wait(10);
  assert.ok(text(env, '.error-text').includes('Enter your token'), 'empty token is rejected');

  type(env, 'token-input', 'wrong');
  click(env, 'connect-btn');
  await wait(30);
  assert.ok(text(env, '.error-text').includes('Token not valid'), 'bad token shows a specific error');

  type(env, 'token-input', 'noscope');
  click(env, 'connect-btn');
  await wait(30);
  assert.ok(text(env, '.error-text').includes('missing the gist scope'), 'token without gist scope is rejected');

  env.gh.offline = true;
  type(env, 'token-input', 'good');
  click(env, 'connect-btn');
  await wait(30);
  assert.ok(text(env, '.error-text').includes('Couldn’t reach GitHub'), 'network failure shows a specific error');
  assert.strictEqual(env.window.localStorage.getItem(SYNC_KEY), null, 'nothing is stored until a connect succeeds');
  console.log('testSetupBlocksAppUntilConnected passed.');
}

async function testFirstDeviceCreatesSecretGist() {
  const gh = makeGitHub();
  gh.addGist(undefined, { 'notes.md': { content: 'unrelated' } }); // an unrelated gist is ignored
  const env = await start({ gh });
  type(env, 'token-input', '  good  ');
  click(env, 'connect-btn');
  await wait(60);

  const created = Object.values(gh.gists).find(g => g.id.startsWith('created'));
  assert.ok(created, 'the app created a gist (GST-17)');
  assert.strictEqual(created.public, false, 'the gist is secret');
  assert.strictEqual(created.description, 'My Shows V2');
  const content = JSON.parse(created.files['myshows.json'].content);
  assert.strictEqual(content.app, 'myshows');
  assert.deepStrictEqual(content.library, [], 'the new gist starts with an empty library');

  const settings = storedSettings(env);
  assert.strictEqual(settings.gistId, created.id, 'the gist id is stored for the user (SYN-9)');
  assert.strictEqual(settings.token, 'good', 'token is trimmed and stored on this device');
  assert.ok(text(env, '.empty').includes('No shows yet'), 'lands on the empty main display');
  assert.strictEqual(env.doc.getElementById('toolbar').className, '', 'tool bar visible once connected');
  assert.strictEqual(text(env, '#sync-indicator'), '✓ Synced');
  console.log('testFirstDeviceCreatesSecretGist passed.');
}

async function testSecondDeviceLoadsExistingGist() {
  const gh = makeGitHub();
  const id = gh.addGist(payload([{ showId: 501, platform: 'Hulu', watchedEpisodeId: 1002 }]));
  const env = await start({ gh });
  type(env, 'token-input', 'good');
  click(env, 'connect-btn');
  await wait(80);
  assert.deepStrictEqual(rowTitles(env), ['The Bear'], 'the existing list is loaded');
  assert.strictEqual(storedSettings(env).gistId, id);
  assert.strictEqual(gh.writes().length, 0, 'joining an existing gist does not write to it');
  console.log('testSecondDeviceLoadsExistingGist passed.');
}

async function testPickerWhenSeveralListsExist() {
  const gh = makeGitHub();
  const older = gh.addGist(payload([{ showId: 999 }], '2026-03-02T00:00:00.000Z'));
  gh.addGist(payload([{ showId: 501 }, { showId: 777 }], '2026-06-24T00:00:00.000Z'));
  gh.addGist('{"not":"a list"}'); // invalid ones are ignored when valid ones exist
  const env = await start({ gh });
  type(env, 'token-input', 'good');
  click(env, 'connect-btn');
  await wait(60);

  const choices = [...env.doc.querySelectorAll('.choice')].map(c => c.textContent);
  assert.strictEqual(choices.length, 2, 'only the two valid lists are offered');
  assert.ok(choices[0].startsWith('2 shows'), 'newest list first');
  assert.ok(choices[1].startsWith('1 show ·'), 'singular wording for one show');
  assert.ok(env.doc.getElementById('use-choice-btn').disabled, 'must choose before continuing');

  const radio = env.doc.querySelector('input[value="' + older + '"]');
  radio.checked = true;
  radio.onchange();
  await wait(5);
  click(env, 'use-choice-btn');
  await wait(60);
  assert.deepStrictEqual(rowTitles(env), ['Fresh Show'], 'the chosen (older) list is loaded');
  assert.strictEqual(storedSettings(env).gistId, older, 'the chosen gist is used');
  assert.strictEqual(gh.writes().length, 0, 'the other lists are left unchanged');
  console.log('testPickerWhenSeveralListsExist passed.');
}

async function testOnlyInvalidListStartsNewGist() {
  const gh = makeGitHub();
  const bad = gh.addGist('this is not json');
  const env = await start({ gh });
  type(env, 'token-input', 'good');
  click(env, 'connect-btn');
  await wait(60);
  assert.ok(text(env, '.error-text').includes('isn’t a valid list'), 'invalid file is reported');
  assert.ok(env.doc.getElementById('start-new-btn'), 'Start a new gist is offered');
  assert.strictEqual(gh.gists[bad].files['myshows.json'].content, 'this is not json', 'the invalid file is not changed');

  click(env, 'start-new-btn');
  await wait(60);
  const created = Object.values(gh.gists).find(g => g.id.startsWith('created'));
  assert.ok(created, 'a new gist was created');
  assert.strictEqual(storedSettings(env).gistId, created.id);
  assert.strictEqual(gh.gists[bad].files['myshows.json'].content, 'this is not json', 'old gist still untouched');
  console.log('testOnlyInvalidListStartsNewGist passed.');
}

// =====================================================================
// Main flow (ported from V1) with placement, toast and push
// =====================================================================

async function testAddShowFlowAndPush() {
  const env = await start({ library: [] });
  assert.ok(text(env, '.empty').includes('Tap Add Show'), 'empty state points to Add Show');

  click(env, 'tab-add');
  await wait(10);
  assert.ok(env.doc.getElementById('tab-add').className.includes('active'), 'Add Show tab is active');
  type(env, 'search-input', 'The Bear');
  await wait(400);
  env.doc.querySelector('.search-result[data-id="501"]').click();
  await wait(10);
  type(env, 'platform-input', 'Hulu');
  chooseProgress(env, 'lastwatched');
  await wait(5);
  type(env, 'season-input', '4');
  type(env, 'episode-input', '2');
  click(env, 'submit-add-btn');
  await wait(40);

  assert.strictEqual(env.window.state.view, 'list', 'returns to the main display after adding (OD-10)');
  assert.ok(env.doc.querySelector('.segments button[data-segment="watching"]').className.includes('active'), 'opens on the placed segment');
  assert.ok(text(env, '#toast').includes('The Bear added to Watching'), 'toast names the segment (ADD-5)');
  assert.ok(env.doc.querySelector('.row-title').innerHTML.includes('Hulu'), 'platform shown next to show name');
  assert.ok(text(env, '.row-sub').includes('S04E03') && text(env, '.row-sub').includes('Doors'), 'S4E2 watched surfaces S4E3 next');

  click(env, 'row-501');
  await wait(10);
  assert.ok(text(env, 'h1').includes('The Bear'), 'detail view shows show name');
  assert.ok([...env.doc.querySelectorAll('p')].some(p => p.textContent === 'Hulu'), 'platform on detail screen');
  assert.ok(text(env, '.synopsis').includes('Ep 3'), 'synopsis HTML stripped');
  assert.strictEqual(env.doc.querySelector('.episode-image').getAttribute('src'), 'https://example.com/s4e3-medium.jpg');
  assert.ok(/Episodes left in season\s*2/.test(text(env, '.detail-table')));
  assert.ok(/Seasons remaining\s*0 of 1/.test(text(env, '.detail-table')));

  click(env, 'mark-watched-btn');
  await wait(10);
  assert.ok(text(env, '.row-sub').includes('S04E04'), 'detail advances to S4E4');
  assert.ok(!env.doc.querySelector('.episode-image'), 'no image element when TVmaze has none');
  assert.ok(text(env, '.detail-table').includes('Aug 20, 2026'));

  click(env, 'back-btn');
  await wait(10);
  assert.ok(segmentButtons(env)[0].includes('0') && segmentButtons(env)[1].includes('1'), 'counts follow the show from Watching to Waiting');
  clickSegment(env, 'waiting');
  await wait(5);
  assert.ok(env.doc.body.textContent.match(/Aug 20/), 'upcoming date shown in Waiting');

  const persisted = storedLibrary(env);
  assert.strictEqual(persisted[0].watchedEpisodeId, 1003, 'progress stored as the unique episode id');
  assert.strictEqual(persisted[0].platform, 'Hulu');

  await wait(100);
  const remote = env.gh.content(env.gistId);
  assert.strictEqual(remote.library[0].watchedEpisodeId, 1003, 'the change reached the gist after the debounce (GST-4)');
  assert.ok(remote.updatedAt > T0, 'gist timestamp advanced');
  assert.strictEqual(text(env, '#sync-indicator'), '✓ Synced');
  console.log('testAddShowFlowAndPush passed.');
}

async function testAddScreenMarksShowsAlreadyInList() {
  const env = await start({ library: [{ showId: 501, platform: '', watchedEpisodeId: 1004 }] });
  click(env, 'tab-add');
  await wait(10);
  type(env, 'search-input', 'se');
  await wait(400);
  const bear = env.doc.querySelector('.search-result[data-id="501"]');
  assert.ok(bear.textContent.includes('In Waiting'), 'existing show shows its segment (ADD-6)');
  bear.click();
  await wait(5);
  assert.ok(!env.doc.getElementById('submit-add-btn'), 'a show already in the list cannot be selected');
  env.doc.querySelector('.search-result[data-id="777"]').click();
  await wait(5);
  type(env, 'platform-input', 'Apple TV+');
  chooseProgress(env, 'starting');
  await wait(5);
  click(env, 'submit-add-btn');
  await wait(40);
  assert.ok(text(env, '#toast').includes('Severance added to Watching'), 'a Starting show with an aired episode goes to Watching');
  console.log('testAddScreenMarksShowsAlreadyInList passed.');
}

async function testPlatformRequired() {
  const env = await start({ library: [] });
  await selectResult(env, 'Severance', 777);
  assert.ok(text(env, '#add-form .field-label').includes('required'), 'the field is labelled as required');
  click(env, 'submit-add-btn');
  await wait(20);
  assert.strictEqual(text(env, '#add-error'), 'Enter where you\u2019re watching it.', 'blank platform is rejected (ADD-7)');
  type(env, 'platform-input', '   ');
  click(env, 'submit-add-btn');
  await wait(20);
  assert.ok(text(env, '#add-error').includes('Enter where'), 'spaces alone do not count');
  const platformInput = env.doc.getElementById('platform-input');
  type(env, 'platform-input', 'H');
  assert.ok(!env.doc.getElementById('add-error'), 'the error clears as soon as the user types');
  assert.strictEqual(env.doc.getElementById('platform-input'), platformInput, 'without replacing the input');
  type(env, 'platform-input', '');
  assert.strictEqual(env.window.state.library.length, 0, 'nothing was added');
  assert.strictEqual(env.window.state.view, 'add', 'stays on the Add screen');
  console.log('testPlatformRequired passed.');
}

async function testWhereAreYouUpTo() {
  // Caught up is the default (ADD-8).
  let env = await start({ library: [] });
  await selectResult(env, 'fresh', 999);
  const checked = env.doc.querySelector('input[name="progress"]:checked');
  assert.strictEqual(checked.value, 'caughtup', 'Caught Up is selected by default');
  const labels = [...env.doc.querySelectorAll('.progress-choice span')].map(l => l.textContent);
  assert.deepStrictEqual(labels, ['Starting', 'Season/Episode last watched', 'Caught Up'], 'choices use the agreed wording and order (ADD-8)');
  assert.ok(!env.doc.getElementById('season-input'), 'season/episode fields are hidden unless that choice is picked');
  type(env, 'platform-input', 'Netflix');
  click(env, 'submit-add-btn');
  await wait(40);
  assert.ok(env.doc.querySelector('.segments button[data-segment="waiting"]').className.includes('active'), 'caught up, renewed, no date -> Waiting');
  assert.ok(text(env, '#toast').includes('Fresh Show added to Waiting'));
  assert.ok(text(env, '.row-sub').includes('Renewed - no date yet'), 'shown as pending return');
  assert.strictEqual(storedLibrary(env)[0].watchedEpisodeId, 9001, 'every aired episode marked watched');
  assert.strictEqual(storedLibrary(env)[0].pendingCaughtUp, undefined, 'the transient marker is resolved and removed');

  // ADD-5: highlighted row, cleared after the confirmation time.
  assert.ok(env.doc.getElementById('row-999').classList.contains('just-added'), 'new row is highlighted');
  await wait(120);
  assert.ok(!env.doc.getElementById('row-999').classList.contains('just-added'), 'highlight ends');
  assert.ok(!env.doc.getElementById('toast').classList.contains('show'), 'toast ends');

  // Caught up on a running show with a dated next episode -> Waiting with countdown.
  await selectResult(env, 'Severance', 777);
  type(env, 'platform-input', 'Apple TV+');
  click(env, 'submit-add-btn');
  await wait(40);
  assert.ok(text(env, '#toast').includes('Severance added to Waiting'));
  assert.ok(text(env, '#row-777').includes('S02E02'), 'next episode is the unaired one');

  // Caught up on an ended show -> Done.
  await selectResult(env, 'Fleabag', 888);
  type(env, 'platform-input', 'Prime Video');
  click(env, 'submit-add-btn');
  await wait(40);
  assert.ok(text(env, '#toast').includes('Fleabag added to Done'));

  // Season/Episode last watched needs both numbers.
  await selectResult(env, 'Bear', 501);
  type(env, 'platform-input', 'Hulu');
  chooseProgress(env, 'lastwatched');
  await wait(5);
  const choiceLabels = [...env.doc.querySelectorAll('#add-form .progress-choice, #add-form .partway-fields')].map(el => el.className);
  assert.deepStrictEqual(choiceLabels, ['progress-choice', 'progress-choice', 'field-row partway-fields', 'progress-choice'],
    'season/episode fields sit directly under their own choice, not under Caught Up');
  type(env, 'season-input', '4');
  click(env, 'submit-add-btn');
  await wait(20);
  assert.strictEqual(text(env, '#add-error'), 'Enter the season and episode you last watched.');
  type(env, 'season-input', '4');
  type(env, 'episode-input', '1');
  click(env, 'submit-add-btn');
  await wait(40);
  assert.ok(text(env, '#toast').includes('The Bear added to Watching'), 'last watched with an aired next episode -> Watching');
  assert.ok(text(env, '#row-501').includes('S04E02'));
  console.log('testWhereAreYouUpTo passed.');
}

async function testAddWhenDetailsCannotLoad() {
  const env = await start({ library: [] });
  await selectResult(env, 'unloadable', 4242);
  type(env, 'platform-input', 'Hulu');
  click(env, 'submit-add-btn');
  await wait(40);
  assert.strictEqual(text(env, '#toast'), '\u2713 Unloadable Show was added, but its episode details couldn\u2019t be loaded.', 'explicit message (ADD-5)');
  assert.strictEqual(storedLibrary(env)[0].showId, 4242, 'the show is still saved');
  console.log('testAddWhenDetailsCannotLoad passed.');
}

async function testVersionLine() {
  let env = await start();
  assert.strictEqual(text(env, '#version-link'), 'Version ' + env.window.APP_VERSION, 'version shown on Setup (VER-1)');
  env = await start({ library: [] });
  assert.strictEqual(text(env, '#version-link'), 'Version ' + env.window.APP_VERSION, 'version shown under the wordmark');
  assert.strictEqual(env.doc.getElementById('version-link').getAttribute('href'), 'changelog/', 'tapping it opens the changelog');
  click(env, 'tab-settings');
  await wait(5);
  assert.ok(env.doc.getElementById('version-link'), 'shown on Settings too');
  console.log('testVersionLine passed.');
}

async function testAboutLink() {
  // LIST-15: V1's README link under the list, on every segment and with an empty list.
  let env = await start({ library: [] });
  assert.strictEqual(text(env, '#about-link'), 'About My Shows & how to use', 'shown with no shows');
  const about = env.doc.getElementById('about-link');
  assert.strictEqual(about.getAttribute('href'), 'https://github.com/CyberAdvisor/MyShows-v2#readme', 'opens the README');
  assert.strictEqual(about.getAttribute('target'), '_blank', 'in a new tab, so the app stays open');
  env = await start({ library: mixedLibrary() });
  for (const seg of ['watching', 'waiting', 'done']) {
    clickSegment(env, seg);
    await wait(5);
    assert.ok(env.doc.getElementById('about-link'), 'shown on ' + seg);
  }
  const search = env.doc.getElementById('list-search');
  search.value = 'zzz';
  search.dispatchEvent(new env.window.Event('input'));
  assert.ok(env.doc.getElementById('about-link'), 'shown under search results');
  assert.ok(env.doc.getElementById('about-link').previousElementSibling.id === 'list-body', 'sits after the list');
  click(env, 'tab-settings');
  await wait(5);
  assert.ok(!env.doc.getElementById('about-link'), 'main display only');
  assert.ok(env.doc.querySelector('.settings-row[href="guide/"]'), 'Settings › Guide still opens the guide');
  console.log('testAboutLink passed.');
}

// =====================================================================
// Segments, search and navigation (LIST, SRCH, NAV, OD-11, OD-13)
// =====================================================================

async function testSegmentsSearchAndNavigation() {
  const env = await start({ library: mixedLibrary() });
  assert.deepStrictEqual(segmentButtons(env), ['Watching1', 'Waiting3', 'Done1'], 'three boxes with counts; Waiting includes Suspended');
  assert.deepStrictEqual(rowTitles(env), ['The Bear'], 'Watching is the default segment');

  clickSegment(env, 'waiting');
  await wait(5);
  const labels = [...env.doc.querySelectorAll('.section-label')].map(l => l.textContent);
  assert.deepStrictEqual(labels, ['Waiting for next episode or season', 'Suspended'], 'two Waiting sections in order');
  assert.deepStrictEqual(rowTitles(env), ['Severance', 'Fresh Show', 'Downton Abbey'], 'dated first, then no-date, then suspended');
  assert.ok(env.doc.getElementById('reactivate-251'), 'suspended row keeps the V1 Reactivate button');

  clickSegment(env, 'done');
  await wait(5);
  assert.deepStrictEqual(rowTitles(env), ['Fleabag'], 'Done holds only ended, fully watched shows');
  assert.ok(text(env, '.row-sub').includes('All episodes watched'));

  // Search spans all groups and tags each row (SRCH-3/4).
  const search = env.doc.getElementById('list-search');
  type(env, 'list-search', 'E');
  await wait(5);
  assert.strictEqual(env.doc.getElementById('list-search'), search, 'search input is not replaced while typing');
  assert.ok(!env.doc.querySelector('.segments'), 'selection boxes are hidden while searching');
  const tags = [...env.doc.querySelectorAll('.group-tag')].map(t => t.textContent);
  assert.deepStrictEqual(rowTitles(env), ['Downton Abbey', 'Fleabag', 'Fresh Show', 'Severance', 'The Bear']);
  assert.deepStrictEqual(tags, ['Suspended', 'Done', 'Waiting', 'Waiting', 'Watching']);
  type(env, 'list-search', 'zzz');
  await wait(5);
  assert.ok(text(env, '.empty').includes('No shows match "zzz"'), 'no-match message (SRCH-6)');
  type(env, 'list-search', '');
  await wait(5);
  assert.ok(env.doc.querySelector('.segments button[data-segment="done"]').className.includes('active'), 'clearing search returns to the selected segment');

  // Tool bar and home links (NAV-1..7, OD-13).
  click(env, 'tab-settings');
  await wait(5);
  assert.strictEqual(env.window.state.view, 'settings');
  assert.ok(env.doc.getElementById('tab-settings').className.includes('active'));
  click(env, 'tab-show');
  await wait(5);
  assert.ok(env.doc.querySelector('.segments button[data-segment="done"]').className.includes('active'), 'last-selected segment kept');
  click(env, 'row-888');
  await wait(5);
  assert.ok(env.doc.getElementById('tab-show').className.includes('active'), 'detail belongs to the Show tab');
  click(env, 'home-link');
  await wait(5);
  assert.strictEqual(env.window.state.view, 'list', 'the wordmark returns to the main display');

  // OD-11: tool bar hidden while a text field has focus.
  env.doc.getElementById('list-search').focus();
  assert.ok(env.doc.body.classList.contains('typing'), 'focusing a field hides the tool bar');
  env.doc.getElementById('list-search').blur();
  assert.ok(!env.doc.body.classList.contains('typing'), 'blurring shows it again');

  // Empty segment message (LIST-10).
  click(env, 'row-888');
  await wait(5);
  click(env, 'remove-link');
  await wait(5);
  clickSegment(env, 'done');
  await wait(5);
  assert.ok(text(env, '.empty').includes('No finished shows yet'));
  console.log('testSegmentsSearchAndNavigation passed.');
}

async function testSuspendReactivateAndDelete() {
  const env = await start({ library: [{ showId: 501, platform: 'Hulu', watchedEpisodeId: null, pendingSeasonNumber: { season: 4, number: 2 } }] });
  click(env, 'row-501');
  await wait(5);
  assert.ok(!env.doc.getElementById('reactivate-link'));
  click(env, 'end-series-link');
  await wait(5);
  assert.strictEqual(env.window.state.view, 'list');

  let item = storedLibrary(env)[0];
  assert.strictEqual(item.archived, true);
  assert.strictEqual(item.watchedEpisodeId, 1002, 'suspending does not touch progress');
  assert.strictEqual(item.archivedAt, '2026-07-12');
  assert.strictEqual(item.archivedSnapshot.lastWatchedCode, 'S04E02');
  assert.strictEqual(item.archivedSnapshot.episodesLeftInSeason, 2);
  assert.deepStrictEqual(item.archivedSnapshot.seasonsRemaining, { remaining: 0, total: 1 });

  assert.deepStrictEqual(segmentButtons(env), ['Watching0', 'Waiting1', 'Done0'], 'suspended show counts under Waiting, not Done (DET-2)');
  clickSegment(env, 'waiting');
  await wait(5);
  assert.deepStrictEqual([...env.doc.querySelectorAll('.section-label')].map(l => l.textContent), ['Suspended'], 'empty section 1 is omitted');
  assert.strictEqual(text(env, '.row-sub'), 'Archived Jul 12, 2026');

  click(env, 'reactivate-501');
  await wait(5);
  item = storedLibrary(env)[0];
  assert.strictEqual(item.archived, false);
  assert.strictEqual(item.archivedAt, undefined);
  assert.strictEqual(item.archivedSnapshot, undefined);
  assert.deepStrictEqual(segmentButtons(env), ['Watching1', 'Waiting0', 'Done0'], 'resuming returns it to its computed segment');

  // Suspend again from detail and check the snapshot table, then reactivate from detail.
  clickSegment(env, 'watching');
  click(env, 'row-501');
  await wait(5);
  click(env, 'end-series-link');
  await wait(5);
  clickSegment(env, 'waiting');
  click(env, 'row-501');
  await wait(5);
  assert.ok(/Last watched\s*S04E02/.test(text(env, '.detail-table')));
  assert.ok(text(env, '.detail-table').includes('Archived on'));
  click(env, 'reactivate-link');
  await wait(5);
  assert.strictEqual(env.window.state.view, 'detail', 'reactivating from detail stays on detail');

  // Delete: immediate, no confirmation, pushed to the gist (DET-3, DATA-9).
  env.confirmMessages.length = 0;
  click(env, 'remove-link');
  await wait(100);
  assert.strictEqual(env.confirmMessages.length, 0, 'delete has no confirmation step, as in V1');
  assert.deepStrictEqual(storedLibrary(env), [], 'removed from this device');
  assert.deepStrictEqual(env.gh.content(env.gistId).library, [], 'and from the gist');
  console.log('testSuspendReactivateAndDelete passed.');
}

// =====================================================================
// Sync behavior (GST-3..12, OD-6)
// =====================================================================

async function testPullOnLoadAndOnResume() {
  const gh = makeGitHub();
  const id = gh.addGist(payload([{ showId: 501, platform: '', watchedEpisodeId: 1002 }], '2026-07-05T00:00:00.000Z'));
  const env = await start({ gh, library: [], gistId: id }); // device has an older, empty copy
  await wait(50);
  assert.deepStrictEqual(rowTitles(env), ['The Bear'], 'newer gist list replaced the device copy on load');
  assert.strictEqual(storedLibrary(env)[0].showId, 501, 'and was saved on the device');
  assert.strictEqual(gh.writes().length, 0, 'pulling does not write back');

  // Another device changes the list; this one returns to the foreground.
  gh.gists[id].files['myshows.json'].content = JSON.stringify(payload([{ showId: 888, platform: '', watchedEpisodeId: 8001 }], '2026-07-10T00:00:00.000Z'));
  env.doc.dispatchEvent(new env.window.Event('visibilitychange'));
  await wait(80);
  assert.deepStrictEqual(segmentButtons(env), ['Watching0', 'Waiting0', 'Done1'], 'resume pulled the other device’s change (OD-6)');
  console.log('testPullOnLoadAndOnResume passed.');
}

async function testDeviceNewerPushesOnLoad() {
  const gh = makeGitHub();
  const id = gh.addGist(payload([], T0));
  const env = await start({
    gh, gistId: id,
    library: [{ showId: 501, platform: '', watchedEpisodeId: 1002 }],
    settings: { gistId: id, token: 'good', lastSyncedAt: T0, lastLocalChangeAt: '2026-07-02T00:00:00.000Z' }
  });
  await wait(50);
  const remote = gh.content(id);
  assert.strictEqual(remote.library.length, 1, 'an unsent change on this device was pushed on load');
  assert.strictEqual(remote.updatedAt, '2026-07-02T00:00:00.000Z', 'pushed with the time of the change');
  console.log('testDeviceNewerPushesOnLoad passed.');
}

async function testOfflineKeepsLocalChanges() {
  const env = await start({ library: [{ showId: 501, platform: '', watchedEpisodeId: 1002 }] });
  env.gh.offline = true;
  click(env, 'mark-501');
  await wait(80);
  assert.strictEqual(text(env, '#sync-indicator'), 'Offline', 'offline is shown');
  assert.strictEqual(storedLibrary(env)[0].watchedEpisodeId, 1003, 'the change is kept on the device (SYN-7)');
  assert.strictEqual(env.gh.content(env.gistId).library[0].watchedEpisodeId, 1002, 'gist not yet updated');

  env.gh.offline = false;
  env.window.dispatchEvent(new env.window.Event('online'));
  await wait(80);
  assert.strictEqual(env.gh.content(env.gistId).library[0].watchedEpisodeId, 1003, 'pushed when the connection returned');
  assert.strictEqual(text(env, '#sync-indicator'), '✓ Synced');
  console.log('testOfflineKeepsLocalChanges passed.');
}

async function testTokenRejectedThenChanged() {
  const env = await start({ library: [{ showId: 501, platform: '', watchedEpisodeId: 1002 }] });
  delete env.gh.tokens.good; // revoked on GitHub
  click(env, 'sync-indicator');
  await wait(5);
  assert.strictEqual(env.window.state.view, 'sync', 'the indicator opens Settings › Sync');
  click(env, 'sync-now-btn');
  await wait(60);
  assert.strictEqual(text(env, '#sync-indicator'), '⚠ Sync error');
  assert.ok(text(env, '#sync-error-text').includes('token rejected'), 'specific message (GST-9)');
  assert.strictEqual(env.window.state.view, 'sync', 'not sent back to Setup (SYN-8)');

  // Automatic pushes stop until the token is changed.
  const before = env.gh.calls.length;
  click(env, 'tab-show');
  await wait(5);
  click(env, 'mark-501');
  await wait(80);
  assert.strictEqual(env.gh.calls.length, before, 'no automatic retries with a rejected token');
  assert.strictEqual(storedLibrary(env)[0].watchedEpisodeId, 1003, 'app still usable from the local copy');

  click(env, 'sync-indicator');
  await wait(5);
  click(env, 'change-token-btn');
  await wait(5);
  type(env, 'new-token-input', 'wrong');
  click(env, 'save-token-btn');
  await wait(40);
  assert.ok(env.doc.body.textContent.includes('Token not valid'), 'a bad replacement is rejected');
  type(env, 'new-token-input', 'other');
  click(env, 'save-token-btn');
  await wait(100);
  assert.strictEqual(storedSettings(env).token, 'other', 'new token stored');
  assert.strictEqual(text(env, '#sync-indicator'), '✓ Synced');
  assert.strictEqual(env.gh.content(env.gistId).library[0].watchedEpisodeId, 1003, 'the waiting change was pushed');
  console.log('testTokenRejectedThenChanged passed.');
}

async function testGistDeletedRecreate() {
  const env = await start({ library: [{ showId: 501, platform: '', watchedEpisodeId: 1002 }] });
  delete env.gh.gists[env.gistId];
  click(env, 'sync-indicator');
  await wait(5);
  click(env, 'sync-now-btn');
  await wait(60);
  assert.ok(text(env, '#sync-error-text').includes('gist not found'));
  click(env, 'recreate-btn');
  await wait(60);
  const newId = storedSettings(env).gistId;
  assert.notStrictEqual(newId, env.gistId, 'a new gist id is stored');
  assert.strictEqual(env.gh.content(newId).library[0].showId, 501, 'recreated from the list on this device (GST-10)');
  assert.strictEqual(text(env, '#sync-indicator'), '✓ Synced');
  console.log('testGistDeletedRecreate passed.');
}

async function testMalformedRemoteNotApplied() {
  const env = await start({ library: [{ showId: 501, platform: '', watchedEpisodeId: 1002 }] });
  env.gh.gists[env.gistId].files['myshows.json'].content = '{"app":"myshows","library":"broken"}';
  click(env, 'sync-indicator');
  await wait(5);
  click(env, 'sync-now-btn');
  await wait(60);
  assert.ok(text(env, '#sync-error-text').includes('not a valid My Shows list'), 'GST-12 message');
  assert.strictEqual(storedLibrary(env)[0].showId, 501, 'device copy unchanged');
  console.log('testMalformedRemoteNotApplied passed.');
}

async function testRateLimit() {
  const env = await start({ library: [{ showId: 501, platform: '', watchedEpisodeId: 1002 }] });
  env.gh.rateLimited = true;
  click(env, 'sync-indicator');
  await wait(5);
  click(env, 'sync-now-btn');
  await wait(60);
  assert.ok(text(env, '#sync-error-text').includes('rate limit'), 'GST-11 message');
  const calls = env.gh.calls.length;
  click(env, 'sync-now-btn');
  await wait(60);
  assert.strictEqual(env.gh.calls.length, calls, 'no requests before the reset time');
  console.log('testRateLimit passed.');
}

async function testInvalidLocalListIsNeverPushed() {
  const env = await start({ library: [{ showId: 501, platform: '', watchedEpisodeId: 1002 }] });
  // Simulate a bug that corrupts the in-memory list (GST-18).
  env.window.state.library.push({ showId: 'not-a-number' });
  env.window.saveLibrary(env.window.state.library);
  await wait(80);
  assert.strictEqual(env.gh.calls.filter(c => c.method === 'PATCH').length, 0, 'nothing written to the gist');
  assert.strictEqual(env.gh.content(env.gistId).library.length, 1, 'gist unchanged');
  click(env, 'sync-indicator');
  await wait(5);
  assert.ok(text(env, '#sync-error-text').includes('failed validation'));
  console.log('testInvalidLocalListIsNeverPushed passed.');
}

// =====================================================================
// Backup & restore and Disconnect (SET-2, DATA-7, SYN-6)
// =====================================================================

async function testBackupAndRestore() {
  const env = await start({ library: [{ showId: 501, platform: 'Hulu', watchedEpisodeId: 1002 }] });
  let blob = null, anchor = null;
  env.window.URL.createObjectURL = (b) => { blob = b; return 'blob:mock'; };
  env.window.URL.revokeObjectURL = () => {};
  env.window.HTMLAnchorElement.prototype.click = function () { anchor = this; };

  click(env, 'tab-settings');
  await wait(5);
  click(env, 'settings-backup');
  await wait(5);
  click(env, 'download-backup-btn');
  assert.match(anchor.download, /^my-shows-v2-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const exported = JSON.parse(await blob.text());
  assert.strictEqual(exported.app, 'myshows', 'backup uses the gist wrapper (DATA-7)');
  assert.strictEqual(exported.library[0].showId, 501);

  const input = env.doc.getElementById('restore-file-input');
  const file = (content) => new env.window.File([content], 'backup.json', { type: 'application/json' });

  input.onchange({ target: { files: [file('not json{{')] } });
  await wait(20);
  assert.ok(text(env, '.error-text').includes('not look like a valid'), 'malformed file rejected');

  // A V1 backup over an existing list asks to replace it (SET-4); cancel keeps it.
  env.confirmAnswer = false;
  input.onchange({ target: { files: [file(JSON.stringify([{ showId: 251, platform: 'Peacock' }]))] } });
  await wait(20);
  assert.ok(env.confirmMessages.pop().includes('Replace your list with this My Shows V1 backup'), 'V1 restore over a list asks to replace it');
  assert.strictEqual(storedLibrary(env)[0].showId, 501, 'cancelling leaves the list alone');

  // V2 restore: confirm, cancel, then replace.
  input.onchange({ target: { files: [file(JSON.stringify(payload([{ showId: 888, platform: 'Prime Video', watchedEpisodeId: 8001 }])))] } });
  await wait(20);
  assert.ok(env.confirmMessages.pop().includes('Replace your list'), 'restore asks for confirmation');
  assert.strictEqual(storedLibrary(env)[0].showId, 501, 'cancelling leaves the list alone');
  env.confirmAnswer = true;
  input.onchange({ target: { files: [file(JSON.stringify(payload([{ showId: 888, platform: 'Prime Video', watchedEpisodeId: 8001 }])))] } });
  await wait(120);
  assert.strictEqual(env.window.state.view, 'list');
  assert.strictEqual(storedLibrary(env)[0].showId, 888, 'restored on this device');
  assert.strictEqual(env.gh.content(env.gistId).library[0].showId, 888, 'and pushed to the gist');

  // V1 restore confirmed: replaces the V2 list, same as a V2 restore.
  click(env, 'tab-settings');
  await wait(5);
  click(env, 'settings-backup');
  await wait(5);
  const input2 = env.doc.getElementById('restore-file-input');
  input2.onchange({ target: { files: [file(JSON.stringify([{ showId: 251, platform: 'Peacock', watchedEpisodeId: 20864 }]))] } });
  await wait(120);
  assert.deepStrictEqual(storedLibrary(env).map(i => i.showId), [251], 'confirming replaces the V2 list with the V1 shows');
  assert.strictEqual(env.window.state.view, 'importreport', 'followed by the import report');
  await wait(80);
  assert.deepStrictEqual(env.gh.content(env.gistId).library.map(i => i.showId), [251], 'and synced');
  console.log('testBackupAndRestore passed.');
}

async function testV1BackupImport() {
  const env = await start({ library: [] });
  click(env, 'tab-settings');
  await wait(5);
  click(env, 'settings-backup');
  await wait(5);
  const input = env.doc.getElementById('restore-file-input');
  const file = (content) => new env.window.File([content], 'my-shows-backup.json', { type: 'application/json' });
  const v1Backup = JSON.stringify([
    { showId: 501, platform: 'Hulu', watchedEpisodeId: 1002, pendingSeasonNumber: null },
    { showId: 777, platform: '', watchedEpisodeId: 7001, pendingSeasonNumber: null },
    { showId: 888, platform: 'Prime', watchedThrough: { season: 1, number: 1 } },
    { showId: 251, platform: 'Peacock', watchedEpisodeId: 20864, archived: true, archivedAt: '2026-07-01',
      archivedSnapshot: { lastWatchedCode: 'S02E07', episodesLeftInSeason: 3, seasonsRemaining: { remaining: 1, total: 2 } } }
  ]);

  env.confirmAnswer = false;
  input.onchange({ target: { files: [file(v1Backup)] } });
  await wait(20);
  const question = env.confirmMessages.pop();
  assert.ok(question.includes('Import 2 show(s)') && question.includes("2 show(s) can\u2019t be imported"), 'confirmation gives both counts');
  assert.strictEqual(storedLibrary(env).length, 0, 'cancelling imports nothing');

  env.confirmAnswer = true;
  input.onchange({ target: { files: [file(v1Backup)] } });
  await wait(120);
  assert.strictEqual(env.window.state.view, 'importreport', 'a report follows the import');
  assert.ok(text(env, '.status-line').includes('2 shows imported'));
  const skipped = [...env.doc.querySelectorAll('#skipped-list .row')].map(r => r.textContent);
  assert.strictEqual(skipped.length, 2, 'both left-out shows are listed');
  assert.ok(skipped[0].startsWith('Severance') && skipped[0].includes('No "Watching on" platform'), 'named, with the reason');
  assert.ok(skipped[1].startsWith('Fleabag') && skipped[1].includes('older version of V1'), 'old-format entry named, with the reason');

  assert.deepStrictEqual(storedLibrary(env).map(i => i.showId), [501, 251], 'only the importable shows were saved');
  await wait(80);
  assert.deepStrictEqual(env.gh.content(env.gistId).library.map(i => i.showId), [501, 251], 'and synced to the gist');

  click(env, 'report-done-btn');
  await wait(5);
  assert.deepStrictEqual(segmentButtons(env), ['Watching1', 'Waiting1', 'Done0'], 'progress and suspended state came across');
  console.log('testV1BackupImport passed.');
}

async function testDisconnect() {
  const env = await start({ library: [{ showId: 501, platform: '', watchedEpisodeId: 1002 }] });
  click(env, 'tab-settings');
  await wait(5);
  click(env, 'settings-sync');
  await wait(5);

  env.confirmAnswer = false;
  click(env, 'disconnect-btn');
  await wait(5);
  assert.strictEqual(env.window.state.view, 'sync', 'cancel keeps the connection');

  env.confirmAnswer = true;
  click(env, 'disconnect-btn');
  await wait(5);
  assert.ok(env.confirmMessages.pop().includes('stays in your GitHub gist'), 'confirmation explains the data stays in the gist');
  assert.ok(env.doc.getElementById('token-input'), 'back to Setup');
  assert.strictEqual(env.window.localStorage.getItem(SYNC_KEY), null, 'token and gist id removed');
  assert.strictEqual(env.window.localStorage.getItem(LIBRARY_KEY), null, 'device copy removed');
  assert.strictEqual(env.gh.content(env.gistId).library.length, 1, 'gist untouched');
  console.log('testDisconnect passed.');
}

async function testV1DataIsIgnored() {
  const gh = makeGitHub();
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://v2.myshows.fyi/' });
  openWindows.push(dom.window);
  dom.window.fetch = (url, o) => url.startsWith('https://api.github.com') ? gh.handle(url, o) : tvmazeFetch(url);
  dom.window.localStorage.setItem('my-shows-library-v1', JSON.stringify([{ showId: 501, watchedEpisodeId: 1002 }]));
  dom.window.eval(scriptBody);
  await wait(30);
  assert.ok(dom.window.document.getElementById('token-input'), 'V1 data does not skip Setup (C-5, ARC-6)');
  assert.strictEqual(dom.window.localStorage.getItem('my-shows-library-v1') !== null, true, 'V1 data is not touched');
  console.log('testV1DataIsIgnored passed.');
}

// =====================================================================
// V1 regressions kept (specials, search input, search errors, ordering)
// =====================================================================

async function testDuplicateSpecialsRegression() {
  const env = await start({ library: [{ showId: 251, platform: 'Peacock', watchedEpisodeId: null, pendingSeasonNumber: { season: 2, number: 8 } }] });
  assert.ok(text(env, '.row-sub').includes('Behind the Drama'));
  await wait(80); // let the startup push (resolved season/episode) finish
  const patchesBefore = env.gh.calls.filter(c => c.method === 'PATCH').length;
  click(env, 'mark-251');
  assert.ok(text(env, '.row-sub').includes('Christmas at Downton Abbey'));
  click(env, 'mark-251');
  assert.ok(text(env, '.row-sub').includes('S03E01'), 'REGRESSION CHECK: second special advances to season 3');
  assert.strictEqual(storedLibrary(env)[0].watchedEpisodeId, 623241);
  await wait(80);
  assert.strictEqual(env.gh.calls.filter(c => c.method === 'PATCH').length - patchesBefore, 1, 'two changes inside the debounce window make one push (GST-4)');
  assert.strictEqual(env.gh.content(env.gistId).library[0].watchedEpisodeId, 623241);
  console.log('testDuplicateSpecialsRegression passed.');
}

async function testSearchInputStaysStableWhileTyping() {
  const env = await start({ library: [] });
  click(env, 'tab-add');
  await wait(10);
  const input = env.doc.getElementById('search-input');
  input.focus();
  type(env, 'search-input', 'The');
  await wait(400);
  assert.strictEqual(env.doc.getElementById('search-input'), input, 'same input element after results arrive');
  assert.strictEqual(env.doc.activeElement, input, 'focus kept');
  type(env, 'search-input', 'The Bear');
  await wait(400);
  assert.strictEqual(env.doc.getElementById('search-input'), input);
  env.doc.querySelector('.search-result[data-id="501"]').click();
  await wait(5);
  assert.strictEqual(env.doc.getElementById('search-input'), input, 'selecting a result does not replace the input either');
  console.log('testSearchInputStaysStableWhileTyping passed.');
}

async function testSearchErrorVisibility() {
  const env = await start({ library: [] });
  env.window.fetch = (url, o) => url.startsWith('https://api.tvmaze.com/search')
    ? Promise.reject(new TypeError('Failed to fetch'))
    : (url.startsWith('https://api.github.com') ? env.gh.handle(url, o) : tvmazeFetch(url));
  click(env, 'tab-add');
  await wait(10);
  type(env, 'search-input', 'Downton');
  await wait(400);
  assert.ok(text(env, '.error-text').includes('Failed to fetch'), 'the real error is shown');
  assert.ok(text(env, '.error-text').startsWith('Couldn’t reach TVmaze'), 'in plain words first (ADD-10)');
  console.log('testSearchErrorVisibility passed.');
}

async function testWatchingOrdering() {
  // LIST-14: current shows by newest released episode, then ended shows in sink order.
  const env = await start({ library: [
    { showId: 999, platform: 'x', watchedEpisodeId: null },                      // running, latest aired 2020-01-01
    { showId: 251, platform: 'x', watchedEpisodeId: 20864, availableOrder: -5 }, // ENDED, several waiting
    { showId: 501, platform: 'x', watchedEpisodeId: 1002 },                      // running, latest aired 2026-06-25
    { showId: 888, platform: 'x', watchedEpisodeId: null, availableOrder: 0 },   // ENDED, one waiting
    { showId: 777, platform: 'x', watchedEpisodeId: null }                       // running, latest aired 2026-01-01
  ] });
  assert.deepStrictEqual(rowTitles(env), ['The Bear', 'Severance', 'Fresh Show', 'Downton Abbey', 'Fleabag'],
    'current shows newest release first, then ended shows');
  assert.deepStrictEqual(sectionTitles(env), {
    'Currently running shows': ['The Bear', 'Severance', 'Fresh Show'],
    "Ended shows I'm binging": ['Downton Abbey', 'Fleabag']
  }, 'Watching is split into two headed sections (LIST-14)');

  // Watching an episode of an ended show drops it to the bottom; the other moves up.
  click(env, 'mark-251');
  await wait(5);
  assert.deepStrictEqual(rowTitles(env), ['The Bear', 'Severance', 'Fresh Show', 'Fleabag', 'Downton Abbey'],
    'ended show sinks to the bottom after Mark watched; Fleabag percolates up');
  assert.ok(storedLibrary(env).find(i => i.showId === 251).availableOrder > 0, 'sink order saved and synced with the list');

  console.log('testWatchingOrdering passed.');
}

async function testPreviousNextEpisode() {
  const env = await start({ library: [{ showId: 501, platform: 'Hulu', watchedEpisodeId: 1002 }] });
  click(env, 'row-501');
  await wait(5);
  assert.ok(text(env, '.row-sub').includes('S04E03'), 'starts with S4E3 up next');

  // Previous: undo an accidental mark watched (DET-6).
  click(env, 'prev-episode-btn');
  await wait(5);
  assert.strictEqual(env.window.state.view, 'detail', 'stays on the detail screen');
  assert.ok(text(env, '.row-sub').includes('S04E02'), 'moved back one: S4E2 is next again');
  assert.ok(text(env, '#toast').includes('Now up to S04E02 - Sundae'), 'confirms where you are now');
  assert.strictEqual(storedLibrary(env)[0].watchedEpisodeId, 1001);

  click(env, 'prev-episode-btn');
  await wait(5);
  assert.strictEqual(storedLibrary(env)[0].watchedEpisodeId, null, 'back from the first episode: nothing watched');
  assert.ok(env.doc.getElementById('prev-episode-btn').disabled, 'Previous disabled when nothing is watched');

  // Next: skip forward without watching, all the way to caught up.
  click(env, 'next-episode-btn');
  click(env, 'next-episode-btn');
  click(env, 'next-episode-btn');
  await wait(5);
  assert.strictEqual(storedLibrary(env)[0].watchedEpisodeId, 1003, 'skipped forward three episodes');
  assert.ok(text(env, '.row-sub').includes('S04E04'), 'next up is the unaired S4E4');
  assert.ok(!env.doc.getElementById('mark-watched-btn'), 'no Mark watched for an unaired episode (V1)');
  click(env, 'next-episode-btn');
  await wait(5);
  assert.ok(text(env, '#toast').includes('Caught up on The Bear'), 'confirms caught up');
  assert.ok(env.doc.getElementById('next-episode-btn').disabled, 'Next disabled when there is no further episode');
  assert.ok(!env.doc.getElementById('prev-episode-btn').disabled, 'Previous still available when caught up');

  click(env, 'back-btn');
  await wait(5);
  assert.deepStrictEqual(segmentButtons(env), ['Watching0', 'Waiting1', 'Done0'], 'the show moved to the group its new place puts it in');
  await wait(80);
  assert.strictEqual(env.gh.content(env.gistId).library[0].watchedEpisodeId, 1004, 'the change synced to the gist');

  // Suspended shows have no Previous/Next.
  clickSegment(env, 'waiting');
  click(env, 'row-501');
  await wait(5);
  click(env, 'end-series-link');
  await wait(5);
  click(env, 'row-501');
  await wait(5);
  assert.ok(!env.doc.getElementById('prev-episode-btn') && !env.doc.getElementById('next-episode-btn'), 'no buttons while suspended');
  console.log('testPreviousNextEpisode passed.');
}

async function testEpisodesLeftOnDetail() {
  const env = await start({ library: [{ showId: 251, platform: '', watchedEpisodeId: 20864 }] });
  click(env, 'row-251');
  await wait(5);
  assert.ok(/Episodes left in season\s*3/.test(text(env, '.detail-table')));
  assert.ok(/Seasons remaining\s*1 of 2/.test(text(env, '.detail-table')));
  console.log('testEpisodesLeftOnDetail passed.');
}

// =====================================================================
// Show load failures (CLAUDE.md §4.8, LOAD-1..11)
// =====================================================================

// A show the mock TVmaze only serves when a test says so (via opts.tvmaze).
const slowHorses = {
  info: { id: 4242, name: 'Slow Horses', status: 'Running', premiered: '2022-04-01', webChannel: { name: 'Apple TV+' } },
  episodes: [{ id: 42001, season: 1, number: 1, name: 'Failure’s Contagious', airdate: '2022-04-01', runtime: 50, summary: '<p>Ep 1.</p>' }]
};
// Serves Slow Horses (show 4242) for as long as `on()` is true.
function serveSlowHorses(on) {
  return url => {
    const m = url.match(/\/shows\/4242(\/episodes\?specials=1)?$/);
    if (!m || !on()) return null;
    return Promise.resolve(response(200, m[1] ? slowHorses.episodes : Object.assign({}, slowHorses.info)));
  };
}
// TVmaze answers 404 for show 31337: it no longer exists (LOAD-3 "gone").
function goneShow(url) {
  return /\/shows\/31337(\/|$)/.test(url) ? Promise.resolve(response(404, { name: 'Not Found', status: 404 })) : null;
}
function failedRowTitles(env) {
  return [...env.doc.querySelectorAll('#failed-list .row-title')].map(t => t.childNodes[0].textContent.trim());
}

// A library where one show can't load right now (stored name) and one is
// gone from TVmaze (saved before 2.7.0, so no name).
function failingLibrary() {
  return [
    { showId: 501, name: 'The Bear', platform: 'Hulu', watchedEpisodeId: 1002 }, // loads -> Watching
    { showId: 4242, name: 'Slow Horses', platform: 'Apple TV+', watchedEpisodeId: null }, // temporary
    { showId: 31337, platform: 'Hulu', watchedEpisodeId: 5 } // gone, no stored name
  ];
}

async function testFailedShowsAreListedByName() {
  const env = await start({ library: failingLibrary(), tvmaze: goneShow });
  await wait(40);

  // LOAD-7: the banner names each show and offers Retry for the temporary one.
  const banner = text(env, '#load-banner');
  assert.ok(banner.includes('Couldn’t load: Slow Horses'), 'banner names the temporary failure');
  assert.ok(banner.includes('No longer on TVmaze: TVmaze show #31337'), 'banner names the gone show by id when no name is stored (LOAD-1)');
  assert.ok(env.doc.getElementById('retry-failed-btn'), 'banner has Retry');
  assert.ok(!env.doc.body.textContent.includes('Could not load data for one or more shows'), 'the old unnamed message is gone');

  // LOAD-4: Couldn't load section at the top of every segment; LOAD-5: not counted.
  for (const seg of ['watching', 'waiting', 'done']) {
    clickSegment(env, seg);
    await wait(5);
    assert.deepStrictEqual(failedRowTitles(env), ['Slow Horses', 'TVmaze show #31337'], 'failed shows listed on ' + seg);
    const firstLabel = env.doc.querySelector('#list-body .section-label');
    assert.strictEqual(firstLabel.textContent, 'Couldn’t load', 'the section comes first on ' + seg);
  }
  assert.deepStrictEqual(segmentButtons(env), ['Watching1', 'Waiting0', 'Done0'], 'failed shows are not counted (LOAD-5)');
  assert.ok(text(env, '#row-4242').includes('Apple TV+'), 'row shows the platform');
  assert.ok(text(env, '#row-4242').includes('Couldn’t load — tap to retry'));
  assert.ok(text(env, '#row-31337').includes('No longer on TVmaze — tap to delete'));
  assert.ok(!env.doc.getElementById('loading-line'), 'no loading line once everything has settled');

  // LOAD-10: search finds failed shows by stored name, tagged.
  type(env, 'list-search', 'slow');
  await wait(5);
  assert.deepStrictEqual(rowTitles(env), ['Slow Horses'], 'search matches the stored name');
  assert.strictEqual(text(env, '#row-4242 .group-tag'), 'Couldn’t load', 'tagged Couldn’t load');
  type(env, 'list-search', '');

  // Nothing about a failure is saved or synced.
  assert.ok(storedLibrary(env).every(i => !('failure' in i)), 'failure state is never stored');
  assert.strictEqual(env.gh.writes().length, 0, 'loading failures push nothing to the gist');
  console.log('testFailedShowsAreListedByName passed.');
}

async function testRetryTemporaryFailure() {
  let available = false;
  const env = await start({ library: failingLibrary(), tvmaze: url => goneShow(url) || serveSlowHorses(() => available)(url) });
  await wait(40);

  // LOAD-6: the failed-show screen; Retry that fails again says so.
  click(env, 'row-4242');
  await wait(5);
  assert.strictEqual(text(env, '.screen-title h1'), 'Slow Horses');
  assert.ok(text(env, '#failed-message').includes('couldn’t be loaded from TVmaze right now'));
  assert.ok(!env.doc.getElementById('failed-delete-btn'), 'no Delete for a temporary failure');
  click(env, 'failed-retry-btn');
  assert.strictEqual(text(env, '#failed-retry-btn'), 'Retrying…', 'Retry shows progress');
  await wait(30);
  assert.ok(text(env, '.error-text').includes('Still couldn’t load it'), 'a failed retry says so');

  // Retry that works: back to the list on the show's segment, with a toast.
  available = true;
  click(env, 'failed-retry-btn');
  await wait(30);
  assert.ok(env.doc.getElementById('list-body'), 'back on the main display');
  assert.strictEqual(env.doc.querySelector('.segments button.active').getAttribute('data-segment'), 'watching', 'on the show’s segment');
  assert.ok(text(env, '#toast').includes('Slow Horses loaded'));
  assert.ok(rowTitles(env).includes('Slow Horses') && !failedRowTitles(env).includes('Slow Horses'), 'listed normally now');
  assert.ok(!text(env, '#load-banner').includes('Couldn’t load:'), 'banner no longer names it');
  assert.ok(!env.doc.getElementById('retry-failed-btn'), 'no Retry left: only a gone show remains');
  console.log('testRetryTemporaryFailure passed.');
}

async function testBannerRetryAndForegroundRetry() {
  let available = false;
  let env = await start({ library: failingLibrary().slice(0, 2), tvmaze: serveSlowHorses(() => available) });
  await wait(40);
  available = true;
  click(env, 'retry-failed-btn');
  await wait(30);
  assert.ok(!env.doc.getElementById('load-banner'), 'banner disappears when nothing has failed (LOAD-7)');
  assert.ok(!env.doc.getElementById('failed-list'), 'section disappears too (LOAD-4)');
  assert.deepStrictEqual(segmentButtons(env), ['Watching2', 'Waiting0', 'Done0'], 'counted once loaded');

  // LOAD-11: coming back to the app tries temporary failures again.
  available = false;
  env = await start({ library: failingLibrary().slice(0, 2), tvmaze: serveSlowHorses(() => available) });
  await wait(40);
  assert.deepStrictEqual(failedRowTitles(env), ['Slow Horses']);
  available = true;
  env.doc.dispatchEvent(new env.window.Event('visibilitychange'));
  await wait(40);
  assert.deepStrictEqual(failedRowTitles(env), [], 'loaded on return to the app');
  assert.ok(rowTitles(env).includes('Slow Horses'));
  console.log('testBannerRetryAndForegroundRetry passed.');
}

async function testDeleteGoneShow() {
  const env = await start({ library: failingLibrary(), tvmaze: goneShow });
  await wait(40);
  click(env, 'row-31337');
  await wait(5);
  assert.strictEqual(text(env, '.screen-title h1'), 'TVmaze show #31337');
  assert.ok(text(env, '#app').includes('Watching on'), 'platform shown');
  assert.ok(text(env, '#failed-message').includes('TVmaze no longer has this show'));
  assert.ok(!env.doc.getElementById('failed-retry-btn'), 'no Retry for a gone show');
  assert.strictEqual(storedLibrary(env).length, 3, 'never deleted automatically (LOAD-9)');

  click(env, 'failed-delete-btn');
  await wait(80);
  assert.ok(env.doc.getElementById('list-body'), 'back on the main display');
  assert.deepStrictEqual(storedLibrary(env).map(i => i.showId), [501, 4242], 'removed from this device');
  assert.deepStrictEqual(env.gh.content(env.gistId).library.map(i => i.showId), [501, 4242], 'and from the gist (DET-3)');
  assert.ok(!text(env, '#load-banner').includes('No longer on TVmaze'), 'banner no longer lists it');
  console.log('testDeleteGoneShow passed.');
}

async function testShowNamesAreStored() {
  // LOAD-1: names fill in on load, on this device only (no push).
  const env = await start({ library: [{ showId: 501, platform: 'Hulu', watchedEpisodeId: 1002 }] });
  await wait(80);
  assert.strictEqual(storedLibrary(env)[0].name, 'The Bear', 'name filled in on load');
  assert.strictEqual(env.gh.writes().length, 0, 'filling in a name never pushes by itself');
  assert.strictEqual(storedSettings(env).lastLocalChangeAt, T0, 'and never makes this device look newer than the gist');

  // Added shows store their name, and it reaches the gist with the add.
  await selectResult(env, 'fleabag', 888);
  type(env, 'platform-input', 'Prime');
  click(env, 'submit-add-btn');
  await wait(100);
  const gistShows = env.gh.content(env.gistId).library;
  assert.strictEqual(gistShows.find(i => i.showId === 888).name, 'Fleabag', 'added show saved with its name');
  assert.strictEqual(gistShows.find(i => i.showId === 501).name, 'The Bear', 'filled-in names go along with the next change');

  // A gist written before 2.7.0 (no names) is still valid; a non-string name isn't.
  assert.ok(env.window.isValidLibrary([{ showId: 1 }]));
  assert.ok(!env.window.isValidLibrary([{ showId: 1, name: 5 }]));
  console.log('testShowNamesAreStored passed.');
}

async function testRateLimitedShowIsRetried() {
  // LOAD-2: a 429 waits and retries; after TVMAZE_429_RETRIES it fails as temporary.
  let refusals = 1;
  const tooFast = url => (/\/shows\/501(\/|$)/.test(url) && refusals-- > 0) ? Promise.resolve(response(429, {})) : null;
  let env = await start({ library: [{ showId: 501, platform: 'Hulu', watchedEpisodeId: 1002 }], tvmaze: tooFast, constants: { TVMAZE_RETRY_MS: 20 } });
  await wait(80);
  assert.deepStrictEqual(rowTitles(env), ['The Bear'], 'loaded after one automatic retry');
  assert.ok(!env.doc.getElementById('load-banner'));

  refusals = 99;
  env = await start({ library: [{ showId: 501, name: 'The Bear', platform: 'Hulu', watchedEpisodeId: 1002 }], tvmaze: tooFast, constants: { TVMAZE_RETRY_MS: 10 } });
  await wait(120);
  assert.deepStrictEqual(failedRowTitles(env), ['The Bear'], 'still refused after the retries: listed as couldn’t load');
  const showRequests = env.tvmazeLog.filter(r => /\/shows\/501$/.test(r.url)).length;
  assert.strictEqual(showRequests, 3, 'one request plus two automatic retries');
  console.log('testRateLimitedShowIsRetried passed.');
}

async function testTvmazeRequestsGoOutAtOnce() {
  // LOAD-2: with no refusal from TVmaze, every request starts at once (no
  // pacing), so the whole list appears straight away. Pacing constants are
  // made tiny so any pacing would show as gaps between requests.
  // Four shows (eight requests), none of them in Watching.
  const library = mixedLibrary().filter(i => i.showId !== 501);
  const env = await start({ library, constants: { TVMAZE_MAX_REQUESTS: 2, TVMAZE_WINDOW_MS: 150 } });
  const starts = env.tvmazeLog.map(r => r.at);
  assert.strictEqual(starts.length, 8, 'every request already started');
  assert.ok(starts[7] - starts[0] < 30, 'no gaps between requests (' + Math.round(starts[7] - starts[0]) + ' ms)');
  assert.deepStrictEqual(segmentButtons(env), ['Watching0', 'Waiting3', 'Done1'], 'every show loaded straight away');
  assert.ok(!env.doc.getElementById('loading-line'), 'nothing left loading');
  console.log('testTvmazeRequestsGoOutAtOnce passed.');
}

async function testLoadingLine() {
  // LOAD-8: while a show is still arriving, the loading line counts it and
  // the empty-state message is held back; both settle once it arrives.
  const library = mixedLibrary().filter(i => i.showId !== 501);
  const slow = url => /\/shows\/777(\/|$)/.test(url) ? wait(250).then(() => tvmazeFetch(url)) : null;
  const env = await start({ library, tvmaze: slow });
  assert.strictEqual(text(env, '#loading-line'), 'Loading 1 more show…', 'loading line while a show is still arriving');
  assert.ok(!env.doc.querySelector('#list-body .empty'), 'no "nothing to watch" message while shows are still loading');
  await wait(300);
  assert.ok(!env.doc.getElementById('loading-line'), 'loading line gone when done');
  assert.deepStrictEqual(segmentButtons(env), ['Watching0', 'Waiting3', 'Done1'], 'every show loaded');
  assert.ok(env.doc.querySelector('#list-body .empty'), 'empty Watching message once loading is finished');
  console.log('testLoadingLine passed.');
}

async function testTvmazePacingAfterRefusal() {
  // LOAD-2: a 429 turns pacing on: the retry, and requests made while
  // pacing, keep to TVMAZE_MAX_REQUESTS per TVMAZE_WINDOW_MS. Once a full
  // window passes with no paced request, requests go out at once again.
  const library = mixedLibrary().filter(i => i.showId !== 501);
  let refusals = 1;
  // The refusal arrives after a short network delay, as a real one would,
  // so the first eight requests are all sent before it.
  const tooFast = url => (/\/shows\/777$/.test(url) && refusals-- > 0) ? wait(10).then(() => response(429, {})) : null;
  const env = await start({ library, tvmaze: tooFast, constants: { TVMAZE_MAX_REQUESTS: 2, TVMAZE_WINDOW_MS: 300, TVMAZE_RETRY_MS: 20 } });
  // Timeline: burst at 0, refusal at ~10, retry waits for the window (~300),
  // pacing lasts until a window after the last paced request.
  const first = env.tvmazeLog[0].at;
  assert.ok(env.tvmazeLog[7].at - first < 30, 'the first eight requests went out at once');
  await wait(400);
  const retry = env.tvmazeLog.filter(r => /\/shows\/777$/.test(r.url))[1];
  assert.ok(retry, 'refused request retried');
  assert.ok(retry.at - first >= 295, 'retry waited for the window (' + Math.round(retry.at - first) + ' ms)');
  assert.deepStrictEqual(segmentButtons(env), ['Watching0', 'Waiting3', 'Done1'], 'refused show loaded after the retry');

  // Still pacing: four requests made now are spaced two per window.
  const before = env.tvmazeLog.length;
  await Promise.all([501, 777, 999, 888].map(id => env.window.tvmazeGet('/shows/' + id)));
  const paced = env.tvmazeLog.slice(before).map(r => r.at);
  assert.strictEqual(paced.length, 4);
  for (let i = 2; i < paced.length; i++) {
    assert.ok(paced[i] - paced[i - 2] >= 295, 'paced request ' + i + ' waited for the window (' + Math.round(paced[i] - paced[i - 2]) + ' ms)');
  }

  // A quiet window later, pacing is off again.
  await wait(350);
  const after = env.tvmazeLog.length;
  await Promise.all([501, 777, 999, 888].map(id => env.window.tvmazeGet('/shows/' + id)));
  const free = env.tvmazeLog.slice(after).map(r => r.at);
  assert.ok(free[3] - free[0] < 30, 'requests go out at once again (' + Math.round(free[3] - free[0]) + ' ms)');
  console.log('testTvmazePacingAfterRefusal passed.');
}

async function testTvmazePacingDefaults() {
  const env = await start({ library: [] });
  assert.strictEqual(env.window.TVMAZE_MAX_REQUESTS, 20, 'about 20 requests...');
  assert.strictEqual(env.window.TVMAZE_WINDOW_MS, 10000, '...per 10 seconds (LOAD-2)');
  assert.strictEqual(env.window.TVMAZE_RETRY_MS, 10000, 'wait 10 s after a 429 without Retry-After');
  assert.strictEqual(env.window.TVMAZE_429_RETRIES, 2);
  assert.strictEqual(env.window.TVMAZE_TIMEOUT_MS, 20000, '20 s request time limit (LOAD-16)');
  assert.strictEqual(env.window.STALE_AFTER_MS, 12 * 3600 * 1000, 'refetch data older than 12 hours (LOAD-14)');
  console.log('testTvmazePacingDefaults passed.');
}

// =====================================================================
// Reliability fixes (CLAUDE.md §4.9)
// =====================================================================

async function testChangedEpisodesAreNotReset() {
  // LOAD-12: The Bear's stored episode (9999) is no longer on TVmaze.
  const lost = { showId: 501, name: 'The Bear', platform: 'Hulu', watchedEpisodeId: 9999, watchedCode: 'S03E10' };
  const env = await start({ library: [lost, { showId: 777, platform: '', watchedEpisodeId: 7001 }] });
  await wait(60);
  assert.deepStrictEqual(failedRowTitles(env), ['The Bear'], 'listed under Couldn’t load, not reset to the start');
  assert.ok(text(env, '#row-501').includes('Episodes changed on TVmaze — tap to fix'));
  assert.ok(text(env, '#load-banner').includes('Episodes changed on TVmaze: The Bear'));
  assert.ok(!env.doc.getElementById('retry-failed-btn'), 'Retry does not apply');
  assert.deepStrictEqual(segmentButtons(env), ['Watching0', 'Waiting1', 'Done0'], 'not counted');
  assert.strictEqual(storedLibrary(env)[0].watchedEpisodeId, 9999, 'progress left exactly as it was');
  assert.strictEqual(env.gh.writes().length, 0, 'nothing pushed');

  click(env, 'row-501');
  await wait(5);
  assert.ok(text(env, '#failed-message').includes('last episode you watched can no longer be found'));
  assert.strictEqual(text(env, '#last-watched-code'), 'S03E10', 'shows where they were (LOAD-13)');
  assert.ok(env.doc.getElementById('failed-delete-btn') && !env.doc.getElementById('failed-retry-btn'));

  // Fixed on another device (deleted and re-added): a pull clears it.
  const gist = env.gh.content(env.gistId);
  gist.library[0] = { showId: 501, name: 'The Bear', platform: 'Hulu', watchedEpisodeId: 1002 };
  gist.updatedAt = '2026-07-12T13:00:00.000Z';
  env.gh.gists[env.gistId].files['myshows.json'].content = JSON.stringify(gist);
  click(env, 'back-btn');
  env.doc.dispatchEvent(new env.window.Event('visibilitychange'));
  await wait(80);
  assert.deepStrictEqual(failedRowTitles(env), [], 'no longer listed as changed');
  assert.deepStrictEqual(segmentButtons(env), ['Watching1', 'Waiting1', 'Done0']);
  console.log('testChangedEpisodesAreNotReset passed.');
}

async function testWatchedCodeIsKept() {
  // LOAD-13: filled in on load (device only), updated with progress (synced).
  const env = await start({ library: [{ showId: 501, platform: 'Hulu', watchedEpisodeId: 1002 }] });
  await wait(60);
  assert.strictEqual(storedLibrary(env)[0].watchedCode, 'S04E02', 'filled in on load');
  assert.strictEqual(env.gh.writes().length, 0, 'without pushing');
  click(env, 'mark-501');
  await wait(80);
  assert.strictEqual(env.gh.content(env.gistId).library[0].watchedCode, 'S04E03', 'Mark watched updates it, and it syncs');
  clickSegment(env, 'waiting'); // caught up: next episode airs in August
  click(env, 'row-501');
  await wait(5);
  click(env, 'prev-episode-btn');
  await wait(5);
  assert.strictEqual(storedLibrary(env)[0].watchedCode, 'S04E02', 'Previous episode updates it');
  console.log('testWatchedCodeIsKept passed.');
}

async function testTodayIsTheLocalDate() {
  // DATE-1: 9 PM on July 12 in Denver is already July 13 in UTC. An
  // episode airing July 13 is "Tomorrow", not ready to watch.
  const savedTz = process.env.TZ;
  process.env.TZ = 'America/Denver';
  try {
    const tomorrowEp = { id: 42002, season: 1, number: 2, name: 'Next', airdate: '2026-07-13', runtime: 50 };
    const tvmaze = url => {
      const m = url.match(/\/shows\/4242(\/episodes\?specials=1)?$/);
      if (!m) return null;
      return Promise.resolve(response(200, m[1] ? slowHorses.episodes.concat([tomorrowEp]) : Object.assign({}, slowHorses.info)));
    };
    const env = await start({ library: [{ showId: 4242, platform: 'Apple TV+', watchedEpisodeId: 42001 }], tvmaze });
    freezeDate(env.window, '2026-07-13T03:00:00Z');
    env.doc.dispatchEvent(new env.window.Event('visibilitychange')); // recompute for "now" (LOAD-14)
    await wait(40);
    assert.deepStrictEqual(segmentButtons(env), ['Watching0', 'Waiting1', 'Done0'], 'not ready to watch yet');
    clickSegment(env, 'waiting');
    assert.ok(text(env, '#row-4242').includes('Tomorrow'), 'counts down from the local date');
  } finally {
    if (savedTz === undefined) delete process.env.TZ; else process.env.TZ = savedTz;
  }
  console.log('testTodayIsTheLocalDate passed.');
}

async function testReturnRefreshesStatusAndOldData() {
  // LOAD-14: back in the app on a later day, Severance's next episode has
  // aired, so it moves to Watching without a reload.
  // (Data counts as fresh here, so only the recompute is tested.)
  let env = await start({ library: [{ showId: 777, platform: '', watchedEpisodeId: 7001 }], constants: { STALE_AFTER_MS: 1e12 } });
  await wait(40);
  assert.deepStrictEqual(segmentButtons(env), ['Watching0', 'Waiting1', 'Done0']);
  freezeDate(env.window, '2026-09-02T12:00:00');
  env.doc.dispatchEvent(new env.window.Event('visibilitychange'));
  await wait(40);
  assert.deepStrictEqual(segmentButtons(env), ['Watching1', 'Waiting0', 'Done0'], 'recomputed for today');
  assert.strictEqual(env.tvmazeLog.length, 2, 'fresh data is not fetched again');

  // Old data is refetched; if that fails, the show keeps its data (LOAD-15).
  let failRefresh = false;
  env = await start({ library: [{ showId: 777, platform: '', watchedEpisodeId: 7001 }],
    constants: { STALE_AFTER_MS: -1 }, tvmaze: url => (failRefresh && /\/shows\/777/.test(url)) ? Promise.reject(new TypeError('Load failed')) : null });
  await wait(40);
  failRefresh = true;
  env.doc.dispatchEvent(new env.window.Event('visibilitychange'));
  await wait(60);
  assert.strictEqual(env.tvmazeLog.length, 4, 'old data fetched again');
  assert.deepStrictEqual(segmentButtons(env), ['Watching0', 'Waiting1', 'Done0'], 'still listed with its existing data');
  assert.deepStrictEqual(failedRowTitles(env), [], 'not moved to Couldn’t load');
  assert.ok(!env.doc.getElementById('load-banner'));
  console.log('testReturnRefreshesStatusAndOldData passed.');
}

async function testRequestTimeLimit() {
  // LOAD-16: a request that never answers becomes a temporary failure.
  const env = await start({ library: [{ showId: 4242, name: 'Slow Horses', platform: 'Apple TV+', watchedEpisodeId: null }],
    constants: { TVMAZE_TIMEOUT_MS: 40 }, tvmaze: url => /\/shows\/4242/.test(url) ? new Promise(() => {}) : null });
  await wait(100);
  assert.deepStrictEqual(failedRowTitles(env), ['Slow Horses'], 'listed as couldn’t load');
  assert.ok(text(env, '#row-4242').includes('tap to retry'), 'temporary');
  assert.ok(!env.doc.getElementById('loading-line'), 'no longer loading');
  console.log('testRequestTimeLimit passed.');
}

async function testDamagedLocalCopyIsNeverPushed() {
  // GST-20: the device thinks it has the newest change, but its copy is
  // damaged. It must pull the gist, not push an empty list over it.
  const library = [{ showId: 501, platform: 'Hulu', watchedEpisodeId: 1002 }, { showId: 777, platform: '', watchedEpisodeId: 7001 }];
  const gh = makeGitHub();
  const gistId = gh.addGist(payload(library));
  const env = await start({ gh, library, gistId, localLibrary: [{ showId: 'damaged' }],
    settings: { gistId, token: 'good', lastSyncedAt: T0, lastLocalChangeAt: '2026-07-12T11:00:00.000Z' } });
  await wait(100);
  assert.strictEqual(gh.writes().length, 0, 'nothing pushed');
  assert.strictEqual(gh.content(gistId).library.length, 2, 'gist unchanged');
  assert.deepStrictEqual(storedLibrary(env).map(i => i.showId), [501, 777], 'device reloaded from the gist');
  assert.deepStrictEqual(segmentButtons(env), ['Watching1', 'Waiting1', 'Done0']);
  console.log('testDamagedLocalCopyIsNeverPushed passed.');
}

async function testMessagesStackAndDismiss() {
  // MSG-1 / ADD-9: two not-found messages don't overwrite each other.
  const env = await start({ library: [
    { showId: 501, platform: 'Hulu', watchedEpisodeId: null, pendingSeasonNumber: { season: 9, number: 4 } },
    { showId: 777, platform: '', watchedEpisodeId: null, pendingSeasonNumber: { season: 7, number: 1 } }] });
  await wait(80);
  const notices = () => [...env.doc.querySelectorAll('.notice p')].map(p => p.textContent);
  assert.strictEqual(notices().length, 2, 'both messages shown');
  assert.ok(notices().some(n => n === 'Couldn’t find season 9 episode 4 of The Bear on TVmaze, so it starts from the beginning. If that’s wrong, delete it and add it again.'));
  env.doc.querySelector('.notice-dismiss').click();
  assert.strictEqual(notices().length, 1, 'dismissing removes one');
  clickSegment(env, 'waiting');
  assert.strictEqual(notices().length, 1, 'the other stays until dismissed');

  // The save message clears itself once a save works again.
  const proto = env.window.Storage.prototype;
  const realSetItem = proto.setItem;
  proto.setItem = function () { throw new Error('QuotaExceededError'); };
  clickSegment(env, 'watching');
  click(env, 'mark-501');
  await wait(5);
  assert.ok(env.doc.getElementById('save-failed'), 'save failure shown');
  proto.setItem = realSetItem;
  click(env, 'mark-501');
  await wait(5);
  assert.ok(!env.doc.getElementById('save-failed'), 'gone after a successful save');
  console.log('testMessagesStackAndDismiss passed.');
}

async function testSearchErrorsInPlainWords() {
  // ADD-10: 429 after the automatic retries.
  const env = await start({ library: [], constants: { TVMAZE_RETRY_MS: 5 },
    tvmaze: url => url.includes('/search/shows') ? Promise.resolve(response(429, {})) : null });
  click(env, 'tab-add');
  await wait(10);
  type(env, 'search-input', 'Downton');
  await wait(450);
  assert.strictEqual(text(env, '.error-text'), 'TVmaze is busy. Wait a moment and try again. (TVmaze returned 429)');
  console.log('testSearchErrorsInPlainWords passed.');
}


// =====================================================================
// Instant list from saved show data (§4.10)
// =====================================================================

async function testListDrawnFromSavedData() {
  // LOAD-17: a first open loads from TVmaze and saves every show's data.
  const first = await start({ library: mixedLibrary() });
  await wait(40);
  assert.deepStrictEqual(savedShowIds(first), [251, 501, 777, 888, 999], 'every show saved on the device');
  const bear = JSON.parse(savedShowData(first)[SHOW_DATA_PREFIX + 501]);
  assert.deepStrictEqual(bear.show, { id: 501, name: 'The Bear', status: 'Running' });
  assert.strictEqual(bear.episodes.find(e => e.id === 1003).summary, '<p>Ep 3.</p>', 'next episode keeps its synopsis');
  assert.ok(!('summary' in bear.episodes.find(e => e.id === 1001)), 'other episodes are trimmed');
  assert.ok(!JSON.stringify(first.gh.content(first.gistId)).includes('airdate'), 'saved data never reaches the gist');

  // LOAD-18: the next open draws the complete list before TVmaze answers.
  const held = heldTvmaze();
  const env = await start({ library: mixedLibrary(), storage: savedShowData(first), tvmaze: held.handler });
  assert.deepStrictEqual(segmentButtons(env), ['Watching1', 'Waiting3', 'Done1'], 'complete counts at once');
  assert.ok(!env.doc.getElementById('loading-line'), 'no loading line with saved data');
  assert.deepStrictEqual(sectionTitles(env)['Currently running shows'], ['The Bear'], 'rows drawn from saved data');
  assert.ok(env.tvmazeLog.length >= 10, 'every show is still refreshed from TVmaze in the background');
  click(env, 'row-501');
  await wait(5);
  assert.ok(text(env, '#app').includes('Ep 3.'), 'detail shows the saved synopsis');
  click(env, 'tab-show');

  held.release();
  await wait(40);
  assert.deepStrictEqual(segmentButtons(env), ['Watching1', 'Waiting3', 'Done1'], 'unchanged after the refresh');
  assert.strictEqual(env.gh.writes().length, 0, 'drawing from saved data pushes nothing');
  console.log('testListDrawnFromSavedData passed.');
}

async function testSavedDataSkippedAndRemoved() {
  const first = await start({ library: mixedLibrary() });
  await wait(40);
  const storage = savedShowData(first);
  storage[SHOW_DATA_PREFIX + 4242] = storage[SHOW_DATA_PREFIX + 501].replace('"id":501', '"id":4242'); // not in the library
  storage[SHOW_DATA_PREFIX + 888] = '{not json'; // damaged

  // Show 501's progress is newer than its saved episodes (another device):
  // the saved data isn't used, and LOAD-12 isn't decided from it.
  const library = mixedLibrary();
  library[0].watchedEpisodeId = 1999;
  const held = heldTvmaze();
  const env = await start({ library, storage, tvmaze: held.handler });
  assert.strictEqual(text(env, '#loading-line'), 'Loading 2 more shows…', 'unusable and damaged saved data load as before');
  assert.ok(!env.doc.getElementById('failed-list'), 'not marked changed from saved data');
  assert.ok(!savedShowIds(env).includes(4242), 'saved data for a show not in the library is removed at startup');
  held.release();
  await wait(40);

  // Deleting a show removes its saved data (LOAD-17).
  clickSegment(env, 'waiting');
  await wait(5);
  click(env, 'row-999');
  await wait(5);
  click(env, 'remove-link');
  await wait(5);
  assert.ok(!savedShowIds(env).includes(999), 'removed on delete');

  // A pull that removes a show removes its saved data.
  const remote = storedLibrary(env).filter(i => i.showId !== 777);
  env.gh.gists[env.gistId].files['myshows.json'].content = JSON.stringify(payload(remote, '2026-12-01T00:00:00.000Z'));
  env.doc.dispatchEvent(new env.window.Event('visibilitychange'));
  await wait(60);
  assert.ok(!storedLibrary(env).some(i => i.showId === 777), 'pull applied');
  assert.ok(!savedShowIds(env).includes(777), 'removed when a sync removes the show');

  // Disconnect removes all of it (SYN-6).
  click(env, 'tab-settings');
  await wait(5);
  click(env, 'settings-sync');
  await wait(5);
  click(env, 'disconnect-btn');
  await wait(5);
  assert.deepStrictEqual(savedShowIds(env), [], 'removed on Disconnect');
  console.log('testSavedDataSkippedAndRemoved passed.');
}

async function testFailedRefreshKeepsSavedData() {
  // LOAD-15 with saved data: offline, the list still opens complete.
  const first = await start({ library: mixedLibrary() });
  await wait(40);
  const held = heldTvmaze();
  held.failAll = true;
  const env = await start({ library: mixedLibrary(), storage: savedShowData(first), tvmaze: held.handler });
  await wait(40);
  assert.deepStrictEqual(segmentButtons(env), ['Watching1', 'Waiting3', 'Done1'], 'every show listed from saved data');
  assert.ok(!env.doc.getElementById('failed-list'), 'nothing listed as failed');
  assert.deepStrictEqual(savedShowIds(env), [251, 501, 777, 888, 999], 'saved data kept');
  console.log('testFailedRefreshKeepsSavedData passed.');
}

async function testGoneOverridesSavedData() {
  // LOAD-19: a 404 marks the show gone even though it has saved data.
  const first = await start({ library: mixedLibrary() });
  await wait(40);
  const storage = savedShowData(first);
  storage[SHOW_DATA_PREFIX + 31337] = storage[SHOW_DATA_PREFIX + 888].replace('"id":888', '"id":31337');
  const library = mixedLibrary().concat([{ showId: 31337, name: 'Old Show', platform: 'Hulu', watchedEpisodeId: 8001 }]);
  const env = await start({ library, storage, tvmaze: goneShow });
  await wait(40);
  assert.deepStrictEqual(failedRowTitles(env), ['Old Show'], 'listed under Couldn’t load');
  assert.ok(text(env, '#row-31337').includes('No longer on TVmaze'), 'as gone');
  assert.deepStrictEqual(segmentButtons(env), ['Watching1', 'Waiting3', 'Done1'], 'no longer counted');
  assert.ok(!savedShowIds(env).includes(31337), 'its saved data is removed');
  console.log('testGoneOverridesSavedData passed.');
}

async function testSynopsisNotSaved() {
  // DET-7: Mark watched while offline moves to an episode whose synopsis
  // wasn't saved; it is left out, not shown as "No synopsis available."
  const library = [{ showId: 501, name: 'The Bear', platform: 'Hulu', watchedEpisodeId: 1001 }];
  const first = await start({ library });
  await wait(40);
  const held = heldTvmaze();
  held.failAll = true;
  const env = await start({ library, storage: savedShowData(first), tvmaze: held.handler });
  await wait(40);
  click(env, 'row-501');
  await wait(5);
  assert.ok(text(env, '#app').includes('Ep 2.'), 'saved synopsis of the next episode');
  click(env, 'mark-watched-btn');
  await wait(5);
  assert.ok(text(env, '#app').includes('S04E03'), 'moved on to S04E03');
  assert.ok(!text(env, '#app').includes('Synopsis'), 'no Synopsis heading without a saved synopsis');
  assert.ok(!text(env, '#app').includes('No synopsis available'), 'never claims TVmaze has none');
  assert.ok(!env.doc.querySelector('.episode-image'), 'no image either');

  // Back online, the refreshed data brings it back and saves it.
  held.failAll = false;
  held.release();
  env.window.refreshComputedFor(env.window.state.library);
  await wait(40);
  assert.ok(text(env, '#app').includes('Ep 3.'), 'synopsis shown once fresh data arrives');
  const saved = JSON.parse(savedShowData(env)[SHOW_DATA_PREFIX + 501]);
  assert.strictEqual(saved.episodes.find(e => e.id === 1003).summary, '<p>Ep 3.</p>', 'new next episode saved with its synopsis');
  console.log('testSynopsisNotSaved passed.');
}

async function testFullStorageIsSilent() {
  // LOAD-17: saving show data is best effort; a full device shows nothing
  // and the app works as before.
  const env = await start({
    library: mixedLibrary(),
    beforeEval: window => {
      const realSetItem = window.Storage.prototype.setItem;
      window.Storage.prototype.setItem = function (key, value) {
        if (key.startsWith(SHOW_DATA_PREFIX)) throw new Error('QuotaExceededError');
        return realSetItem.call(this, key, value);
      };
    }
  });
  await wait(40);
  assert.deepStrictEqual(segmentButtons(env), ['Watching1', 'Waiting3', 'Done1'], 'list loads');
  assert.deepStrictEqual(savedShowIds(env), [], 'nothing saved');
  assert.ok(!text(env, '#app').includes('Could not save'), 'no save failure message');
  console.log('testFullStorageIsSilent passed.');
}

// =====================================================================
// MOVED-1 (2.9.1): My Shows has moved to myshows.fyi
// =====================================================================

const MOVED_URL = 'https://myshows.fyi/myshows/';

async function testMovedNoticeEverywhere() {
  const env = await start({ library: [{ showId: 501, platform: 'Hulu', watchedEpisodeId: 1002 }] });
  const notice = () => env.doc.getElementById('moved-notice');
  assert.ok(notice(), 'shown on the main display');
  assert.ok(notice().textContent.includes('My Shows has moved to myshows.fyi'), 'says where it moved');
  assert.ok(notice().textContent.includes('GitHub token'), 'says to have the token ready');
  assert.ok(notice().textContent.includes('Settings › Sync'), 'says where to paste it');
  const link = env.doc.getElementById('moved-link');
  assert.strictEqual(link.getAttribute('href'), MOVED_URL, 'links to the new address');
  assert.strictEqual(link.getAttribute('target'), '_blank', 'opens it in the browser, leaving this app open');
  assert.ok(env.doc.getElementById('copy-token-btn'), 'offers to copy the token');
  assert.deepStrictEqual(rowTitles(env), ['The Bear'], 'the list still works under it');
  click(env, 'tab-settings');
  await wait(5);
  assert.ok(notice(), 'shown on Settings');
  click(env, 'settings-sync');
  await wait(5);
  assert.ok(notice(), 'shown on Settings › Sync');
  click(env, 'tab-add');
  await wait(5);
  assert.ok(!notice(), 'not on Add Show');
  const setup = await start();
  assert.ok(setup.doc.getElementById('moved-notice'), 'shown on Setup');
  assert.ok(setup.doc.getElementById('moved-notice').textContent.includes('start there'), 'new users are sent to the new address');
  assert.ok(!setup.doc.getElementById('copy-token-btn'), 'no token to copy before connecting');
  console.log('testMovedNoticeEverywhere passed.');
}

async function testCopyToken() {
  const env = await start({ library: [] });
  const copied = [];
  Object.defineProperty(env.window.navigator, 'clipboard', { configurable: true, value: { writeText: (t) => { copied.push(t); return Promise.resolve(); } } });
  click(env, 'copy-token-btn');
  await wait(10);
  assert.deepStrictEqual(copied, ['good'], 'the token on this device is copied');
  assert.ok(text(env, '#moved-notice').includes('Token copied'), 'confirmed');
  assert.ok(!env.doc.getElementById('token-reveal'), 'not shown on screen');
  assert.strictEqual(env.gh.calls.filter(c => c.method !== 'GET').length, 0, 'nothing written anywhere');

  // No clipboard (or it refuses): the token is shown to copy by hand.
  const env2 = await start({ library: [] });
  Object.defineProperty(env2.window.navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('denied')) } });
  click(env2, 'copy-token-btn');
  await wait(10);
  const field = env2.doc.getElementById('token-reveal');
  assert.ok(field, 'the token is shown instead');
  assert.strictEqual(field.value, 'good');
  assert.ok(field.readOnly, 'read-only');
  assert.ok(text(env2, '#moved-notice').includes('Couldn’t copy'), 'says why');
  console.log('testCopyToken passed.');
}

(async () => {
  try {
    await testSetupBlocksAppUntilConnected();
    await testFirstDeviceCreatesSecretGist();
    await testSecondDeviceLoadsExistingGist();
    await testPickerWhenSeveralListsExist();
    await testOnlyInvalidListStartsNewGist();
    await testAddShowFlowAndPush();
    await testAddScreenMarksShowsAlreadyInList();
    await testPlatformRequired();
    await testWhereAreYouUpTo();
    await testAddWhenDetailsCannotLoad();
    await testVersionLine();
    await testAboutLink();
    await testSegmentsSearchAndNavigation();
    await testSuspendReactivateAndDelete();
    await testPullOnLoadAndOnResume();
    await testDeviceNewerPushesOnLoad();
    await testOfflineKeepsLocalChanges();
    await testTokenRejectedThenChanged();
    await testGistDeletedRecreate();
    await testMalformedRemoteNotApplied();
    await testRateLimit();
    await testInvalidLocalListIsNeverPushed();
    await testBackupAndRestore();
    await testV1BackupImport();
    await testDisconnect();
    await testV1DataIsIgnored();
    await testDuplicateSpecialsRegression();
    await testSearchInputStaysStableWhileTyping();
    await testSearchErrorVisibility();
    await testWatchingOrdering();
    await testEpisodesLeftOnDetail();
    await testPreviousNextEpisode();
    await testFailedShowsAreListedByName();
    await testRetryTemporaryFailure();
    await testBannerRetryAndForegroundRetry();
    await testDeleteGoneShow();
    await testShowNamesAreStored();
    await testRateLimitedShowIsRetried();
    await testTvmazeRequestsGoOutAtOnce();
    await testLoadingLine();
    await testTvmazePacingAfterRefusal();
    await testTvmazePacingDefaults();
    await testChangedEpisodesAreNotReset();
    await testWatchedCodeIsKept();
    await testTodayIsTheLocalDate();
    await testReturnRefreshesStatusAndOldData();
    await testRequestTimeLimit();
    await testDamagedLocalCopyIsNeverPushed();
    await testMessagesStackAndDismiss();
    await testSearchErrorsInPlainWords();
    await testListDrawnFromSavedData();
    await testSavedDataSkippedAndRemoved();
    await testFailedRefreshKeepsSavedData();
    await testGoneOverridesSavedData();
    await testSynopsisNotSaved();
    await testFullStorageIsSilent();
    await testMovedNoticeEverywhere();
    await testCopyToken();
    console.log('All app integration tests passed.');
    openWindows.forEach(w => w.close());
  } catch (err) {
    console.error('TEST FAILED:', err);
    process.exit(1);
  }
})();
