import { useEffect, useRef, useState } from 'react';

const errors: Record<string, string> = {
  'not-allowed': 'Libere o acesso ao microfone no Windows.',
  'service-not-allowed': 'O serviço de reconhecimento de voz está bloqueado nesta instalação.',
  'audio-capture': 'Confira o microfone selecionado no Windows.',
  network: 'O serviço de reconhecimento de voz não respondeu. Verifique a conexão ou use o teclado.',
};

export function useMicrophone(paused: boolean, send: (text: string) => void, notice: (message: string) => void) {
  const [enabled, setEnabled] = useState(false);
  const [listening, setListening] = useState(false);
  const sendRef = useRef(send);
  sendRef.current = send;

  useEffect(() => {
    if (!enabled || paused) return;
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      setEnabled(false);
      notice('O reconhecimento de voz não está disponível nesta instalação do Electron.');
      return;
    }
    let active = true;
    let recognition: any;
    let restart: number;
    let silence: number;
    let transcript = '';

    function submit() {
      if (!active || !transcript) return;
      const text = transcript;
      transcript = '';
      sendRef.current(text);
    }
    function start() {
      if (!active || !Recognition) return;
      const current = new Recognition();
      recognition = current;
      current.lang = 'pt-BR';
      current.interimResults = true;
      current.continuous = true;
      current.maxAlternatives = 1;
      const valid = () => active && current === recognition;
      current.onstart = () => { if (valid()) setListening(true); };
      current.onresult = (event: any) => {
        if (!valid()) return;
        window.clearTimeout(silence);
        let interim = false;
        for (let index = event.resultIndex ?? 0; index < event.results.length; index++) {
          const result = event.results[index];
          if (!result?.isFinal) interim = true;
          else transcript = (transcript + ' ' + (result[0]?.transcript || '')).trim();
        }
        // Join consecutive final results instead of responding in the middle of a thought.
        if (transcript && !interim) silence = window.setTimeout(submit, 650);
      };
      current.onerror = (event: { error: string }) => {
        if (!valid() || ['no-speech', 'aborted'].includes(event.error)) return;
        active = false;
        setEnabled(false);
        notice(errors[event.error] || 'Não consegui reconhecer a fala. Tente novamente.');
      };
      current.onend = () => {
        if (!valid()) return;
        recognition = null;
        setListening(false);
        if (transcript) submit();
        restart = window.setTimeout(start, 600);
      };
      try { current.start(); }
      catch {
        setEnabled(false);
        notice('Não consegui iniciar o microfone. Confira as permissões.');
      }
    }
    // Let the last syllable fade before reopening the microphone.
    restart = window.setTimeout(start, 300);
    return () => {
      active = false;
      window.clearTimeout(restart);
      window.clearTimeout(silence);
      recognition?.abort();
      setListening(false);
    };
  }, [enabled, paused, notice]);

  return { enabled, listening, setEnabled };
}
