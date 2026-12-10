const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const script = fs.readFileSync('./background.js', 'utf8');

function createHarness() {
  const storage = {
    apiKey: '',
    model: 'openai/gpt-4o-mini',
    meetingStates: {}
  };
  const timers = [];
  let messageListener;

  const sandbox = {
    console: {
      error() {},
      warn() {}
    },
    Date,
    Math,
    Promise,
    fetch: async (_url, request) => {
      assert.match(request.headers.Authorization, /^Bearer test-key$/);
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: '- Summary from captions' } }] })
      };
    },
    setTimeout(callback) {
      const timer = { callback, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      timer.cleared = true;
    },
    chrome: {
      storage: {
        local: {
          get(keys) {
            return Promise.resolve(Object.fromEntries(keys.map((key) => [key, storage[key]])));
          },
          set(values) {
            Object.assign(storage, values);
            return Promise.resolve();
          }
        }
      },
      runtime: {
        onMessage: {
          addListener(listener) {
            messageListener = listener;
          }
        },
        sendMessage() {
          return Promise.resolve();
        }
      },
      tabs: {
        query(_query, callback) {
          callback([]);
        },
        sendMessage() {
          return Promise.resolve();
        }
      },
      downloads: {
        download() {
          return Promise.resolve();
        }
      }
    }
  };

  vm.runInNewContext(script, sandbox);

  return {
    storage,
    timers,
    async ready() {
      await vm.runInContext('stateRestoration', sandbox);
    },
    async send(message) {
      messageListener(message, {}, () => {});
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
}

async function run() {
  const harness = createHarness();
  await harness.ready();

  await harness.send({ type: 'CAPTION_LINE', meetingId: 'abc-defg-hij', text: 'A decision was made.' });
  assert.strictEqual(harness.timers.length, 1, 'Expected one scheduled summary');

  await harness.timers[0].callback();
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(harness.storage.meetingStates['abc-defg-hij'].transcriptBuffer)),
    ['A decision was made.'],
    'Captions should remain queued when the API key is missing'
  );

  harness.storage.apiKey = 'test-key';
  await harness.send({ type: 'API_KEY_UPDATED' });
  assert.strictEqual(harness.timers.length, 2, 'Saving a key should retry the queued captions');
  await harness.timers[1].callback();

  assert.strictEqual(
    harness.storage.meetingStates['abc-defg-hij'].runningSummary,
    '- Summary from captions'
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(harness.storage.meetingStates['abc-defg-hij'].transcriptBuffer)),
    []
  );
  console.log('background persistence test passed');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
