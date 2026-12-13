# Aurora — assistente virtual gratuita para Windows

Versão 0.4.0: personagem 3D flutuante, animações expressivas, voz ajustável em português brasileiro, IA local e visão/controle assistido do desktop.

## Recursos

- Janela transparente e sem moldura, com a personagem 3D flutuando na área de trabalho.
- Câmera aproximada, pose de repouso e animações suaves de cabeça, corpo, braços e mãos; reação de riso quando a conversa fica divertida.
- Conversa em português brasileiro com contexto recente e opção de raciocínio para perguntas mais difíceis.
- Leitura por frases com velocidade ajustável, três opções de voz online e voz local do Windows.
- Chat local com Qwen 3.5 via Ollama, com respostas transmitidas em fluxo.
- Visão: captura da tela somente quando o usuário pede para analisar ou agir sobre o que aparece nela.
- Atalhos para abrir aplicativos, Configurações do Windows, Câmera, Ferramenta de Captura, pastas e páginas web; pesquisa rápida no Google e YouTube.
- Interação assistida com clique, rolagem, digitação e atalhos. A Aurora apresenta a ação proposta e aguarda confirmação antes de executar.

## Instalação

1. Instale o [Node.js 22.6 ou superior](https://nodejs.org/).
2. Baixe ou clone este repositório.
3. Execute `ATUALIZAR-AURORA.bat` para instalar dependências e baixar o avatar VRM.
4. Execute `INSTALAR-IA-GRATUITA.bat` para instalar o Ollama (quando `winget` estiver disponível) e escolher o modelo. A opção padrão é `qwen3.5:2b`. Se baixar outro modelo, selecione-o nas configurações da Aurora e salve.
5. Deixe o Ollama em execução e inicie com `INICIAR-AURORA.bat`.

## Conversa e voz

- **Fala automática** começa a preparar a voz assim que há uma frase completa. A próxima frase pode ser preparada durante a reprodução. Blocos de código, URLs e emojis ficam no chat.
- **Parar** interrompe a resposta e a reprodução. **Limpar** também desliga o microfone e apaga o histórico da sessão. A Aurora usa até dez trocas recentes, com um limite de texto menor ao analisar imagens. As capturas não voltam nas próximas mensagens.
- **Pensar mais** ativa o raciocínio do Qwen para pedidos como comparar opções ou resolver um problema em etapas. Se o modelo gastar o limite de tokens ou passar 90 segundos sem começar a responder, a Aurora tenta uma vez no modo rápido.
- **Microfone** agrupa trechos próximos da sua fala. A escuta pausa enquanto a Aurora responde e volta ao terminar. Use **Parar** se quiser tomar a palavra antes. A disponibilidade do reconhecimento depende do Chromium e das permissões do Windows.

Em **Configurações**, escolha a voz, ajuste a velocidade de 80% a 120%, clique em **Testar voz** e salve. A voz padrão é Francisca, com tom neutro e velocidade de 100%. As opções online usam o pacote comunitário `node-edge-tts` e dependem da disponibilidade do serviço da Microsoft. Se ele falhar, a Aurora tenta usar uma voz local em português pelo restante da resposta. Instale uma voz em português nas configurações de fala do Windows para usar essa alternativa.

## Visão, autonomia e privacidade

A Aurora não fica observando a tela continuamente. A captura ocorre quando o usuário pede análise visual ou uma tarefa que dependa da tela. A imagem é enviada apenas ao servidor local do Ollama em `127.0.0.1` para interpretação; não é enviada a um serviço de visão na nuvem.

Ela pode abrir um conjunto limitado de aplicativos e pastas, pesquisar na web e propor uma ação de clique, rolagem, digitação ou tecla de atalho. Cada ação de controle do mouse/teclado requer confirmação explícita do usuário. Ações destrutivas, compras, envio de mensagens e execução arbitrária de comandos de terminal não são habilitadas.

O texto do chat e as imagens de captura são processados pelo Ollama local. As vozes online enviam o texto a ser falado ao serviço de fala da Microsoft, inclusive descrições da tela. Escolha **Voz do Windows · local** ou desative **Fala automática** para evitar o envio para síntese. O reconhecimento do microfone pode usar um serviço online, independentemente da voz selecionada.

## Modelos

- `qwen3.5:2b`: opção mais leve para iniciar e analisar imagens.
- `qwen3.5:4b`: qualidade maior, usa mais memória.
- `qwen3.5:9b`: opção mais pesada para computadores com mais memória e GPU.

Para baixar outro modelo, execute `ollama pull qwen3.5:4b` ou `ollama pull qwen3.5:9b`.

## Desenvolvimento e instalador

```powershell
npm install
npm test
npm run build
npm run dev
```

Para gerar o instalador do Windows:

```powershell
npm run dist
```

O instalador é gerado na pasta `release`.

## Avatar e licença

O avatar `anime_girl.vrm` é baixado durante a atualização do repositório público [GY19A/jev-stage](https://github.com/GY19A/jev-stage), que declara o arquivo sob CC0 1.0. Consulte também `AVATAR-LICENSE.txt`.

## Tecnologias

Electron, React, TypeScript, Three.js, `@pixiv/three-vrm`, Ollama e `node-edge-tts`.

Não coloque tokens, senhas, chaves de API ou dados pessoais no repositório.