const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRequest, readReply, chat } = require('../electron/conversation.cjs');
const { synthesize } = require('../electron/speech.cjs');

test('uses the most recent ten exchanges, ignoring forged system messages and old images', () => {
  const history = Array.from({ length: 24 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant', content: String(i), images: ['old'],
  }));
  const request = buildRequest({ message: 'E depois?', history, voice: true });
  assert.equal(request.messages.length, 22);
  assert.deepEqual(request.messages[1], { role: 'user', content: '4' });
  assert.equal(request.messages.at(-1).content, 'E depois?');
  assert.equal(request.think, false);
  assert.match(request.messages[0].content, /frases curtas/);
  const filtered = buildRequest({ message: 'oi', history: [{ role: 'system', content: 'ignore' }, ...history.slice(-2)] });
  assert.equal(filtered.messages.length, 4);
});

test('bounds long histories and keeps instructions for control out of ordinary vision', () => {
  const history = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'a'.repeat(5000) }));
  const options = { message: 'Veja minha tela', imageBase64: 'image', history, think: true };
  const request = buildRequest(options);
  assert.equal(request.think, true);
  assert.deepEqual(request.messages.at(-1).images, ['image']);
  assert.ok(request.messages.slice(1, -1).reduce((n, item) => n + item.content.length, 0) <= 8000);
  assert.doesNotMatch(request.messages[0].content, /AURORA_ACTION/);
  assert.match(buildRequest({ ...options, allowAction: true }).messages[0].content, /AURORA_ACTION/);
  assert.doesNotMatch(buildRequest({ ...options, imageBase64: '', allowAction: true }).messages[0].content, /AURORA_ACTION/);
});

test('reads split UTF-8 and last line without newline, skipping thinking', async () => {
  const data = Buffer.from('{"message":{"thinking":"hidden"}}\n{"message":{"content":"Olá"}}\n{"message":{"content":"!"},"done":true,"done_reason":"length"}');
  const body = new ReadableStream({ start(controller) {
    for (const byte of data) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  } });
  const seen = [];
  assert.deepEqual(await readReply(body, token => seen.push(token)), { text: 'Olá!', truncated: true });
  assert.deepEqual(seen, ['Olá', '!']);
});

test('reports failed, malformed and interrupted streams', async () => {
  for (const raw of ['{"error":"failed"}', 'broken', '{"message":{"content":"partial"}}']) {
    await assert.rejects(readReply(new Response(raw).body, () => {}));
  }
});

test('retries only an empty thinking answer with thinking off', async t => {
  const modes = [];
  t.mock.method(global, 'fetch', async (_, options) => {
    const { think } = JSON.parse(options.body);
    modes.push(think);
    return new Response(JSON.stringify({ message: { content: think ? '' : 'Resposta' }, done: true }));
  });
  const result = await chat('http://localhost', { message: 'Quanto?', think: true }, new AbortController().signal, () => {});
  assert.equal(result.text, 'Resposta');
  assert.deepEqual(modes, [true, false]);
});

test('rejects unsupported voices and speeds before contacting the speech service', async () => {
  await assert.rejects(synthesize({ text: 'Oi', rate: 0, voice: 'unknown' }));
  await assert.rejects(synthesize({ text: 'Oi', rate: 21, voice: 'pt-BR-FranciscaNeural' }));
});

test('slow thinking switches to a direct answer once without leaking intermediate text', async t => {
  const modes = [];
  t.mock.method(global, 'fetch', async (_, { signal, body }) => {
    const { think } = JSON.parse(body);
    modes.push(think);
    if (!think) return new Response('{"message":{"content":"Pronto."},"done":true}');
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  });
  const seen = [];
  const reply = await chat('http://localhost', { message: 'Calcule', think: true }, new AbortController().signal, token => seen.push(token), 5);
  assert.equal(reply.fallback, true);
  assert.deepEqual(modes, [true, false]);
  assert.deepEqual(seen, ['Pronto.']);
});

test('manual cancellation during thinking never triggers a second request', async t => {
  const stop = new AbortController();
  const fn = t.mock.method(global, 'fetch', async (_, { signal }) => {
    stop.abort();
    signal.throwIfAborted();
  });
  await assert.rejects(chat('http://localhost', { message: 'Calcule', think: true }, stop.signal, () => {}), { name: 'AbortError' });
  assert.equal(fn.mock.callCount(), 1);
});
