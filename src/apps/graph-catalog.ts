import type { Graph } from './graph.schemas.js';
import { findCatalogProvider, isCatalogModel } from '../credentials/provider-catalog.js';
import type { GraphCheckResult } from './graph-validator.js';

/** 保存草稿时，检查 LLM 节点里已经填写的供应商和模型是否来自目录 */
export function checkGraphCatalog(graph: Graph): GraphCheckResult {
  for (const node of graph.nodes) {
    if (node.type !== 'llm') continue; // 只有 LLM 节点才需要对照目录

    const { provider, model } = node.data;

    if (provider && !findCatalogProvider(provider)) {
      return { ok: false, message: 'LLM 节点使用了不支持的供应商' };
    }

    if (model) {
      if (!provider) {
        return { ok: false, message: 'LLM 节点选择模型前要先选择供应商' };
      }
      if (!isCatalogModel(provider, model)) {
        return { ok: false, message: 'LLM 节点使用了不支持的模型' };
      }
    }
  }

  return { ok: true };
}
