/// <reference types="vite/client" />

type AuroraMessage = { role: 'user' | 'assistant'; content: string };
type AuroraStatus = { ollamaAvailable: boolean; installedModels: string[]; modelInstalled: boolean };

declare global {
  interface Window {
    aurora: {
      getConfig: () => Promise<AuroraStatus & { model: string }>;
      checkOllama: () => Promise<AuroraStatus>;
      saveSettings: (payload: { model: string }) => Promise<{ model: string }>;
      chat: (payload: { message: string; history: AuroraMessage[]; voice: boolean; think: boolean; allowAction: boolean; imageBase64?: string }, onChunk?: (content: string) => void) => Promise<{ text: string; truncated: boolean; fallback?: boolean }>;
      captureScreen: () => Promise<{ imageBase64: string; width: number; height: number; screenWidth: number; screenHeight: number }>;
      executeAction: (action: { type: 'click'; x: number; y: number; imageWidth: number; imageHeight: number } | { type: 'scroll'; x: number; y: number; delta: number; imageWidth: number; imageHeight: number } | { type: 'type'; text: string } | { type: 'key'; key: string }) => Promise<{ success: boolean; description: string }>; 
      openApp: (appId: string) => Promise<{ success: boolean; label: string }>;
      openFolder: (folderId: string) => Promise<{ success: boolean; label: string }>;
      openUrl: (url: string) => Promise<{ success: boolean }>;
      cancelChat: () => void;
      speak: (payload: { text: string; voice: string; rate: number }) => Promise<{ audioBase64: string }>;
      minimize: () => void;
      close: () => void;
      version: () => Promise<string>;
    };
    SpeechRecognition?: new () => any;
    webkitSpeechRecognition?: new () => any;
  }
}

export {};
