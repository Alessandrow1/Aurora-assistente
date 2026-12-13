const { app, BrowserWindow, ipcMain, session, desktopCapturer, shell, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { chat } = require('./conversation.cjs');
const { synthesize } = require('./speech.cjs');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

const OLLAMA_URL = 'http://127.0.0.1:11434';
const DEFAULT_MODEL = 'qwen3.5:2b';
const ALLOWED_MODELS = new Set(['qwen3.5:2b', 'qwen3.5:4b', 'qwen3.5:9b']);

let mainWindow;
let capturedForegroundHandle = 0;
const settingsPath = () => path.join(app.getPath('userData'), 'aurora-settings.json');

function readSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    return { model: ALLOWED_MODELS.has(saved.model) ? saved.model : DEFAULT_MODEL };
  } catch {
    return { model: DEFAULT_MODEL };
  }
}

function writeSettings(settings) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), { encoding: 'utf8' });
}

async function getOllamaModels() {
  try {
    const response = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(2500) });
    if (!response.ok) return { available: false, models: [] };
    const data = await response.json();
    const models = Array.isArray(data.models) ? data.models.map((model) => model.name).filter(Boolean) : [];
    return { available: true, models };
  } catch {
    return { available: false, models: [] };
  }
}

function createWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  const petWidth = 380;
  const petHeight = Math.min(720, Math.max(560, area.height - 32));
  mainWindow = new BrowserWindow({
    width: petWidth,
    height: petHeight,
    x: Math.max(area.x, area.x + area.width - petWidth - 12),
    y: Math.max(area.y, area.y + area.height - petHeight - 12),
    minWidth: petWidth,
    minHeight: petHeight,
    maxWidth: petWidth,
    maxHeight: petHeight,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    show: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.setAlwaysOnTop(true, 'floating');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });

  const distIndexPath = path.join(__dirname, '..', 'dist', 'index.html');
  // Em desenvolvimento, o Vite serve a interface em localhost. Na versão
  // empacotada, o Electron carrega o arquivo gerado em dist/index.html.
  const devUrl = process.env.VITE_DEV_SERVER_URL || (!app.isPackaged ? 'http://127.0.0.1:5173' : null);

  if (devUrl) {
    mainWindow.loadURL(devUrl);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(distIndexPath);
  }

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media');
  });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('aurora:version', () => app.getVersion());

ipcMain.handle('aurora:get-config', async () => {
  const settings = readSettings();
  const ollama = await getOllamaModels();
  return {
    model: settings.model,
    ollamaAvailable: ollama.available,
    installedModels: ollama.models,
    modelInstalled: ollama.models.some((name) => name === settings.model || name.startsWith(`${settings.model}-`)),
  };
});

ipcMain.handle('aurora:check-ollama', async () => {
  const ollama = await getOllamaModels();
  const model = readSettings().model;
  return {
    ollamaAvailable: ollama.available,
    installedModels: ollama.models,
    modelInstalled: ollama.models.some((name) => name === model || name.startsWith(`${model}-`)),
  };
});

ipcMain.handle('aurora:save-settings', (_event, payload = {}) => {
  const current = readSettings();
  const candidate = typeof payload.model === 'string' ? payload.model.trim() : current.model;
  const model = ALLOWED_MODELS.has(candidate) ? candidate : current.model;
  writeSettings({ model });
  return { model };
});

let activeChat;
ipcMain.on('aurora:cancel-chat', () => activeChat?.abort());

ipcMain.handle('aurora:chat', async (event, payload = {}) => {
  const message = typeof payload.message === 'string' ? payload.message.trim() : '';
  if (!message) throw new Error('Escreva uma mensagem para a Aurora.');

  activeChat?.abort();
  const controller = new AbortController();
  activeChat = controller;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(payload.think ? 360000 : 180000)]);
  try {
    const settings = readSettings();
    const ollama = await getOllamaModels();
    signal.throwIfAborted();
    if (!ollama.available) throw new Error('Não encontrei o Ollama. Abra o programa para conversarmos.');
    const model = ollama.models.find((name) => name === settings.model)
      || ollama.models.find((name) => name.startsWith(settings.model + '-'));
    if (!model) throw new Error(`Para instalar o modelo, execute ollama pull ${settings.model} no terminal.`);

    const imageBase64 = typeof payload.imageBase64 === 'string' && payload.imageBase64.length <= 18000000
      ? payload.imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '') : '';
    return await chat(`${OLLAMA_URL}/api/chat`, {
      model, message, imageBase64, history: payload.history,
      voice: payload.voice === true, think: payload.think === true, allowAction: payload.allowAction === true,
    }, signal, (content) => {
      if (!signal.aborted && !event.sender.isDestroyed()) {
        event.sender.send('aurora:chat-chunk', { requestId: payload.requestId, content });
      }
    });
  } catch (error) {
    if (signal.aborted) {
      if (controller.signal.aborted) throw new Error('Resposta interrompida.');
      throw new Error('A resposta demorou demais. Tente um modelo menor ou desative “Pensar mais”.');
    }
    if (error instanceof TypeError) throw new Error('Perdi a conexão com o Ollama. Confira se ele continua aberto.');
    throw error;
  } finally {
    if (activeChat === controller) activeChat = undefined;
  }
});

ipcMain.handle('aurora:speak', (_event, payload) => synthesize(payload));

ipcMain.handle('aurora:capture-screen', async () => {
  const wasVisible = Boolean(mainWindow?.isVisible());
  try {
    if (wasVisible) mainWindow.hide();
    await new Promise((resolve) => setTimeout(resolve, 180));
    try {
      const focusScript = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AuroraForeground {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@
[AuroraForeground]::GetForegroundWindow().ToInt64()
`;
      const focusResult = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', focusScript], { timeout: 8000, windowsHide: true });
      capturedForegroundHandle = Number.parseInt(String(focusResult.stdout).trim(), 10) || 0;
    } catch { capturedForegroundHandle = 0; }
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1600, height: 900 },
      fetchWindowIcons: false,
    });
    const source = sources[0];
    if (!source || source.thumbnail.isEmpty()) {
      throw new Error('Não consegui capturar a tela. Verifique se há um monitor ativo.');
    }
    const image = source.thumbnail.resize({ width: 1280, quality: 'good' });
    const size = image.getSize();
    return {
      imageBase64: image.toJPEG(78).toString('base64'),
      width: size.width,
      height: size.height,
      screenWidth: screen.getPrimaryDisplay().size.width,
      screenHeight: screen.getPrimaryDisplay().size.height,
    };
  } finally {
    if (wasVisible && mainWindow && !mainWindow.isDestroyed()) mainWindow.showInactive();
  }
});

const SAFE_APPS = {
  calculator: { command: 'calc.exe', label: 'Calculadora' },
  notepad: { command: 'notepad.exe', label: 'Bloco de Notas' },
  explorer: { command: 'explorer.exe', label: 'Explorador de Arquivos' },
  paint: { command: 'mspaint.exe', label: 'Paint' },
  taskmgr: { command: 'taskmgr.exe', label: 'Gerenciador de Tarefas' },
  snippingtool: { command: 'SnippingTool.exe', label: 'Ferramenta de Captura' },
  settings: { url: 'ms-settings:', label: 'Configurações do Windows' },
  camera: { url: 'microsoft.windows.camera:', label: 'Câmera do Windows' },
};


const SAFE_KEYS = {
  ENTER: '{ENTER}', TAB: '{TAB}', ESC: '{ESC}', BACKSPACE: '{BACKSPACE}', SPACE: ' ',
  DELETE: '{DELETE}', UP: '{UP}', DOWN: '{DOWN}', LEFT: '{LEFT}', RIGHT: '{RIGHT}',
  HOME: '{HOME}', END: '{END}', PAGEUP: '{PGUP}', PAGEDOWN: '{PGDN}', F5: '{F5}',
  'CTRL+A': '^a', 'CTRL+C': '^c', 'CTRL+V': '^v', 'CTRL+L': '^l',
  'CTRL+S': '^s', 'CTRL+Z': '^z', 'CTRL+F': '^f', 'CTRL+W': '^w', 'CTRL+T': '^t', 'CTRL+R': '^r',
  'CTRL+SHIFT+S': '^+s', 'ALT+TAB': '%{TAB}', 'ALT+F4': '%{F4}', 'ALT+LEFT': '%{LEFT}', 'ALT+RIGHT': '%{RIGHT}',
};

ipcMain.handle('aurora:execute-action', async (_event, payload = {}) => {
  if (process.platform !== 'win32') throw new Error('O controle do mouse e teclado está disponível nesta versão para Windows.');
  const actionType = payload.type;
  const wasVisible = Boolean(mainWindow?.isVisible());
  if (wasVisible) mainWindow.hide();
  await new Promise((resolve) => setTimeout(resolve, 120));
  try {
  if (actionType === 'click') {
    const imageWidth = Number(payload.imageWidth);
    const imageHeight = Number(payload.imageHeight);
    const x = Number(payload.x);
    const y = Number(payload.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || imageWidth < 1 || imageHeight < 1 ||
        x < 0 || y < 0 || x >= imageWidth || y >= imageHeight) {
      throw new Error('A posição do clique não é válida.');
    }
    const display = screen.getPrimaryDisplay();
    const screenX = Math.round((x / imageWidth) * display.size.width * (display.scaleFactor || 1));
    const screenY = Math.round((y / imageHeight) * display.size.height * (display.scaleFactor || 1));
    const script = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AuroraMouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(int flags, int dx, int dy, int data, int extraInfo);
  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(90);
    mouse_event(0x0002, 0, 0, 0, 0);
    mouse_event(0x0004, 0, 0, 0, 0);
  }
}
'@
[AuroraMouse]::Click(${screenX}, ${screenY})
`;
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout: 10000, windowsHide: true });
    return { success: true, description: `Clique na posição ${screenX}, ${screenY}` };
  }


  if (actionType === 'scroll') {
    const imageWidth = Number(payload.imageWidth);
    const imageHeight = Number(payload.imageHeight);
    const x = Number(payload.x);
    const y = Number(payload.y);
    const delta = Math.max(-1200, Math.min(1200, Math.round(Number(payload.delta))));
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(delta) ||
        imageWidth < 1 || imageHeight < 1 || x < 0 || y < 0 || x >= imageWidth || y >= imageHeight || delta === 0) {
      throw new Error('A rolagem não tem posição ou distância válida.');
    }
    const display = screen.getPrimaryDisplay();
    const screenX = Math.round((x / imageWidth) * display.size.width * (display.scaleFactor || 1));
    const screenY = Math.round((y / imageHeight) * display.size.height * (display.scaleFactor || 1));
    const script = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AuroraScroll {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(int flags, int dx, int dy, int data, int extraInfo);
  public static void Scroll(int x, int y, int amount) {
    SetCursorPos(x, y);
    mouse_event(0x0800, 0, 0, amount, 0);
  }
}
'@
[AuroraScroll]::Scroll(${screenX}, ${screenY}, ${delta})
`;
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout: 10000, windowsHide: true });
    return { success: true, description: `Rolagem de ${delta > 0 ? 'baixo' : 'cima'} na posição ${screenX}, ${screenY}` };
  }

  if (actionType === 'type') {
    const text = typeof payload.text === 'string' ? payload.text : '';
    if (!text || text.length > 1500) throw new Error('O texto precisa ter entre 1 e 1.500 caracteres.');
    const encoded = Buffer.from(text, 'utf8').toString('base64');
    const script = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential)]
public struct AuroraKeyboardInput { public UInt16 wVk; public UInt16 wScan; public UInt32 dwFlags; public UInt32 time; public IntPtr dwExtraInfo; }
[StructLayout(LayoutKind.Sequential)]
public struct AuroraMouseInput { public Int32 dx; public Int32 dy; public UInt32 mouseData; public UInt32 dwFlags; public UInt32 time; public IntPtr dwExtraInfo; }
[StructLayout(LayoutKind.Explicit)]
public struct AuroraInputUnion { [FieldOffset(0)] public AuroraMouseInput mi; [FieldOffset(0)] public AuroraKeyboardInput ki; }
[StructLayout(LayoutKind.Sequential)]
public struct AuroraInput { public UInt32 type; public AuroraInputUnion U; }
public static class AuroraTyping {
  [DllImport("user32.dll", SetLastError=true)] static extern UInt32 SendInput(UInt32 nInputs, AuroraInput[] pInputs, Int32 cbSize);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  public static void TypeText(string value) {
    foreach (char ch in value) {
      var pair = new AuroraInput[2];
      pair[0].type = 1; pair[0].U.ki.wScan = ch; pair[0].U.ki.dwFlags = 0x0004;
      pair[1].type = 1; pair[1].U.ki.wScan = ch; pair[1].U.ki.dwFlags = 0x0004 | 0x0002;
      SendInput(2, pair, Marshal.SizeOf(typeof(AuroraInput)));
    }
  }
}
'@
if (${capturedForegroundHandle} -gt 0) { [void][AuroraTyping]::SetForegroundWindow([IntPtr]::new([long]${capturedForegroundHandle})); Start-Sleep -Milliseconds 160 }
$text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))
[AuroraTyping]::TypeText($text)
`;
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout: 15000, windowsHide: true });
    return { success: true, description: 'Texto digitado na janela ativa' };
  }

  if (actionType === 'key') {
    const keyName = typeof payload.key === 'string' ? payload.key.toUpperCase() : '';
    const sendKey = SAFE_KEYS[keyName];
    if (!sendKey) throw new Error('Essa tecla de atalho não está na lista permitida.');
    const script = `Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AuroraKeyFocus { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); }
'@;
if (${capturedForegroundHandle} -gt 0) { [void][AuroraKeyFocus]::SetForegroundWindow([IntPtr]::new([long]${capturedForegroundHandle})); Start-Sleep -Milliseconds 160 }
Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${sendKey}')`;
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout: 10000, windowsHide: true });
    return { success: true, description: `Tecla ${keyName} pressionada` };
  }

  throw new Error('Ação não reconhecida. Só aceito clique, digitação e atalhos permitidos.');
  } finally {
    if (wasVisible && mainWindow && !mainWindow.isDestroyed()) mainWindow.showInactive();
  }
});

ipcMain.handle('aurora:open-app', async (_event, appId) => {
  const appInfo = SAFE_APPS[appId];
  if (!appInfo) throw new Error('Esse aplicativo ainda não está na lista de comandos permitidos.');
  if (appInfo.url) {
    await shell.openExternal(appInfo.url);
  } else {
    const child = spawn(appInfo.command, [], { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
  }
  return { success: true, label: appInfo.label };
});

ipcMain.handle('aurora:open-folder', async (_event, folderId) => {
  const allowedPaths = {
    desktop: app.getPath('desktop'),
    documents: app.getPath('documents'),
    downloads: path.join(app.getPath('home'), 'Downloads'),
    pictures: app.getPath('pictures'),
    music: app.getPath('music'),
    videos: app.getPath('videos'),
  };
  const target = allowedPaths[folderId];
  if (!target) throw new Error('Essa pasta não está na lista de locais permitidos.');
  const error = await shell.openPath(target);
  if (error) throw new Error(error);
  return { success: true, label: folderId };
});

ipcMain.handle('aurora:open-url', async (_event, rawUrl) => {
  if (typeof rawUrl !== 'string') throw new Error('Endereço inválido.');
  let parsed;
  try { parsed = new URL(rawUrl); } catch { throw new Error('Endereço inválido.'); }
  if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('Por segurança, só posso abrir endereços HTTP ou HTTPS.');
  await shell.openExternal(parsed.toString());
  return { success: true };
});

ipcMain.on('aurora:minimize', () => mainWindow?.minimize());
ipcMain.on('aurora:close', () => mainWindow?.close());
