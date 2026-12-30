'use strict';

/**
 * What an agent sends, one whole line at a time and no faster than Cadence wants it. An agent that floods, never reads
 * its answers or stops in the middle of a line then waits in its own program: nothing of it piles up here.
 */

const { Readable } = require('stream');

/** The tools' own limits stay far below it. There can be many connections, and each may stop just short of it. */
const MAX_LINE_BYTES = 512 * 1024;
/** Far more than an agent at work sends. */
const TALK = Object.freeze({ perSecond: 100, burst: 500 });
/** Saying hello takes these many lines. They have a budget of their own: opening many chats must not hold up one at work. */
const HELLO_LINES = 2;
const HELLO = Object.freeze({ perSecond: 200, burst: 2_000 });

/** @returns {{ take: () => number }} `take`: 0 for go, or how many ms to wait before asking again */
function createPace({ perSecond, burst, now = () => performance.now() }) {
  let left = burst;
  let at = now();
  return {
    take() {
      const moment = now();
      left = Math.min(burst, left + ((moment - at) / 1000) * perSecond);
      at = moment;
      if (left >= 1) {
        left -= 1;
        return 0;
      }
      return Math.ceil(((1 - left) / perSecond) * 1000);
    },
  };
}

/** The budgets of one client, for all its connections together: many of them get no more than one. */
const createClientPace = () => ({ hello: createPace(HELLO), talk: createPace(TALK) });

/**
 * @param {import('stream').Duplex} stream the plaintext side of a connection
 * @param {{ pace: ReturnType<typeof createClientPace>; onTooLong?: () => void; maxLineBytes?: number }} options
 * @returns {Readable & { isWaiting: () => boolean }} its lines; isWaiting: more than a hello waits its turn
 */
function gateLines(stream, { pace, onTooLong = () => {}, maxLineBytes = MAX_LINE_BYTES }) {
  /** @type {Buffer[]} */
  let lines = [];
  /** @type {Buffer[]} the start of a line whose end has not come */
  let part = [];
  let partBytes = 0;
  let wanted = false;
  let released = 0;
  let ended = false;
  let timer = null;
  let waitsForReader = false;

  const out = new Readable({
    highWaterMark: 1,
    read() {
      wanted = true;
      release();
    },
    destroy(err, callback) {
      clearTimeout(timer);
      stream.off('data', take);
      stream.off('end', end);
      stream.off('close', close);
      stream.off('drain', drained);
      lines = [];
      part = [];
      callback(err);
    },
  });

  function release() {
    while (wanted && !out.destroyed) {
      if (lines.length === 0) {
        if (ended) out.push(null);
        else stream.resume();
        return;
      }
      // Answers the agent has not taken yet: no new work until it does.
      if (stream.writableNeedDrain) {
        waitsForReader = true;
        return;
      }
      if (timer) return;
      const ms = (released < HELLO_LINES ? pace.hello : pace.talk).take();
      if (ms > 0) {
        timer = setTimeout(() => {
          timer = null;
          release();
        }, ms);
        return;
      }
      released += 1;
      wanted = out.push(lines.shift());
    }
  }

  function drained() {
    if (!waitsForReader) return;
    waitsForReader = false;
    release();
  }

  function take(chunk) {
    let from = 0;
    for (let end = chunk.indexOf(0x0a); end !== -1; end = chunk.indexOf(0x0a, from)) {
      part.push(chunk.subarray(from, end + 1));
      lines.push(part.length === 1 ? part[0] : Buffer.concat(part));
      part = [];
      partBytes = 0;
      from = end + 1;
    }
    if (from < chunk.length) {
      part.push(chunk.subarray(from));
      partBytes += chunk.length - from;
    }
    if (partBytes > maxLineBytes) {
      onTooLong();
      out.destroy();
      stream.destroy();
      return;
    }
    if (lines.length > 0) stream.pause();
    release();
  }

  function end() {
    ended = true;
    release();
  }
  const close = () => out.destroy();

  // What the stream still holds came after the lines here: a question behind the hello.
  out.isWaiting = () => lines.length + (stream.readableLength > 0 ? 1 : 0) > Math.max(0, HELLO_LINES - released);
  stream.on('data', take);
  stream.on('end', end);
  stream.on('close', close);
  stream.on('drain', drained);
  return out;
}

module.exports = { gateLines, createPace, createClientPace, MAX_LINE_BYTES };
