// Stands in for the sources of prices and model metadata, on port 9165: a price list in each format that is
// understood, and the catalogue of model metadata. Start the gateway with SYNC_UPSTREAM_BASE=http://127.0.0.1:9165/llm-metadata
const http = require('http')

const VENDORS = [
  { name: 'OpenAI', description: 'OpenAI models', icon: 'OpenAI', status: 1 },
  { name: 'Anthropic', description: '', icon: 'Claude.Color', status: 1 },
  { name: 'Google', description: '', icon: 'Gemini.Color', status: 1 },
  { name: 'DeepSeek', description: 'DeepSeek models', icon: 'DeepSeek.Color', status: 1 },
  { name: 'Mistral', description: 'Mistral models', icon: 'Mistral.Color', status: 1 },
]
const model = (model_name, vendor_name, more = {}) => ({
  model_name, vendor_name, description: '', icon: '', tags: '', endpoints: null, name_rule: 0, status: 1, ...more,
})
const words = { zh: '多模态模型', en: 'A multimodal model', ja: 'マルチモーダルモデル' }
const catalog = lang => [
  model('gpt-4o', 'OpenAI', { description: words[lang], icon: 'OpenAI', tags: 'Vision,Tools', endpoints: { openai: '/v1/chat/completions' } }),
  model('gpt-4o-mini', 'OpenAI', { status: 0, name_rule: 1 }),
  model('claude-sonnet-4', 'Anthropic'),
  model('gemini-2.5-pro', 'Google', { description: words[lang], icon: 'Gemini.Color' }),
  model('ghost-1', 'Ghost'),
  model('deepseek-chat', 'DeepSeek', { description: words[lang], tags: 'Open weights', endpoints: ['openai'] }),
  ...Array.from({ length: 24 }, (_, i) => model(`mistral-test-${String(i + 1).padStart(2, '0')}`, 'Mistral', { description: `${words[lang]} ${i + 1}` })),
]

const ratios = {
  model_ratio: { 'gpt-4o': 1.25, 'gpt-4o-mini': 0.1, 'claude-sonnet-4': 1.5, 'gemini-2.5-pro': 0.625, 'odd-model': 37.5, 'llama3.1': 0.05 },
  completion_ratio: { 'gpt-4o': 4, 'gpt-4o-mini': 4, 'claude-sonnet-4': 5, 'gemini-2.5-pro': 8, 'odd-model': 1 },
  cache_ratio: { 'gpt-4o': 0.5, 'gpt-4o-mini': 0.5, 'claude-sonnet-4': 0.1 },
  create_cache_ratio: { 'claude-sonnet-4': 1.25 },
  model_price: { 'mj_imagine': 0.2 },
}
const pricing = [
  { model_name: 'gpt-4o', quota_type: 0, model_ratio: 1.5, completion_ratio: 4, cache_ratio: 0.5 },
  { model_name: 'claude-sonnet-4', quota_type: 0, model_ratio: 1.6, completion_ratio: 5 },
  { model_name: 'image-one', quota_type: 1, model_price: 0.04 },
  ...Array.from({ length: 12 }, (_, i) => ({ model_name: `mistral-test-${String(i + 1).padStart(2, '0')}`, quota_type: 0, model_ratio: 0.1 * (i + 1), completion_ratio: 3 })),
]
const router = [
  { id: 'openai/gpt-4o', pricing: { prompt: '0.0000025', completion: '0.00001', input_cache_read: '0.00000125' } },
  { id: 'openrouter/auto', pricing: { prompt: '-1', completion: '-1' } },
  { id: 'free/model', pricing: { prompt: '0', completion: '0' } },
]

http.createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname
  const say = (value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)) }
  const at = /^\/llm-metadata\/api\/i18n\/(zh|en|ja)\/newapi\/(models|vendors)\.json$/.exec(path)
  if (at) return say({ success: true, message: '', data: at[2] === 'models' ? catalog(at[1]) : VENDORS })
  if (path === '/api/ratio_config' || path === '/ratios.json') return say({ success: true, message: '', data: ratios })
  if (path === '/api/pricing') return say({ success: true, data: pricing })
  if (path === '/v1/models') return req.headers.authorization ? say({ data: router }) : say({ error: 'no key' }, 401)
  say({ success: false, message: 'not found' }, 404)
}).listen(9165, '127.0.0.1')
