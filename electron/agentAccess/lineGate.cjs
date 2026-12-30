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
/** Lines whose end has not come, of all connections of a client together. */
const MAX_UNFINISHED_BYTES = 32 * 1024 * 1024;
/** What a piece of such a line costs besides its bytes, so that single bytes do not come cheap. */
const PIECE_BYTES = 256;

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
const createClientPace = () => ({ hello: createPace(HELLO), talk: createPace(TALK), unfinished: 0 });

/**
 * @param {import('stream').Duplex} stream the plaintext side of a connection
 * @param {{ pace: ReturnType<typeof createClientPace>; onTooLong?: () => void; maxLineBytes?: number }} options
 * @returns {Readable & { isWaiting: () => boolean }} its lines; isWaiting: more than a hello waits its turn
 */
function gateLines(stream, { pace, onTooLong = () => {}, maxLineBytes = MAX_LINE_BYTES }) {
  /** What came and is not cut into lines yet: a chunk full of tiny lines must not become as many objects. */
  let held = Buffer.alloc(0);
  /** @type {Buffer[]} the start of a line whose end has not come */
  let part = [];
  let partBytes = 0;
  let partCost = 0;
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
      held = Buffer.alloc(0);
      forgetPart();
      callback(err);
    },
  });

  function forgetPart() {
    pace.unfinished -= partCost;
    part = [];
    partBytes = 0;
    partCost = 0;
  }

  const hasLine = () => held.indexOf(0x0a) !== -1;

  /** The next whole line. Only with `hasLine()`. */
  function cut() {
    const end = held.indexOf(0x0a) + 1;
    const line = part.length === 0 ? held.subarray(0, end) : Buffer.concat([...part, held.subarray(0, end)]);
    held = held.subarray(end);
    forgetPart();
    return line;
  }

  function release() {
    while (wanted && !out.destroyed) {
      if (!hasLine()) {
        if (!keepPart()) return;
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
      wanted = out.push(cut());
    }
  }

  function drained() {
    if (!waitsForReader) return;
    waitsForReader = false;
    release();
  }

  /** The rest of what came belongs to a line that goes on. @returns {boolean} false when it is too long, and all is over */
  function keepPart() {
    if (held.length > 0) {
      // A copy: a few bytes must not keep the whole chunk they came in.
      part.push(Buffer.from(held));
      partBytes += held.length;
      partCost += held.length + PIECE_BYTES;
      pace.unfinished += held.length + PIECE_BYTES;
      held = Buffer.alloc(0);
    }
    if (partBytes <= maxLineBytes && pace.unfinished <= MAX_UNFINISHED_BYTES) return true;
    onTooLong();
    out.destroy();
    stream.destroy();
    return false;
  }

  function take(chunk) {
    held = held.length === 0 ? chunk : Buffer.concat([held, chunk]);
    if (hasLine()) stream.pause();
    else if (!keepPart()) return;
    release();
  }

  function end() {
    ended = true;
    release();
  }
  const close = () => out.destroy();

  // What the stream still holds came after the lines here: a question behind the hello.
  out.isWaiting = () => {
    let count = stream.readableLength > 0 ? 1 : 0;
    const needed = Math.max(0, HELLO_LINES - released) + 1;
    for (let at = held.indexOf(0x0a); at !== -1 && count < needed; at = held.indexOf(0x0a, at + 1)) count += 1;
    return count >= needed;
  };
  stream.on('data', take);
  stream.on('end', end);
  stream.on('close', close);
  stream.on('drain', drained);
  return out;
}

module.exports = { gateLines, createPace, createClientPace, MAX_LINE_BYTES };
