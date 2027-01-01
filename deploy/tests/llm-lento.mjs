// A model that takes DEMORA_S seconds to say anything, behind the API of OpenAI; then it asks for a view. Runs inside the
// image, for silencio.test.mjs. GET answers only after it too, without a sign of life in between.
import { createServer } from 'node:http';

const delay = Number(process.env.DEMORA_S) * 1000;
const call = { id: 'c1', type: 'function', function: { name: 'show_view', arguments: JSON.stringify({ spec: { notation: 'archimate', viewpoint: 'application' } }) } };
const answer = {
  id: 'x', object: 'chat.completion', model: 'lento', choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [call] } }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
};
createServer((req, res) => {
  req.resume();
  setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(answer)); }, delay);
}).listen(8000);
