import { FormEvent, useEffect, useRef, useState } from 'react';
import { quickIntent, screenIntent } from './intent';
import { readVoice, startSpeech, voices, type VoiceSettings } from './speech';
import { useMicrophone } from './useMicrophone';
import Avatar3D from './components/Avatar3D';

type Message = { role: 'user' | 'assistant'; content: string };
type PendingAction =
  | { type: 'click'; x: number; y: number; imageWidth: number; imageHeight: number }
  | { type: 'scroll'; x: number; y: number; delta: number; imageWidth: number; imageHeight: number }
  | { type: 'type'; text: string }
  | { type: 'key'; key: string };
type AppConfig = {
  ollamaAvailable: boolean;
  installedModels: string[];
  modelInstalled: boolean;
  model: string;
};

const greeting: Message = {
  role: 'assistant',
  content: 'Oi, eu sou a Aurora! Como você tá?',
};

export default function App() {
  const [messages, setMessages] = useState<Message[]>([greeting]);
  const [input, setInput] = useState('');
  const [config, setConfig] = useState<AppConfig>({
    ollamaAvailable: false,
    installedModels: [],
    modelInstalled: false,
    model: 'qwen3.5:2b',
  });
  const [model, setModel] = useState('qwen3.5:2b');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [appsOpen, setAppsOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [actionRunning, setActionRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [laughing, setLaughing] = useState(false);
  const [voice, setVoice] = useState(readVoice);
  const [draftVoice, setDraftVoice] = useState(voice);
  const [speechBusy, setSpeechBusy] = useState(false);
  const [deepThinking, setDeepThinking] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(() => localStorage.getItem('aurora.autoSpeak') !== 'off');
  const [notice, setNotice] = useState('');
  const [version, setVersion] = useState('0.4.0');
  const listRef = useRef<HTMLDivElement>(null);
  const speechRef = useRef<ReturnType<typeof startSpeech> | null>(null);
  const turn = useRef(0);
  const thinkingRef = useRef(false);
  const historyRef = useRef<Message[]>([]);

  useEffect(() => {
    // Chromium loads installed voices asynchronously on first access.
    window.speechSynthesis?.getVoices();
    window.aurora.getConfig()
      .then((data) => {
        setConfig(data);
        setModel(data.model);
      })
      .catch(() => setNotice('Não consegui carregar as configurações.'));
    window.aurora.version().then(setVersion).catch(() => undefined);

    return () => {
      turn.current++;
      speechRef.current?.cancel();
      if (thinkingRef.current) window.aurora.cancelChat();
    };
  }, []);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, thinking]);

  useEffect(() => {
    if (!laughing) return;
    const timeout = window.setTimeout(() => setLaughing(false), 2600);
    return () => window.clearTimeout(timeout);
  }, [laughing]);

  const stopSpeech = () => {
    speechRef.current?.cancel();
    speechRef.current = null;
    setSpeechBusy(false);
    setSpeaking(false);
  };

  const beginSpeech = (settings: VoiceSettings) => {
    stopSpeech();
    setSpeechBusy(true);
    const speech = startSpeech(settings, {
      speaking: setSpeaking,
      notice: setNotice,
      done: stopSpeech,
    });
    speechRef.current = speech;
    return speech;
  };

  const interrupt = () => {
    stopSpeech();
    setLaughing(false);
    if (!thinkingRef.current) return;
    turn.current++;
    window.aurora.cancelChat();
    thinkingRef.current = false;
    setThinking(false);
    setMessages(current => current.filter(message => message.content));
  };

  const sendMessage = async (rawText: string, fromMic = false, analyze = false) => {
    const text = rawText.trim();
    if (!text || thinkingRef.current || pendingAction || actionRunning) return;
    const id = ++turn.current;
    thinkingRef.current = true;
    setNotice('');
    setThinking(true);
    const question: Message = { role: 'user', content: text };
    setMessages(current => [...current, question]);
    if (!fromMic && !analyze) setInput('');

    if (!autoSpeak) stopSpeech();
    const speech = autoSpeak ? beginSpeech(voice) : null;
    const finish = (content: string) => {
      const reply: Message = { role: 'assistant', content };
      historyRef.current = [...historyRef.current, question, reply].slice(-20);
      setMessages(current => current.at(-1)?.role === 'assistant'
        ? [...current.slice(0, -1), reply] : [...current, reply]);
      speech?.update(content, true);
    };
    try {
      const quickReply = analyze ? null : await runQuickCommand(text);
      if (id !== turn.current) return;
      if (quickReply) {
        finish(quickReply);
        return;
      }

      const intent = analyze ? 'view' : screenIntent(text);
      const capture = intent ? await window.aurora.captureScreen() : null;
      if (id !== turn.current) return;
      const prompt = analyze ? 'Descreva o que está visível na tela. Se houver um erro, identifique a mensagem e sugira como resolver.' : text;
      let streamed = '';
      setMessages(current => [...current, { role: 'assistant', content: '' }]);
      const response = await window.aurora.chat({
        message: capture ? prompt + ` (Imagem de ${capture.width} por ${capture.height} pixels.)` : prompt,
        history: historyRef.current, voice: fromMic || autoSpeak, think: deepThinking, allowAction: intent === 'action',
        imageBase64: capture?.imageBase64,
      }, (chunk) => {
        if (id !== turn.current) return;
        streamed += chunk;
        const visible = streamed.split(/\[AURORA_ACTION\]/i, 1)[0];
        setMessages(current => [...current.slice(0, -1), { role: 'assistant', content: visible }]);
        speech?.update(visible);
      });
      if (id !== turn.current) return;
      let answer = response.text.trim();
      if (response.truncated) setNotice('A resposta atingiu o limite do modelo. Peça para continuar.');
      else if (response.fallback) setNotice('O raciocínio excedeu o limite. Usei o modo rápido nesta resposta.');
      if (/(?:\bkkkk+\b|\bhaha+\b|\bhehe+\b|\brsrs+\b|😂|🤣)/i.test(answer)) setLaughing(true);
      const actionMatch = answer.match(/\[AURORA_ACTION\]\s*(\{[\s\S]*?\})\s*\[\/AURORA_ACTION\]/i);
      answer = answer.split(/\[AURORA_ACTION\]/i, 1)[0].trim();
      if (actionMatch && intent === 'action' && capture && !response.truncated) {
        try {
          const candidate = JSON.parse(actionMatch[1]);
          let safeAction: PendingAction | null = null;
          if (candidate?.type === 'click' && capture &&
              Number.isFinite(candidate.x) && Number.isFinite(candidate.y) &&
              candidate.x >= 0 && candidate.y >= 0 &&
              candidate.x < capture.width && candidate.y < capture.height) {
            safeAction = { type: 'click', x: Math.round(candidate.x), y: Math.round(candidate.y), imageWidth: capture.width, imageHeight: capture.height };
          } else if (candidate?.type === 'scroll' && capture &&
              Number.isFinite(candidate.x) && Number.isFinite(candidate.y) && Number.isFinite(candidate.delta) &&
              candidate.x >= 0 && candidate.y >= 0 && candidate.x < capture.width && candidate.y < capture.height &&
              candidate.delta !== 0 && Math.abs(candidate.delta) <= 1200) {
            safeAction = { type: 'scroll', x: Math.round(candidate.x), y: Math.round(candidate.y), delta: Math.round(candidate.delta), imageWidth: capture.width, imageHeight: capture.height };
          } else if (candidate?.type === 'type' && typeof candidate.text === 'string' && candidate.text.length > 0 && candidate.text.length <= 1500) {
            safeAction = { type: 'type', text: candidate.text };
          } else if (candidate?.type === 'key' && typeof candidate.key === 'string' &&
              ['ENTER','TAB','ESC','BACKSPACE','SPACE','DELETE','UP','DOWN','LEFT','RIGHT','HOME','END','PAGEUP','PAGEDOWN','F5','CTRL+A','CTRL+C','CTRL+V','CTRL+L','CTRL+S','CTRL+Z','CTRL+F','CTRL+W','CTRL+T','CTRL+R','CTRL+SHIFT+S','ALT+TAB','ALT+F4','ALT+LEFT','ALT+RIGHT'].includes(candidate.key.toUpperCase())) {
            safeAction = { type: 'key', key: candidate.key.toUpperCase() };
          }
          if (safeAction) {
            setPendingAction(safeAction);
            setChatOpen(true);
            answer = (answer + '\n\nPosso executar essa ação? Confira antes de confirmar.').trim();
          }
        } catch { /* Ignore malformed action data. */ }
      }
      finish(answer || 'Não consegui identificar a ação com segurança.');
    } catch (error) {
      if (id !== turn.current) return;
      stopSpeech();
      setMessages(current => current.filter(message => message.content));
      setNotice(error instanceof Error ? error.message : 'Não consegui responder agora.');
    } finally {
      if (id === turn.current) {
        thinkingRef.current = false;
        setThinking(false);
      }
    }
  };

  const micPaused = thinking || speechBusy || Boolean(pendingAction) || settingsOpen;
  const { enabled: voiceMode, listening, setEnabled } = useMicrophone(
    micPaused, text => void sendMessage(text, true), setNotice,
  );

  const runQuickCommand = async (rawText: string): Promise<string | null> => {
    const intent = quickIntent(rawText);
    if (!intent) return null;
    if (intent.kind === 'clock') return intent.answer;
    if (intent.kind === 'search') {
      const url = intent.youtube ? 'https://www.youtube.com/results?search_query=' : 'https://www.google.com/search?q=';
      await window.aurora.openUrl(url + encodeURIComponent(intent.query));
      return `Abri a busca por “${intent.query}” no ${intent.youtube ? 'YouTube' : 'Google'}.`;
    }
    const text = intent.target;

    const apps = [
      { id: 'calculator', names: ['calculadora'], label: 'Calculadora' },
      { id: 'notepad', names: ['bloco de notas', 'notepad'], label: 'Bloco de Notas' },
      { id: 'explorer', names: ['explorador de arquivos', 'explorador', 'meus arquivos'], label: 'Explorador de Arquivos' },
      { id: 'paint', names: ['paint'], label: 'Paint' },
      { id: 'taskmgr', names: ['gerenciador de tarefas'], label: 'Gerenciador de Tarefas' },
      { id: 'snippingtool', names: ['ferramenta de captura', 'captura de tela', 'recorte'], label: 'Ferramenta de Captura' },
      { id: 'settings', names: ['configuracoes do windows', 'configuracoes'], label: 'Configurações do Windows' },
      { id: 'camera', names: ['camera do windows', 'camera'], label: 'Câmera do Windows' },
    ];
    const folders = [
      { id: 'downloads', names: ['downloads', 'pasta de downloads'], label: 'Downloads' },
      { id: 'documents', names: ['documentos', 'meus documentos'], label: 'Documentos' },
      { id: 'desktop', names: ['area de trabalho', 'desktop'], label: 'Área de Trabalho' },
      { id: 'pictures', names: ['imagens', 'fotos', 'imagens do pc'], label: 'Imagens' },
      { id: 'music', names: ['musicas', 'pasta de musica'], label: 'Música' },
      { id: 'videos', names: ['videos', 'pasta de videos'], label: 'Vídeos' },
    ];

    const appMatch = apps.find((item) => item.names.some((name) => text === name));
    if (appMatch) {
      await window.aurora.openApp(appMatch.id);
      const article = ['calculator', 'snippingtool', 'camera'].includes(appMatch.id) ? 'a' : appMatch.id === 'settings' ? 'as' : 'o';
      return `Abri ${article} ${appMatch.label}.`;
    }

    const folderMatch = folders.find((item) => item.names.some((name) => text === name));
    if (folderMatch) {
      await window.aurora.openFolder(folderMatch.id);
      return `Aqui está a pasta ${folderMatch.label}.`;
    }

    if (text === 'youtube') {
      await window.aurora.openUrl('https://www.youtube.com');
      return 'Abri o YouTube.';
    }
    if (['google', 'navegador', 'chrome', 'edge'].includes(text)) {
      await window.aurora.openUrl('https://www.google.com');
      return 'Abri o Google no navegador.';
    }
    return null;
  };

  const analyzeScreen = () => {
    setChatOpen(true);
    setAppsOpen(false);
    void sendMessage('Aurora, veja minha tela e me diga o que está acontecendo.', false, true);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void sendMessage(input);
  };

  const approvePendingAction = async () => {
    if (!pendingAction || actionRunning) return;
    setActionRunning(true);
    try {
      const result = await window.aurora.executeAction(pendingAction);
      const confirmation = result.description || 'Ação executada.';
      const last = historyRef.current.at(-1);
      if (last?.role === 'assistant') {
        const content = last.content + ' Ação confirmada e executada. ' + confirmation;
        historyRef.current = [...historyRef.current.slice(0, -1), { role: 'assistant', content }];
      }
      setMessages(current => [...current, { role: 'assistant', content: confirmation }]);
      setNotice('Ação confirmada e executada.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Não consegui executar essa ação.');
    } finally {
      setPendingAction(null);
      setActionRunning(false);
    }
  };

  const startListening = () => {
    setEnabled(!voiceMode);
    setNotice('');
  };

  const saveSettings = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setNotice('');
    try {
      const updated = await window.aurora.saveSettings({ model });
      localStorage.setItem('aurora.voice', JSON.stringify(draftVoice));
      setVoice(draftVoice);
      const status = await window.aurora.checkOllama();
      setConfig({ ...status, model: updated.model });
      setModel(updated.model);
      setSettingsOpen(false);
      setNotice(status.modelInstalled
        ? 'Configurações salvas.'
        : `Para instalar, execute ollama pull ${updated.model} no terminal.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Não consegui salvar as configurações.');
    } finally {
      setSaving(false);
    }
  };

  const clearConversation = () => {
    interrupt();
    setEnabled(false);
    setPendingAction(null);
    historyRef.current = [];
    setMessages([greeting]);
    setNotice('Conversa limpa. Podemos começar de novo!');
  };

  const connected = config.ollamaAvailable && config.modelInstalled;

  const lastAssistantMessage = [...messages].reverse().find((message) => message.role === 'assistant')?.content || (thinking ? 'Pensando…' : greeting.content);

  return (
    <main className="desktop-shell pet-shell">
      <div className="pet-avatar-wrap" title="Arraste a Aurora para mudar sua posição">
        <Avatar3D speaking={speaking} thinking={thinking && !speaking} laughing={laughing} />
      </div>

      <div className="pet-status">
        <span className={'status-dot ' + (connected ? 'online' : '')} />
        {speaking ? 'Falando…' : thinking ? 'Pensando…' : listening ? 'Ouvindo…' : speechBusy ? 'Preparando voz…' : connected ? 'Aurora está aqui' : 'Configure minha IA'}
        <span className="pet-version">v{version}</span>
      </div>

      <div className="pet-bubble" title={lastAssistantMessage}>
        {lastAssistantMessage}
      </div>

      <div className="pet-toolbar">
        <button className={'pet-action ' + (chatOpen ? 'selected' : '')} onClick={() => { setChatOpen(!chatOpen); setAppsOpen(false); }} title="Conversar com Aurora">💬</button>
        {thinking || speechBusy
          ? <button className="pet-action stop-response" onClick={interrupt} title="Parar resposta" aria-label="Parar resposta">■</button>
          : <button className="pet-action" onClick={analyzeScreen} title="Analisar o que está na tela">👁</button>}
        <button className={'pet-action ' + (appsOpen ? 'selected' : '')} onClick={() => { setAppsOpen(!appsOpen); setChatOpen(false); }} title="Abrir aplicativos e pastas">▦</button>
        <button className="pet-action" onClick={() => { setNotice(''); setDraftVoice(voice); setModel(config.model); setSettingsOpen(true); }} title="Configurações">⚙</button>
        <button className="pet-action" onClick={() => window.aurora.minimize()} title="Minimizar">—</button>
        <button className="pet-action pet-close" onClick={() => window.aurora.close()} title="Fechar Aurora">×</button>
      </div>

      {appsOpen && (
        <section className="pet-apps-menu">
          <div className="pet-panel-title">O que vamos abrir?</div>
          <div className="pet-app-grid">
            <button onClick={() => void window.aurora.openApp('calculator')}>🧮 Calculadora</button>
            <button onClick={() => void window.aurora.openApp('notepad')}>📝 Bloco de Notas</button>
            <button onClick={() => void window.aurora.openApp('explorer')}>📁 Explorador</button>
            <button onClick={() => void window.aurora.openApp('paint')}>🎨 Paint</button>
            <button onClick={() => void window.aurora.openApp('taskmgr')}>📊 Gerenciador</button>
            <button onClick={() => void window.aurora.openApp('snippingtool')}>✂ Captura</button>
            <button onClick={() => void window.aurora.openApp('settings')}>⚙ Configurações</button>
            <button onClick={() => void window.aurora.openApp('camera')}>📷 Câmera</button>
            <button onClick={() => void window.aurora.openUrl('https://www.google.com')}>🌐 Google</button>
          </div>
          <div className="pet-panel-title folder-title">Pastas</div>
          <div className="pet-app-grid">
            <button onClick={() => void window.aurora.openFolder('downloads')}>⬇ Downloads</button>
            <button onClick={() => void window.aurora.openFolder('documents')}>📄 Documentos</button>
            <button onClick={() => void window.aurora.openFolder('desktop')}>🖥 Área de Trabalho</button>
            <button onClick={() => void window.aurora.openFolder('pictures')}>🖼 Imagens</button>
            <button onClick={() => void window.aurora.openFolder('music')}>🎵 Música</button>
            <button onClick={() => void window.aurora.openFolder('videos')}>🎬 Vídeos</button>
          </div>
        </section>
      )}

      {pendingAction && (
        <section className="pet-action-confirm" role="alertdialog" aria-modal="true" aria-label="Confirmar ação no computador">
          <div className="pet-panel-title">Aurora quer fazer uma ação</div>
          <strong>
            {pendingAction.type === 'click'
              ? `Clicar na posição aproximada ${pendingAction.x}, ${pendingAction.y} da captura`
              : pendingAction.type === 'scroll'
                ? `Rolar ${pendingAction.delta > 0 ? 'para baixo' : 'para cima'} na posição ${pendingAction.x}, ${pendingAction.y}`
                : pendingAction.type === 'type'
                ? `Digitar: “${pendingAction.text.slice(0, 160)}${pendingAction.text.length > 160 ? '…' : ''}”`
                : `Pressionar ${pendingAction.key}`}
          </strong>
          <p>Vou executar somente esta ação na janela que estava ativa quando fiz a captura. Você pode cancelar.</p>
          <div className="pet-action-buttons">
            <button className="pet-confirm-button" onClick={() => void approvePendingAction()} disabled={actionRunning}>
              {actionRunning ? 'Executando…' : 'Confirmar ação'}
            </button>
            <button className="pet-cancel-button" onClick={() => setPendingAction(null)} disabled={actionRunning}>Cancelar</button>
          </div>
        </section>
      )}

      {chatOpen && (
        <section className="chat-card pet-chat-card">
          <div className="chat-heading">
            <div>
              <span className="chat-title">Conversa com Aurora</span>
              <span className="chat-subtitle">{voiceMode ? 'Use Parar para falar antes de eu terminar' : 'Pode pedir para eu abrir programas e pastas'}</span>
            </div>
            {(thinking || speechBusy) && <button className="text-button stop-response" onClick={interrupt}>■ Parar</button>}
            <button className="text-button" onClick={clearConversation} disabled={actionRunning} title="Limpar conversa">Limpar</button>
          </div>

          <div className="messages" ref={listRef}>
            {messages.map((message, index) => message.content && (
              <div className={'message-row ' + message.role} key={index + '-' + message.role}>
                {message.role === 'assistant' && <div className="message-avatar">✦</div>}
                <div className="message-bubble">{message.content}</div>
              </div>
            ))}
            {thinking && (messages.at(-1)?.role === 'user' || !messages.at(-1)?.content) && (
              <div className="message-row assistant">
                <div className="message-avatar">✦</div>
                <div className="message-bubble thinking-bubble"><i /><i /><i /></div>
              </div>
            )}
          </div>

          {notice && <div className="notice" role="status">{notice}</div>}

          <form className="composer" onSubmit={onSubmit}>
            <input
              autoFocus
              type="text"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onMouseDown={(event) => event.stopPropagation()}
              placeholder="Digite sua mensagem aqui…"
              aria-label="Mensagem para Aurora"
            />
            <button
              className={'mic-button ' + (voiceMode ? 'listening' : '')}
              type="button"
              onClick={startListening}
              title={voiceMode ? 'Desativar conversa contínua' : 'Ativar conversa contínua'}
              aria-label={voiceMode ? 'Desativar conversa contínua' : 'Ativar conversa contínua'}
              aria-pressed={voiceMode}
            >{voiceMode ? '■' : '⌁'}</button>
            <button className="send-button" type="submit" disabled={!input.trim() || thinking} title="Enviar mensagem">➤</button>
          </form>

          <div className="chat-footer">
            <span className={'voice-mode-status ' + (listening ? 'active' : '')}>
              <i /> {voiceMode ? (micPaused ? 'Mic pausado' : listening ? 'Ouvindo' : 'Conectando…') : 'Mic desligado'}
            </span>
            <label className="speak-toggle">
              <input type="checkbox" checked={autoSpeak} onChange={(event) => {
                const enabled = event.target.checked;
                setAutoSpeak(enabled);
                if (!enabled) stopSpeech();
                localStorage.setItem('aurora.autoSpeak', enabled ? 'on' : 'off');
              }} />
              <span>Fala automática</span>
            </label>
            <label className="speak-toggle" title="Dá mais tempo ao modelo para resolver tarefas difíceis. A resposta pode demorar.">
              <input type="checkbox" checked={deepThinking} onChange={(event) => setDeepThinking(event.target.checked)} />
              <span>Pensar mais</span>
            </label>
          </div>
        </section>
      )}

      {notice && !chatOpen && <div className="pet-notice">{notice}</div>}

      {settingsOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSettingsOpen(false);
          }}
        >
          <section className="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
            <div className="modal-header">
              <div>
                <div className="eyebrow">PERSONALIZE SUA EXPERIÊNCIA</div>
                <h2 id="settings-title">Configurações da Aurora</h2>
              </div>
              <button className="icon-button modal-close" onClick={() => setSettingsOpen(false)} aria-label="Fechar">×</button>
            </div>

            <form onSubmit={saveSettings} className="settings-form">
              <div className="secure-note">
                <span>✓</span>
                <span>Sem API paga: o chat e a análise de tela usam o Ollama local no computador.</span>
              </div>
              <label className="field-label" htmlFor="model">Modelo local</label>
              <select id="model" className="settings-input" value={model} onChange={(event) => setModel(event.target.value)}>
                <option value="qwen3.5:2b">Qwen 3.5 2B — mais leve, também entende imagens</option>
                <option value="qwen3.5:4b">Qwen 3.5 4B — melhor qualidade, exige mais memória</option>
                <option value="qwen3.5:9b">Qwen 3.5 9B — mais pesado, PC mais forte</option>
              </select>
              <p className="field-help">O 2B é mais leve. Para conversas mais complexas, experimente o 4B ou o 9B se tiver memória suficiente.</p>

              <div className="secure-note">
                <span>{config.ollamaAvailable ? '✓' : '!'}</span>
                <span>
                  {config.ollamaAvailable
                    ? 'Ollama detectado. Modelos instalados: ' + (config.installedModels.length ? config.installedModels.join(', ') : 'nenhum') + '.'
                    : 'Ollama não foi detectado. Instale-o e abra o programa antes de conversar.'}
                </span>
              </div>

              <label className="field-label" htmlFor="voice">Voz em português do Brasil</label>
              <select id="voice" className="settings-input" value={draftVoice.voice}
                onChange={event => setDraftVoice({ ...draftVoice, voice: event.target.value as VoiceSettings['voice'] })}>
                {Object.entries(voices).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
              </select>
              <label className="field-label" htmlFor="rate">Velocidade · {100 + draftVoice.rate}%</label>
              <input id="rate" type="range" min="-20" max="20" step="5" value={draftVoice.rate}
                onChange={event => setDraftVoice({ ...draftVoice, rate: Number(event.target.value) })} />
              <p className="field-help">{draftVoice.voice === 'local'
                ? 'Usa uma voz em português instalada no Windows, sem enviar o texto para síntese online.'
                : 'O serviço de voz da Microsoft recebe o texto a ser falado. Se falhar, a Aurora tenta a voz do Windows.'}</p>
              <button className="pet-voice-test" type="button" disabled={thinking} onClick={() => {
                if (speechBusy) stopSpeech();
                else {
                  setNotice('');
                  beginSpeech(draftVoice).update('Oi, eu sou a Aurora. Como foi seu dia? Se quiser, a gente pode conversar um pouco.', true);
                }
              }}>{speechBusy ? '■ Parar voz' : '▶ Testar voz'}</button>
              {notice && <p role="status" className="field-help">{notice}</p>}
              <button className="save-button" type="submit" disabled={saving}>
                {saving ? 'Salvando…' : 'Salvar configurações'}
              </button>
              <div className="modal-divider" />
              <div className="settings-bottom">
                <div>
                  <strong>Visão e privacidade</strong>
                  <p>O botão de olho e pedidos de análise ou controle da tela enviam uma captura ao Ollama local. O reconhecimento do microfone pode usar um serviço online.</p>
                </div>
                <div>
                  <strong>Comandos disponíveis nesta versão</strong>
                  <p>Você pode pedir para abrir Calculadora, Bloco de Notas, Explorador, Paint, Gerenciador de Tarefas, Ferramenta de Captura, Configurações, Câmera, sites, pesquisas na internet e pastas conhecidas. Também posso analisar sua tela e sugerir cliques, rolagem, digitação e atalhos; o controle do mouse e do teclado exige sua confirmação.</p>
                </div>
              </div>

            </form>
          </section>
        </div>
      )}
    </main>
  );
}
