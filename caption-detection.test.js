const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const script = fs.readFileSync('./content.js', 'utf8');

function makeElement(tagName = 'div', initial = {}) {
  const children = [];
  const classes = new Set();
  const listeners = {};
  const element = {
    tagName: tagName.toUpperCase(),
    children,
    style: {},
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); }
    },
    listeners,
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
    insertBefore(child, reference) {
      child.parentNode = element;
      const index = children.indexOf(reference);
      if (index < 0) children.push(child);
      else children.splice(index, 0, child);
      return child;
    },
    addEventListener(name, listener) {
      listeners[name] = listeners[name] || [];
      listeners[name].push(listener);
    },
    dispatchEvent(name, event = {}) {
      event.target = event.target || element;
      event.stopPropagation = event.stopPropagation || (() => { event.cancelBubble = true; });
      for (let current = element; current; current = current.parentNode) {
        (current.listeners[name] || []).forEach((listener) => listener(event));
        if (event.cancelBubble) break;
      }
    },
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
const runtimeMessages = [];
const documentApi = {
  body,
  head,
  getElementById(id) {
    const find = (element) => {
      if (element.id === id) return element;
      for (const child of element.children) {
        const match = find(child);
        if (match) return match;
      }
      return null;
    };
    return find(body);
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
const panel = documentApi.getElementById('meet-summarizer-panel');
assert(panel, 'Expected the meeting notes panel to be created');
assert(panel.classList.contains('collapsed'), 'Expected the notes panel to start collapsed');
const badge = documentApi.getElementById('meet-summarizer-badge');
badge.dispatchEvent('click');
assert(!panel.classList.contains('collapsed'), 'Clicking the notes icon should expand the panel');
documentApi.getElementById('meet-summarizer-toggle-btn').dispatchEvent('click');
assert(panel.classList.contains('collapsed'), 'The minimize control should collapse the panel again');
assert(runtimeMessages.some((msg) => msg && msg.type === 'CAPTIONS_FOUND'), 'Expected the live captions container to be detected immediately and trigger CAPTIONS_FOUND');
console.log('caption detection test passed');
