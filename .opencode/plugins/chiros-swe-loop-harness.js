// Ponte OpenCode → quality/hooks do harness, na forma dupla oficial (opencode.ai/docs/build/plugins/migrate-v1):
//   V2             lê o default export: Plugin.define({ id, setup }) registra execute.before/after em ctx.tool.hook;
//   V1 (≥ 1.18.29) chama server(ctx) e usa os hooks devolvidos.
// Instalada em .opencode/plugins/ pelo harness-init (--hosts opencode). O loader do V2 também lê .opencode/plugin/
// e exige default export com id + setup, então não existe mais arquivo V1 lá (daria LoadError em todo V2). A lógica
// fica em quality/lib/opencode-bridge.mjs: todo .js desta pasta é tratado como plugin — módulo auxiliar aqui
// seria plugin inválido.
import { Plugin } from '@opencode/plugin';
import { hooksV1, registrarV2 } from '../../quality/lib/opencode-bridge.mjs';

export default {
  ...Plugin.define({ id: 'chiros-swe-loop-harness', setup: registrarV2 }),
  server: hooksV1,
};
