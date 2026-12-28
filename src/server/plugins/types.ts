import type { HarnessToolRegistration } from '../harness/tools.ts';

export interface PluginManifest {
  id: string;
  name: string;
  tagline: string;
  description: string;
  icon: string;
  version: string;
  builtin: true;
  toolNames: string[];
}

export interface PluginPromptContext {
  pythonAvailable: boolean;
  pythonVersion?: string;
}

export interface KnowriaPluginDefinition {
  manifest: PluginManifest;
  tools: HarnessToolRegistration[];
  getPromptHints?: (ctx: PluginPromptContext) => string;
}

export interface PluginRuntimeInfo {
  jsAvailable: boolean;
  pythonAvailable: boolean;
  pythonVersion?: string;
  osSandboxAvailable: boolean;
  osSandboxKind?: 'sandbox-exec' | 'none';
}

export interface PluginSettings {
  disabledPluginIds: string[];
  sandboxTimeoutSeconds: number;
}
