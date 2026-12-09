'use strict';
/**
 * Unit tests for dread-steed. jsforce is replaced with a fake connection,
 * so nothing here talks to Salesforce.
 */
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const indexPath = path.join(__dirname, '..', 'index.js');
const jsforcePath = require.resolve('jsforce');

// ---- fake jsforce -----------------------------------------------------------
// `state.script` maps an operation ('query', 'create', 'update', 'delete') to a list of
// outcomes consumed in order: an Error to fail that call, anything else to succeed with it.
let state;

function sfError(code) {
  return Object.assign(new Error(code + ': something went wrong'), { errorCode: code });
}

function respond(op, args, cb) {
  state.calls.push({ op, args, user: state.logins[state.logins.length - 1] });
  const queue = state.script[op] || [];
  const outcome = queue.length ? queue.shift() : { ok: op };
  setImmediate(() => (outcome instanceof Error ? cb(outcome) : cb(null, outcome)));
}

class FakeConnection {
  constructor(opts) { state.connections.push(opts); }
  login(username, password, cb) {
    state.logins.push(username);
    state.passwords.push(password);
    const fail = state.loginFailures.shift();
    setImmediate(() => cb(fail || null));
  }
  logout(cb) { state.logouts++; setImmediate(() => cb(null)); }
  query(q, cb) { respond('query', [q], cb); }
  sobject(name) {
    return {
      create: (obj, cb) => respond('create', [name, obj], cb),
      update: (obj, cb) => respond('update', [name, obj], cb),
      delete: (id, cb) => respond('delete', [name, id], cb),
    };
  }
}

// index.js keeps its state at module level, so load a fresh copy for every test.
// Its event emitter is private; grab it while the module registers its first listener.
const EventEmitter = require('node:events');
let emitter;

function loadPool() {
  require.cache[jsforcePath] = {
    id: jsforcePath, filename: jsforcePath, loaded: true,
    exports: { Connection: FakeConnection },
  };
  delete require.cache[indexPath];
  const origOn = EventEmitter.prototype.on;
  EventEmitter.prototype.on = function (name, ...rest) {
    if (name === 'sales-force-logged-in') emitter = this;
    return origOn.call(this, name, ...rest);
  };
  try {
    return require(indexPath);
  } finally {
    EventEmitter.prototype.on = origOn;
  }
}

const reconnectListeners = () =>
  emitter.eventNames().filter((n) => String(n).startsWith('sales-force-reconnect-')).length;

const ERROR_TYPES = ['INVALID_SESSION_ID', 'UNABLE_TO_LOCK_ROW', 'INVALID_LOGIN',
  'DUPLICATE_VALUE', 'SERVER_UNAVAILABLE', 'REQUEST_LIMIT_EXCEEDED'];

function makeConfig(overrides) {
  return Object.assign({
    silent: true,
    maxConnDuration: 10,
    maxRetries: 2,
    errorTypes: ERROR_TYPES,
    salesforce: { Username: 'user0', Password: 'pw', SecurityToken: 'tok', Endpoint: 'https://test.salesforce.com' },
  }, overrides);
}

const users = (n) => Array.from({ length: n }, (_, i) => ({ Username: 'user' + i, Password: 'pw' + i }));

// Lets the constructor's initial login finish before the test starts.
const settle = () => new Promise((r) => setImmediate(() => setImmediate(r)));

async function newPool(overrides, callbacks) {
  const Pool = loadPool();
  const pool = new Pool(makeConfig(overrides), callbacks);
  await settle();
  return pool;
}

beforeEach(() => {
  state = { script: {}, calls: [], logins: [], passwords: [], connections: [], loginFailures: [], logouts: 0 };
});

// ---- construction -------------------------------------------------------------

test('throws without a config', () => {
  const Pool = loadPool();
  assert.throws(() => new Pool(), /Configuration has not been set/);
});

test('throws without salesforce settings', () => {
  const Pool = loadPool();
  assert.throws(() => new Pool(makeConfig({ salesforce: undefined })), /Salesforce configuration is not set/);
});

test('maxEventListeners is optional', async () => {
  await assert.doesNotReject(async () => newPool({ maxEventListeners: undefined }));
});

test('logs in with password + security token at the configured endpoint', async () => {
  await newPool();
  assert.deepEqual(state.logins, ['user0']);
  assert.deepEqual(state.passwords, ['pwtok']);
  assert.equal(state.connections[0].loginUrl, 'https://test.salesforce.com');
  assert.equal(state.connections[0].accessToken, undefined);
});

test('a missing SecurityToken is not sent as "undefined"', async () => {
  await newPool({ salesforce: { Username: 'user0', Password: 'pw' } });
  assert.deepEqual(state.passwords, ['pw']);
});

test('onConnection callback receives the connection', async () => {
  const seen = [];
  const pool = await newPool({}, { onConnection: (c) => seen.push(c) });
  const conn = await pool.getConnection();
  assert.ok(seen.includes(conn));
});

// ---- happy path ---------------------------------------------------------------

test('getConnection returns a connection with the async helpers attached', async () => {
  const pool = await newPool();
  const conn = await pool.getConnection();
  for (const fn of ['queryAsync', 'createAsync', 'updateAsync', 'deleteAsync']) {
    assert.equal(typeof conn[fn], 'function', fn);
  }
});

test('queryAsync / createAsync / updateAsync / deleteAsync resolve with results', async () => {
  state.script = { query: [{ records: [1] }], create: [{ id: 'c' }], update: [{ id: 'u' }], delete: [{ id: 'd' }] };
  const conn = await (await newPool()).getConnection();
  assert.deepEqual(await conn.queryAsync('SELECT Id FROM Account'), { records: [1] });
  assert.deepEqual(await conn.createAsync('Account', { Name: 'x' }), { id: 'c' });
  assert.deepEqual(await conn.updateAsync('Account', { Id: '1' }), { id: 'u' });
  assert.deepEqual(await conn.deleteAsync('Account', '1'), { id: 'd' });
  assert.deepEqual(state.calls.map((c) => c.op), ['query', 'create', 'update', 'delete']);
});

// ---- retries --------------------------------------------------------------------

for (const [op, call] of [
  ['query', (c) => c.queryAsync('SELECT Id FROM Account')],
  ['create', (c) => c.createAsync('Account', { Name: 'x' })],
  ['update', (c) => c.updateAsync('Account', { Id: '1' })],
  ['delete', (c) => c.deleteAsync('Account', '1')],
]) {
  test(`${op}: INVALID_SESSION_ID logs in again and resolves with the retried result`, async () => {
    state.script[op] = [sfError('INVALID_SESSION_ID'), { retried: true }];
    const conn = await (await newPool()).getConnection();
    assert.deepEqual(await call(conn), { retried: true });
    assert.equal(state.calls.length, 2, 'operation should run exactly twice');
    assert.deepEqual(state.logins, ['user0', 'user0']);
  });
}

test('UNABLE_TO_LOCK_ROW is retried', async () => {
  state.script.query = [sfError('UNABLE_TO_LOCK_ROW'), { ok: 1 }];
  const conn = await (await newPool()).getConnection();
  assert.deepEqual(await conn.queryAsync('q'), { ok: 1 });
});

test('gives up after maxRetries and rejects with the real error', async () => {
  const last = sfError('INVALID_SESSION_ID');
  state.script.query = [sfError('INVALID_SESSION_ID'), sfError('INVALID_SESSION_ID'), last];
  const conn = await (await newPool({ maxRetries: 2 })).getConnection();
  await assert.rejects(conn.queryAsync('q'), (err) => err === last);
  assert.equal(state.calls.length, 3, 'first attempt + 2 retries');
});

test('non-retryable errors reject immediately and go to onError', async () => {
  const errors = [];
  const dup = sfError('DUPLICATE_VALUE');
  state.script.create = [dup];
  const conn = await (await newPool({}, (e) => errors.push(e))).getConnection();
  await assert.rejects(conn.createAsync('Account', {}), (err) => err === dup);
  assert.equal(state.calls.length, 1);
  assert.deepEqual(errors, [dup]);
});

test('errors missing from errorTypes are not retried', async () => {
  state.script.query = [sfError('UNABLE_TO_LOCK_ROW')];
  const conn = await (await newPool({ errorTypes: ['INVALID_SESSION_ID'] })).getConnection();
  await assert.rejects(conn.queryAsync('q'));
  assert.equal(state.calls.length, 1);
});

test('with one api user, REQUEST_LIMIT_EXCEEDED is not retried', async () => {
  state.script.query = [sfError('REQUEST_LIMIT_EXCEEDED')];
  const conn = await (await newPool()).getConnection();
  await assert.rejects(conn.queryAsync('q'));
  assert.equal(state.calls.length, 1);
});

// ---- api user rotation --------------------------------------------------------

test('REQUEST_LIMIT_EXCEEDED switches to the next api user and retries', async () => {
  state.script.query = [sfError('REQUEST_LIMIT_EXCEEDED'), { ok: 1 }];
  const conn = await (await newPool({ salesforce: users(3) })).getConnection();
  assert.deepEqual(await conn.queryAsync('q'), { ok: 1 });
  assert.deepEqual(state.calls.map((c) => c.user), ['user0', 'user1']);
});

test('rotation wraps around to the first user instead of crashing', async () => {
  const pool = await newPool({ salesforce: users(2) });
  const seen = [];
  for (let i = 0; i < 4; i++) {
    state.script.query = [sfError('SERVER_UNAVAILABLE'), { ok: i }];
    state.calls = [];
    const conn = await pool.getConnection();
    assert.deepEqual(await conn.queryAsync('q'), { ok: i });
    seen.push(state.calls[1].user);
  }
  assert.deepEqual(seen, ['user1', 'user0', 'user1', 'user0']);
});

test('a plain re-login stays on the current api user', async () => {
  state.script.query = [sfError('REQUEST_LIMIT_EXCEEDED'), { ok: 1 }, sfError('INVALID_SESSION_ID'), { ok: 2 }];
  const pool = await newPool({ salesforce: users(3) });
  await (await pool.getConnection()).queryAsync('q');
  await (await pool.getConnection()).queryAsync('q');
  assert.deepEqual(state.calls.map((c) => c.user), ['user0', 'user1', 'user1', 'user1']);
});

// ---- session expiry -------------------------------------------------------------

test('getConnection logs out and back in once maxConnDuration has passed', async () => {
  const pool = await newPool({ maxConnDuration: 0 });
  await pool.getConnection();
  assert.equal(state.logouts, 1);
  assert.equal(state.logins.length, 2);
});

test('calls waiting on a reconnect all resolve, and do not leave listeners behind', async () => {
  const pool = await newPool({ maxConnDuration: 0 });
  const pending = [pool.getConnection(), pool.getConnection(), pool.getConnection()];
  assert.equal(reconnectListeners(), 2, 'second and third calls should wait on the reconnect');
  const conns = await Promise.all(pending);
  for (const c of conns) assert.equal(typeof c.queryAsync, 'function');
  assert.equal(reconnectListeners(), 0);
  assert.equal(state.logins.length, 2, 'only one re-login for all three calls');
});
