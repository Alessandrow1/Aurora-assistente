export const voices = {
  'pt-BR-FranciscaNeural': 'Francisca · online',
  'pt-BR-LeticiaNeural': 'Letícia · online',
  'pt-BR-AntonioNeural': 'Antônio · online',
  local: 'Voz do Windows · local',
};
export type VoiceSettings = { voice: keyof typeof voices; rate: number };
export const defaultVoice: VoiceSettings = { voice: 'pt-BR-FranciscaNeural', rate: 0 };

export function readVoice(): VoiceSettings {
  try {
    const saved = JSON.parse(localStorage.getItem('aurora.voice') || 'null');
    if (saved && Object.hasOwn(voices, saved.voice) && Number.isInteger(saved.rate) && Math.abs(saved.rate) <= 20) {
      return { voice: saved.voice, rate: saved.rate };
    }
  } catch { /* Use defaults when storage is unavailable. */ }
  return defaultVoice;
}

// Reprocess the accumulated text so a URL, code fence or tag can span tokens.
export function forSpeech(raw: string) {
  return raw
    .replace(/\[AURORA_ACTION\][\s\S]*?(?:\[\/AURORA_ACTION\]|$)/gi, ' ')
    .replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g, ' ')
    .replace(/!?\[([^\]]+)\]\([^)]*(?:\)|$)/g, '$1')
    .replace(/(?:https?:\/\/|www\.)\S+/gi, ' ')
    .replace(/^[ \t]*(?:#{1,6}|[-*•>]|\d+[.)])\s+/gm, '')
    .replace(/[\x60*_~|]/g, '')
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]/gu, ' ')
    .replace(/\b(?:k{3,}|(?:rs){2,}|(?:ha){3,}|(?:he){3,})\b/gi, 'haha')
    .replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (_, h, m) => Number(h) + (Number(h) === 1 ? ' hora' : ' horas') + (m === '00' ? '' : ' e ' + Number(m)))
    .replace(/([^.!?;:\s]) *\n+/g, '$1. ')
    .replace(/\s+/g, ' ')
    .replace(/ +([.,;!?])/g, '$1')
    .trim();
}

// Keep the last unfinished sentence until more text arrives. Avoid splitting
// decimal numbers, titles and initials. Group short interjections with the rest.
export function speechChunks(emit: (text: string) => void) {
  let consumed = 0;
  return (raw: string, final = false) => {
    const clean = forSpeech(raw);
    while (consumed < clean.length) {
      const rest = clean.slice(consumed);
      let end = 0;
      for (const match of rest.matchAll(/[.!?…]+["”)]?(?=\s)/gu)) {
        const pos = match.index! + match[0].length;
        if (pos < 18 || /\b(?:sr|sra|dr|dra|prof|ex|etc|[a-z])\.$/i.test(rest.slice(0, pos))) continue;
        end = pos;
        break;
      }
      if (end > 300 || (!end && rest.length > 300)) {
        const part = rest.slice(0, 300);
        const pause = Math.max(part.lastIndexOf(', '), part.lastIndexOf('; '), part.lastIndexOf(': '));
        end = pause > 120 ? pause + 1 : part.lastIndexOf(' ');
      }
      if (end <= 0) {
        if (!final) return;
        end = rest.length;
      }
      const phrase = rest.slice(0, end).trim();
      consumed += end;
      if (/[\p{L}\p{N}]/u.test(phrase)) emit(phrase);
    }
  };
}

function play(text: string, audio: string | null, rate: number, signal: AbortSignal, speaking: (value: boolean) => void) {
  return new Promise<void>((resolve, reject) => {
    let stop: () => void;
    const cleanup = () => {
      signal.removeEventListener('abort', cancel);
      speaking(false);
    };
    const finish = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error('Não consegui reproduzir o áudio.')); };
    const cancel = () => { stop(); finish(); };
    if (audio) {
      const player = new Audio('data:audio/mpeg;base64,' + audio);
      player.onplaying = () => speaking(true);
      player.onended = finish;
      player.onerror = fail;
      stop = () => {
        player.onplaying = player.onended = player.onerror = null;
        player.pause();
      };
      signal.addEventListener('abort', cancel);
      player.play().catch(fail);
    } else {
      const synth = window.speechSynthesis;
      const utterance = new SpeechSynthesisUtterance(text);
      const available = synth.getVoices().filter(v => v.localService);
      const portuguese = available.find(v => /^pt[-_]BR$/i.test(v.lang)) || available.find(v => /^pt[-_]/i.test(v.lang));
      if (!portuguese) throw new Error('Instale uma voz em português no Windows.');
      utterance.lang = portuguese.lang;
      utterance.voice = portuguese;
      utterance.rate = 1 + rate / 100;
      utterance.onstart = () => speaking(true);
      utterance.onend = finish;
      utterance.onerror = fail;
      stop = () => {
        utterance.onstart = utterance.onend = utterance.onerror = null;
        synth.cancel();
      };
      signal.addEventListener('abort', cancel);
      synth.speak(utterance);
    }
  });
}

type SpeechEvents = {
  speaking: (value: boolean) => void;
  notice: (message: string) => void;
  done: () => void;
};

// Prepare at most one phrase ahead of playback, even on a fast Ollama server.
export function startSpeech(settings: VoiceSettings, events: SpeechEvents) {
  const controller = new AbortController();
  const { signal } = controller;
  let local = settings.voice === 'local';
  let finished = false;
  let busy = false;
  const waiting: string[] = [];
  let next: Promise<string | null> | undefined;
  const speaking = (value: boolean) => { if (!signal.aborted) events.speaking(value); };

  function prepare() {
    if (!next && waiting.length && !signal.aborted) {
      next = local ? Promise.resolve(null) : window.aurora.speak({ ...settings, text: waiting[0] })
        .then(result => result.audioBase64 || null).catch(() => null);
    }
  }

  async function drain() {
    if (busy || signal.aborted) return;
    busy = true;
    while (waiting.length && !signal.aborted) {
      prepare();
      const audio = await next;
      if (signal.aborted) return;
      next = undefined;
      const text = waiting.shift()!;
      if (audio && !local) {
        prepare();
        try {
          await play(text, audio, settings.rate, signal, speaking);
          continue;
        } catch { /* Retry this phrase with the local voice. */ }
      }
      if (signal.aborted) return;
      if (!local) events.notice('A voz online falhou. Vou usar a voz do Windows nesta resposta.');
      local = true;
      try {
        await play(text, null, settings.rate, signal, speaking);
      } catch {
        if (!signal.aborted) {
          events.notice('Não consegui falar. Confira se há uma voz em português instalada no Windows.');
          controller.abort();
          events.done();
        }
        return;
      }
    }
    busy = false;
    if (finished && !signal.aborted) events.done();
  }

  const split = speechChunks((text) => {
    waiting.push(text);
    prepare();
    void drain();
  });
  return {
    update(raw: string, final = false) {
      if (finished || signal.aborted) return;
      split(raw, final);
      finished = final;
      if (final) void drain();
    },
    cancel() { controller.abort(); },
  };
}
