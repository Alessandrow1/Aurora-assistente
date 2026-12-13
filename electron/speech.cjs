const voices = new Set(['pt-BR-FranciscaNeural', 'pt-BR-LeticiaNeural', 'pt-BR-AntonioNeural']);

async function synthesize({ text, voice, rate }) {
  if (typeof text !== 'string' || !text.trim() || text.length > 4200) {
    throw new Error('Trecho de voz inválido.');
  }
  if (!voices.has(voice) || !Number.isInteger(rate) || Math.abs(rate) > 20) {
    throw new Error('Configuração de voz inválida.');
  }
  const { EdgeTTS } = require('node-edge-tts');
  const tts = new EdgeTTS({
    voice, lang: 'pt-BR', outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
    rate: (rate >= 0 ? '+' : '') + rate + '%', pitch: '+0Hz', timeout: 7000,
  });
  const chunks = [];
  for await (const chunk of tts.streamAudio(text)) {
    if (Buffer.isBuffer(chunk)) chunks.push(chunk);
  }
  const audio = Buffer.concat(chunks);
  if (audio.length < 100) throw new Error('Não recebi áudio da voz neural.');
  return { audioBase64: audio.toString('base64') };
}

module.exports = { synthesize };
