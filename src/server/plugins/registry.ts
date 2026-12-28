import { registerHarnessTool } from '../harness/tools.ts';
import { detectSandboxEnvironment } from '../sandbox/runner.ts';
import type { KnowriaPluginDefinition } from './types.ts';
import { readPluginSettings, savePluginSettings } from './settings.ts';

const plugins = new Map<string, KnowriaPluginDefinition>();
let bootstrapDone = false;

export function registerPlugin(definition: KnowriaPluginDefinition): void {
  if (!definition.manifest.id || !/^[a-z][a-z0-9-]{1,48}$/u.test(definition.manifest.id)) {
    throw new Error(`插件 ID 格式无效：${definition.manifest.id}`);
  }
  if (plugins.has(definition.manifest.id)) return;
  for (const tool of definition.tools) {
    tool.pluginId = definition.manifest.id;
    registerHarnessTool(tool);
  }
  plugins.set(definition.manifest.id, definition);
}

export function getRegisteredPlugins(): KnowriaPluginDefinition[] {
  return [...plugins.values()];
}

/** 服务端仓储与存储初始化完成后调用一次，注册内置插件。 */
export async function bootstrapBuiltinPlugins(): Promise<void> {
  if (bootstrapDone) return;
  bootstrapDone = true;
  try {
    const [officeMod, sandboxMod, pdfMod, imageMod, visualMod, webMod, guideMod] = await Promise.all([
      import('./office/plugin.ts'),
      import('./sandbox/plugin.ts'),
      import('./pdf/plugin.ts'),
      import('./image-search/plugin.ts'),
      import('./visuals/plugin.ts'),
      import('./web/plugin.ts'),
      import('./guide/plugin.ts'),
    ]);
    for (const officePlugin of officeMod.createOfficePlugins()) registerPlugin(officePlugin);
    registerPlugin(sandboxMod.createSandboxPlugin());
    registerPlugin(pdfMod.createPdfPlugin());
    registerPlugin(imageMod.createImageSearchPlugin());
    registerPlugin(visualMod.createVisualsPlugin());
    registerPlugin(webMod.createWebReaderPlugin());
    registerPlugin(guideMod.createGuidePlugin());
  } catch (error) {
    bootstrapDone = false;
    throw error;
  }
}

export async function listPluginsForClient(): Promise<{
  plugins: Array<KnowriaPluginDefinition['manifest'] & { enabled: boolean; tools: Array<{ name: string; description: string; permission: 'read' | 'write' }> }>;
  settings: Awaited<ReturnType<typeof readPluginSettings>>;
  runtime: Awaited<ReturnType<typeof detectSandboxEnvironment>>;
}> {
  const [settings, runtime] = await Promise.all([readPluginSettings(), detectSandboxEnvironment()]);
  const disabled = new Set(settings.disabledPluginIds);
  return {
    settings,
    runtime,
    plugins: getRegisteredPlugins().map(p => ({
      ...p.manifest,
      enabled: !disabled.has(p.manifest.id),
      tools: p.tools.map(t => ({
        name: t.definition.name,
        description: t.definition.description || '',
        permission: t.permission,
      })),
    })),
  };
}

export async function updatePluginSettingsFromInput(input: { disabledPluginIds?: unknown; sandboxTimeoutSeconds?: unknown }) {
  const clean: Parameters<typeof savePluginSettings>[0] = {};
  if (Array.isArray(input.disabledPluginIds)) {
    const knownIds = new Set(getRegisteredPlugins().map(p => p.manifest.id));
    clean.disabledPluginIds = input.disabledPluginIds.filter((id): id is string => typeof id === 'string' && knownIds.has(id));
  }
  if (typeof input.sandboxTimeoutSeconds === 'number') clean.sandboxTimeoutSeconds = input.sandboxTimeoutSeconds;
  await savePluginSettings(clean);
  return listPluginsForClient();
}
