// Local, synthetic contract fixture. No live tokens or account data belong here.
const http = require('http');
const commands = JSON.stringify({ commands: [{ description: 'List services', command: 'systemctl list-units' }] });
const event = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
const json = (res, status, value) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(value));
};

http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (req.headers.authorization !== 'Bearer test-token') return json(res, 401, { error: { message: 'Invalid test token' } });
  if (req.method === 'GET' && path === '/v1/models') {
    return json(res, 200, { models: [{ slug: 'test-completed', visibility: 'list' }, { slug: 'test-hidden', visibility: 'hidden' }] });
  }
  if (req.method !== 'POST' || !['/v1/responses', '/v1/chat/completions'].includes(path)) {
    return json(res, 501, { error: { message: 'Operation outside this dependency subset' } });
  }
  let body;
  try {
    const text = await new Promise((resolve, reject) => {
      let raw = '';
      req.on('data', chunk => { raw += chunk; });
      req.on('end', () => resolve(raw));
      req.on('error', reject);
    });
    body = JSON.parse(text);
  } catch (error) { return json(res, 400, { error: { message: 'Invalid JSON request: ' + error.message } }); }
  if (req.headers['content-type'] !== 'application/json' || typeof body.model !== 'string') {
    return json(res, 400, { error: { message: 'Expected JSON with a model' } });
  }
  if (path === '/v1/chat/completions') {
    if (!Array.isArray(body.messages) || !body.messages[0]?.content) return json(res, 400, { error: { message: 'Missing messages' } });
    return json(res, 200, { choices: [{ finish_reason: 'stop', message: { content: commands } }] });
  }
  if (!Array.isArray(body.input)) return json(res, 400, { detail: 'Input must be a list' });
  if (body.stream !== true || body.store !== false || body.input[0]?.role !== 'user' || typeof body.input[0]?.content !== 'string') {
    return json(res, 400, { error: { message: 'ChatGPT requires stream=true, store=false, and input' } });
  }
  if (req.headers.accept !== 'text/event-stream') return json(res, 400, { error: { message: 'Expected event-stream Accept header' } });
  if (body.model === 'test-invalid-model') {
    res.setHeader('x-request-id', 'synthetic-model-request');
    return json(res, 400, { detail: 'Selected model is unavailable for this account' });
  }
  if (body.model === 'test-unsupported-capability') {
    res.setHeader('x-request-id', 'synthetic-capability-request');
    return json(res, 400, { error: { message: 'Selected capability is unsupported', code: 'subscription_sharing_unsupported_capability', param: 'model' } });
  }
  if (body.model === 'test-json-completed') return json(res, 200, { object: 'response', status: 'completed', error: null, output: [{ type: 'message', content: [{ type: 'output_text', text: commands }] }] });
  if (body.model === 'test-json-error') {
    res.setHeader('x-request-id', 'synthetic-format-request');
    return json(res, 200, { detail: 'Synthetic admission rejection' });
  }
  if (body.model === 'test-json-incomplete') return json(res, 200, { object: 'response', status: 'incomplete', output: [{ type: 'message', content: [{ type: 'output_text', text: commands }] }] });
  if (body.model === 'test-html') { res.writeHead(200, { 'Content-Type': 'text/html', 'x-request-id': 'synthetic-html-request' }); return res.end('<html>Unexpected page</html>'); }
  if (body.model === 'test-rate-limited') return json(res, 429, { error: { message: 'Plan usage limit reached' } });
  res.writeHead(200, { 'Content-Type': body.model === 'test-mislabelled' ? 'text/plain' : 'text/event-stream' });
  res.write(event('response.output_text.delta', { delta: commands }));
  if (body.model === 'test-delta-only') return res.end(event('response.completed', { response: { status: 'completed', output: [] } }));
  if (body.model === 'test-empty-final-text') return res.end(event('response.completed', { response: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '' }] }] } }));
  if (body.model === 'test-text-done') {
    res.write(event('response.output_text.done', { output_index: 0, content_index: 0, text: commands }));
    return res.end(event('response.completed', { response: { status: 'completed', output: [] } }));
  }
  if (body.model === 'test-truncated') return res.end();
  if (body.model === 'test-failed') {
    return res.end(event('response.failed', { response: { status: 'failed', error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'Plan usage limit reached after output' } } }));
  }
  if (body.model === 'test-incomplete') {
    return res.end(event('response.incomplete', { response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } }));
  }
  res.end(event('response.completed', { response: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: commands }] }] } }));
}).listen(Number(process.env.PORT || 4500), '127.0.0.1', function () {
  if (process.env.ROMIX_AI_VERIFY === '1' && process.send) process.send({ port: this.address().port });
});
