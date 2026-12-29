export const providerCatalog = [
  {
    id: 'deepseek', // 供应商 id，保存 Key 时路径里用的就是它
    name: 'DeepSeek',
    description: '适合作为第一家接入的供应商',
    models: [
      { id: 'deepseek-flash', name: 'DeepSeek Flash' }, // 第一期默认可先选这个
      { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' }, // 同一家的另一个模型
    ],
  },
] as const;

// 保存 Key 时，只允许目录里出现过的供应商 id
export const allowedProviders = providerCatalog.map((item) => item.id) as ['deepseek'];

// 按供应商 id 找目录项。找不到就说明这家还没接入
export function findCatalogProvider(providerId: string) {
  return providerCatalog.find((item) => item.id === providerId);
}

// 确认这个模型属于这家供应商
export function isCatalogModel(providerId: string, modelId: string) {
  const provider = findCatalogProvider(providerId);
  return Boolean(provider?.models.some((model) => model.id === modelId));
}
