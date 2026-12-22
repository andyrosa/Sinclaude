// Shared by the Node suites that run simulator.js outside a browser
const fs = require('node:fs');
const vm = require('node:vm');

// A stand-in for a DOM element: records children and dispatches listeners in capture order
function eventTarget() {
  const listeners = new Map();
  return {
    classList: { toggle() {}, add() {} },
    children: [],
    _html: '',
    set innerHTML(value) { this._html = value; this.children = []; },
    get innerHTML() { return this._html; },
    appendChild(child) { this.children.push(child); },
    setPointerCapture() {},
    focus() {}, scrollIntoView() {},
    addEventListener(type, callback, options = false) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add({ callback, capture: options === true || options.capture === true });
    },
    removeEventListener(type, callback) {
      for (const entry of listeners.get(type) || []) {
        if (entry.callback === callback) listeners.get(type).delete(entry);
      }
    },
    emit(type, details = {}) {
      const event = { type, target: this, defaultPrevented: false, propagationStopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopImmediatePropagation() { this.propagationStopped = true; }, ...details };
      const entries = [...(listeners.get(type) || [])].sort((a, b) => b.capture - a.capture);
      for (const entry of entries) {
        if (listeners.get(type).has(entry)) entry.callback(event);
        if (event.propagationStopped) break;
      }
      return event;
    },
  };
}

// Loads the Simulator class into a context holding only the given browser globals
function loadSimulatorClass(browserGlobals) {
  const context = vm.createContext({
    ZX81: require('./zx81_charset.js'),
    ...require('./constants_and_css_vars.js'),
    ...browserGlobals,
  });
  return vm.runInContext(
    fs.readFileSync(require.resolve('./simulator.js'), 'utf8') + '\nSimulator;', context);
}

module.exports = { eventTarget, loadSimulatorClass };
