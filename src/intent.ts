function normalize(text: string) {
  return text.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function request(raw: string) {
  return raw.trim()
    .replace(/^(?:(?:oi|aurora|por favor|voc[eê] (?:pode|consegue)|pode|poderia|quero que voc[eê])[,! ]+)+/i, '')
    .replace(/[.!?]+$/, '').replace(/[, ]+por favor$/i, '').trim();
}

export function quickIntent(raw: string, now = new Date()) {
  const command = request(raw);
  const normalized = normalize(command);
  if (/^(?:que horas sao|que hora e|qual a hora)(?: agora)?$/.test(normalized)) {
    const time = now.toLocaleTimeString('pt-BR', { hour: 'numeric', minute: '2-digit' });
    return { kind: 'clock' as const, answer: (now.getHours() === 1 ? 'É ' : 'São ') + time + '.' };
  }
  if (/^(?:que dia e hoje|qual (?:e )?a data de hoje)$/.test(normalized)) {
    return { kind: 'clock' as const, answer: 'Hoje é ' + now.toLocaleDateString('pt-BR', { dateStyle: 'full' }) + '.' };
  }
  const search = command.match(/^(?:pesquise|pesquisar|procure|buscar|busque|pesquisa|procura)\s+(?:(no youtube|no google|na internet)\s+)?(?:por\s+)?(.+)$/i);
  if (search) {
    return { kind: 'search' as const, youtube: search[1]?.toLowerCase() === 'no youtube', query: search[2].trim() };
  }
  const open = normalized.match(/^(?:abra|abre|abrir|inicie|iniciar|execute|executa|mostra|mostre)\s+(?:(?:a|o|os|as|minha|meu)\s+)?(.+)$/);
  return open ? { kind: 'open' as const, target: open[1] } : null;
}

export function screenIntent(raw: string): 'action' | 'view' | null {
  const text = normalize(request(raw));
  if (/^(?:role|rolar) (?:um |o |os |dois )?dados?\b/.test(text)) return null;
  const target = /\b(?:tela|janela|area de trabalho|print|botao|campo|icone)\b/;
  if (/^(?:clique|clica|clicar|digite|digita|pressione|aperte|cole|role|rolar|scroll)\b/.test(text)
      || (/^(?:escreva|selecione|marque|preencha|copie|desca|suba|feche)\b/.test(text) && target.test(text))) return 'action';

  if (/\b(?:nao|nunca|sem capturar)\b/.test(text.split(/\b(?:tela|janela|print)\b/)[0])) return null;
  if (/^(?:analise|analisa|veja|ver|olhe|olha|observe|leia|descreva)\b/.test(text)
      && /\b(?:tela|janela|area de trabalho|print)\b/.test(text)) return 'view';
  if (/\b(?:na minha tela|minha tela|nessa janela|nesta janela|nesse print|neste print)\b/.test(text)
      && /\b(?:explique|identifique|ajude|ajuda|diga|aparece|acontecendo|vendo|erro|tem|esta)\b/.test(text)) return 'view';
  if (/^(?:o )?que .*(?:na tela|na janela)\b/.test(text)) return 'view';
  return null;
}
