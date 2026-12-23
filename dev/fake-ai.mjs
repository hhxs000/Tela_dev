// A fake OpenAI-compatible chat endpoint for exercising the panel's AI flows without any real model.
// Returns a fixed draft (summary + ops) for scene-level skills and a plain report otherwise.
// Usage: node dev/fake-ai.mjs [port]   (default 17896; prints the port it listens on)
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 17896);
const calls = [];

createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    let prompt = '';
    try {
      const parsed = JSON.parse(body);
      prompt = (parsed.messages ?? []).map((m) => String(m.content ?? '')).join('\n');
    } catch {
      /* not JSON: answer anyway */
    }
    calls.push({ at: Date.now(), path: req.url, auth: req.headers.authorization ?? '', promptChars: prompt.length });
    const scene = prompt.match(/sc_[a-z0-9]{8}/)?.[0] ?? '';
    const episode = prompt.match(/ep_[a-z0-9]{8}/)?.[0] ?? '';
    const wantsReport = /报告|report|体检|预算|排期|质检/.test(prompt.slice(0, 600));
    const content = wantsReport
      ? JSON.stringify({ summary: '假 AI 的体检报告：整体节奏合格。', report: ['钩子在 3 秒内出现', '第 2 场对白偏长，建议删一句', '结尾卡点清楚'] })
      : JSON.stringify({
          summary: '假 AI：加了一个镜头和一句对白',
          ops: [
            ...(scene ? [{ op: 'add_shot', sceneId: scene, shot: { id: 'sh_fake_1', size: '特写', movement: '缓慢推近', duration: 4, visual: '雨顺着灯罩滑落，火光晃了一下。', dialogue: '', sfx: '雨声' } }] : []),
            ...(episode ? [{ op: 'add_scene', episodeId: episode, scene: { id: 'sc_fake_1', title: '码头尽头', setting: '外', locationText: '码头尽头', time: '夜', synopsis: '假 AI 写的一场戏。', blocks: [{ type: 'environment', text: '码头尽头的缆桩上停着一只湿透的海鸥。' }, { type: 'action', text: '小满把信塞进衣兜。' }] } }] : []),
          ],
        });
    // a short delay so the "generating" state is visible in the UI
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'fake',
          object: 'chat.completion',
          created: 0,
          model: 'fake-model',
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      );
    }, 600);
  });
}).listen(port, '127.0.0.1', () => console.log(`fake ai on http://127.0.0.1:${port}`));
