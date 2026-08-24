const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const script = fs.readFileSync('./content.js', 'utf8');

function makeElement(tagName = 'div', initial = {}) {
  const children = [];
  const element = {
    tagName: tagName.toUpperCase(),
    children,
    style: {},
    classList: {
      add() {},
      remove() {},
      contains() { return false; }
    },
    dataset: {},
    attributes: {},
    textContent: '',
    innerText: '',
    innerHTML: '',
    id: '',
    title: '',
    parentNode: null,
    appendChild(child) {
      child.parentNode = element;
      children.push(child);
      return child;
    },
    addEventListener() {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    querySelectorAll(selector) {
      return [];
    },
    querySelector(selector) {
      return null;
    },
    scrollTop: 0,
    scrollHeight: 0,
    className: ''
  };

  Object.assign(element, initial);
  return element;
}

const body = makeElement('body');
const head = makeElement('head');
const panel = makeElement('div', { id: 'meet-summarizer-panel' });
const runtimeMessages = [];
const documentApi = {
  body,
  head,
  getElementById(id) {
    if (id === 'meet-summarizer-panel') return panel;
    return null;
  },
  createElement(tag) {
    return makeElement(tag);
  },
  querySelector(selector) {
    if (selector === 'div[aria-label="Captions"]' || selector === 'div[jsname="tgaKEf"]') {
      return null;
    }
    if (selector === 'div[aria-live="polite"]') {
      return captionRoot;
    }
    return null;
  },
  appendChild() {},
  createTextNode(text) {
    return { textContent: text };
  }
};

const captionRoot = makeElement('div', {
  attributes: { 'aria-live': 'polite' },
  querySelectorAll(selector) {
    return [makeElement('div', { innerText: 'Alice: Let\'s sync on the launch plan.' })];
  }
});

const sandbox = {
  console,
  document: documentApi,
  chrome: {
    runtime: {
      sendMessage(message) {
        runtimeMessages.push(message);
        return Promise.resolve();
      },
      onMessage: {
        addListener() {}
      }
    },
    tabs: {
      query(_query, cb) {
        cb([]);
      },
      sendMessage() {
        return Promise.resolve();
      }
    },
    storage: {
      local: {
        get() {
          return Promise.resolve({});
        },
        set() {
          return Promise.resolve();
        }
      }
    }
  },
  MutationObserver: function MutationObserver() {
    return { observe() {}, disconnect() {} };
  },
  setInterval(fn) {
    fn();
    return 1;
  },
  clearInterval() {},
  window: {},
  Promise
};

vm.runInNewContext(script, sandbox);
assert(runtimeMessages.some((msg) => msg && msg.type === 'CAPTIONS_FOUND'), 'Expected the live captions container to be detected immediately and trigger CAPTIONS_FOUND');
console.log('caption detection test passed');
