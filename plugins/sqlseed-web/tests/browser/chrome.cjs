'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

async function until(check, description, duration = 12000) {
  const deadline = Date.now() + duration;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(40);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

function protocol(child) {
  let nextId = 0;
  let buffer = Buffer.alloc(0);
  const pending = new Map();
  const events = [];
  const fail = error => {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  child.on('error', fail);
  child.on('exit', () => fail(new Error('Chrome exited')));
  child.stdio[3].on('error', fail);
  child.stdio[4].on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    let end;
    while ((end = buffer.indexOf(0)) >= 0) {
      const message = JSON.parse(buffer.subarray(0, end).toString('utf8'));
      buffer = buffer.subarray(end + 1);
      if (message.method) events.push(message);
      const request = pending.get(message.id);
      if (!request) continue;
      pending.delete(message.id);
      if (message.error) request.reject(new Error(`${request.method}: ${JSON.stringify(message.error)}`));
      else request.resolve(message.result);
    }
  });
  return {
    events,
    call(method, params = {}, sessionId) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP ${method} timed out`));
        }, 15000);
        pending.set(id, {
          method,
          resolve: value => { clearTimeout(timer); resolve(value); },
          reject: error => { clearTimeout(timer); reject(error); },
        });
        child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
      });
    },
  };
}

function launchChrome(temporary) {
  const binary = process.env.CHROME_BIN || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : 'google-chrome');
  const child = spawn(binary, [
    '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${path.join(temporary, 'chrome')}`,
    '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--disable-background-networking',
    '--disable-component-update', '--proxy-server=direct://', '--window-size=983,868', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  return { child, cdp: protocol(child) };
}

const keys = {
  Tab: ['Tab', 9], Escape: ['Escape', 27], Enter: ['Enter', 13], ' ': ['Space', 32],
  KeyA: ['KeyA', 65], Backspace: ['Backspace', 8], ArrowDown: ['ArrowDown', 40], Home: ['Home',36], End: ['End',35],
};

async function attachPage(cdp) {
  const { targetId } = await cdp.call('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.call('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params) => cdp.call(method, params, sessionId);
  const events = () => cdp.events.filter(item => item.sessionId === sessionId);
  for (const domain of ['Runtime', 'Network', 'Page', 'Log']) await call(`${domain}.enable`);
  const evaluate = async (fn, ...args) => {
    const expression = typeof fn === 'function' ? `(${fn})(${args.map(arg => JSON.stringify(arg)).join(',')})` : fn;
    const response = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    return response.result.value;
  };
  const wait = (fn, description, ...args) => until(() => evaluate(fn, ...args), description);
  const point = selector => wait(sel => {
    const node = document.querySelector(sel);
    if (!node || node.disabled || node.closest('[inert]')) return false;
    for (const block of ['nearest','center']) {
      node.scrollIntoView({ block, inline: 'nearest', behavior: 'instant' });
      const bounds = node.getBoundingClientRect();
      const x = bounds.x + bounds.width / 2;
      const y = bounds.y + bounds.height / 2;
      if (bounds.width && bounds.height && node.contains(document.elementFromPoint(x,y))) return {x,y};
    }
    return false;
  }, `visible hit target ${selector}`, selector);
  const mouseClick = async ({ x, y }, clickCount = 1) => {
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount });
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount });
  };
  const click = async selector => mouseClick(await point(selector));
  const clickText = async (selector, label) => {
    const target = await wait((sel, value) => {
      const node = [...document.querySelectorAll(sel)].find(n => n.textContent.trim() === value && n.getClientRects().length);
      if (!node || node.disabled) return false;
      node.scrollIntoView({block:'nearest', inline:'nearest', behavior:'instant'});
      const b = node.getBoundingClientRect();
      const x = b.x + b.width / 2, y = b.y + b.height / 2;
      return node.contains(document.elementFromPoint(x,y)) && {x,y};
    }, 'clickable ' + label, selector, label);
    await mouseClick(target);
  };
  const key = async (name, modifiers = 0, commands) => {
    const [code, windowsVirtualKeyCode] = keys[name];
    const key = name === 'KeyA' ? 'a' : name;
    const text = name === 'Enter' ? '\r' : name === ' ' ? ' ' : undefined;
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, modifiers, commands, text, unmodifiedText: text });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, modifiers });
  };
  const keyboardFocus = async selector => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(sel => document.activeElement.matches(sel), selector)) return;
      await key('Tab');
    }
    throw new Error(`Tab could not reach ${selector}`);
  };
  const text = selector => evaluate(sel => document.querySelector(sel)?.innerText, selector);
  const snapshot = async (out, name) => {
    await call('Page.bringToFront');
    await evaluate(() => document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
    const result = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, fromSurface: true });
    const png = Buffer.from(result.data, 'base64');
    const size = await evaluate(() => [innerWidth, innerHeight]);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], size, name);
    fs.writeFileSync(path.join(out, `${name}.png`), png);
  };
  const viewport = (width, height, mobile = false) => call('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile, screenWidth: width, screenHeight: height,
  });
  const response = async (pathname, after) => {
    const hit = await until(() => events().slice(after).find(item => item.method === 'Network.responseReceived'
      && new URL(item.params.response.url).pathname === pathname), pathname);
    await until(() => events().some(item => item.method === 'Network.loadingFinished' && item.params.requestId === hit.params.requestId), `body of ${pathname}`);
    const result = await call('Network.getResponseBody', { requestId: hit.params.requestId });
    return { status: hit.params.response.status, body: JSON.parse(result.body) };
  };
  return { call, events, evaluate, wait, key, keyboardFocus, mouseClick, point, click, clickText, text, snapshot, viewport, response };
}

module.exports = { until, launchChrome, attachPage };
