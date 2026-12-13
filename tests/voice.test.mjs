import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { quickIntent, screenIntent } from '../src/intent.ts';
import { forSpeech, speechChunks, startSpeech, defaultVoice } from '../src/speech.ts';

test('does not trigger actions when talking about them', () => {
  for (const text of ['Me ajuda a abrir a calculadora', 'Como pesquisar no Google?', 'Não abra a câmera', 'Não pesquise no Google']) {
    assert.equal(quickIntent(text), null);
  }
  assert.deepEqual(quickIntent('Aurora, pode abrir a câmera, por favor?'), { kind: 'open', target: 'camera' });
  assert.deepEqual(quickIntent('Pesquise no YouTube por João Gilberto'), { kind: 'search', query: 'João Gilberto', youtube: true });
});

test('distinguishes ordinary questions, vision and requests for desktop control', () => {
  for (const text of ['Explique física', 'Role um dado', 'Me ajude a estudar', 'Não veja minha tela', 'Escreva uma carta', 'Como clicar nesse botão?', 'Explique a tela azul do Windows']) {
    assert.equal(screenIntent(text), null, text);
  }
  assert.equal(screenIntent('Aurora, veja minha tela.'), 'view');
  assert.equal(screenIntent('O que está na tela?'), 'view');
  assert.equal(screenIntent('Por favor, clique no botão azul'), 'action');
  assert.equal(screenIntent('Digite meu nome neste campo'), 'action');
});

test('cleans code, links, emoji and action metadata identically for both voices', () => {
  assert.equal(forSpeech('**Leia** [isso](https://exemplo.com) às 15:00! ✨'), 'Leia isso às 15 horas!');
  assert.equal(forSpeech('Ok! \x60\x60\x60js\nfoo()\n\x60\x60\x60 [AURORA_ACTION]{"type":"key"}'), 'Ok!');
  assert.equal(forSpeech('Veja. \x60\x60\x60python\nprint(1)'), 'Veja.');
});

test('speaks a complete sentence before the end and flushes the remaining text just once', () => {
  const parts = [];
  const split = speechChunks(t => parts.push(t));
  const raw = 'Vou falar com a Dra. Ana às 14:30. O valor é R$ 20,50. Tudo bem?';
  for (let i = 1; i <= raw.length; i++) split(raw.slice(0, i));
  assert.deepEqual(parts, ['Vou falar com a Dra. Ana às 14 horas e 30.', 'O valor é R$ 20,50.']);
  split(raw, true);
  split(raw, true);
  assert.equal(parts.at(-1), 'Tudo bem?');
  assert.equal(parts.length, 3);
});

function fakeAudio(t, speak) {
  const players = [];
  const notices = [];
  let done = 0;
  globalThis.window = { aurora: { speak } };
  globalThis.Audio = class {
    constructor(src) { this.src = src; players.push(this); }
    async play() { this.onplaying(); }
    pause() { this.paused = true; }
  };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.Audio;
    delete globalThis.SpeechSynthesisUtterance;
  });
  const events = { speaking() {}, notice: msg => notices.push(msg), done: () => done++ };
  return { players, notices, events, completed: () => done };
}

const sample = 'Esta é a primeira frase. Essa é a segunda frase. Agora vamos terminar.';
test('prefetches one phrase, plays in order and completes only after playback', async t => {
  const requests = [];
  const { events, players, completed } = fakeAudio(t, async ({ text }) => {
    requests.push(text);
    return { audioBase64: String(requests.length) };
  });
  const speech = startSpeech(defaultVoice, events);
  speech.update(sample, true);
  await tick();
  assert.equal(requests.length, 2);
  assert.equal(players.length, 1);
  for (let i = 0; i < 3; i++) {
    assert.equal(completed(), 0);
    assert.ok(players[i].src.endsWith(String(i + 1)));
    players[i].onended();
    await tick();
  }
  assert.equal(completed(), 1);
  assert.equal(requests.join(' '), sample);
});

test('ignores late synthesis after cancellation and stops an active player', async t => {
  const { events, players } = fakeAudio(t, async () => ({ audioBase64: 'audio' }));
  const old = startSpeech(defaultVoice, events);
  old.update(sample, true);
  old.cancel();
  await tick();
  assert.equal(players.length, 0);
  const current = startSpeech(defaultVoice, events);
  current.update(sample, true);
  await tick();
  current.cancel();
  await tick();
  assert.equal(players.length, 1);
  assert.ok(players[0].paused);
});

test('neural failure uses a local voice for all remaining phrases, and local mode skips the network', async t => {
  let calls = 0;
  const { events, notices, completed } = fakeAudio(t, async () => { calls++; throw Error('offline'); });
  const spoken = [];
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  window.speechSynthesis = {
    getVoices: () => [{ localService: true, lang: 'pt-BR' }],
    speak(u) { spoken.push(u.text); u.onstart(); u.onend(); },
  };
  startSpeech(defaultVoice, events).update(sample, true);
  await tick();
  assert.equal(spoken.join(' '), sample);
  assert.equal(notices.length, 1);
  startSpeech({ voice: 'local', rate: 10 }, events).update('Oi!', true);
  await tick();
  assert.equal(spoken.at(-1), 'Oi!');
  assert.equal(completed(), 2);
  assert.equal(calls, 1);
});

test('uses the computer clock for direct questions and reads local times in Portuguese', () => {
  const now = new Date(2026, 6, 10, 1, 5);
  assert.equal(forSpeech(quickIntent('Aurora, que horas são?', now).answer), 'É 1 hora e 5.');
  assert.match(quickIntent('Que dia é hoje?', now).answer, /10 de julho de 2026/);
  assert.equal(quickIntent('Que horas são em Tóquio?', now), null);
});

test('does not read code split across tokens, or leave the microphone paused on silent output', async t => {
  const { events, players, completed } = fakeAudio(t, async () => ({ audioBase64: 'audio' }));
  const speech = startSpeech(defaultVoice, events);
  speech.update('\x60\x60\x60js\nconsole.log("Um texto bem longo. Outra frase.")');
  speech.update('\x60\x60\x60js\nconsole.log("Um texto bem longo. Outra frase.")\n\x60\x60\x60', true);
  await tick();
  assert.equal(players.length, 0);
  assert.equal(completed(), 1);
});
