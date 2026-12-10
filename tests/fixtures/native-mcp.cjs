// Synthetic CLI client using the supplied stdio descriptor.
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
module.exports = async descriptor => {
  if (descriptor.name !== 'starchoir') throw Error('Unexpected MCP server');
  const child = spawn(descriptor.command, descriptor.args, { env: Array.isArray(descriptor.env) ? Object.fromEntries(descriptor.env.map(e => [e.name, e.value])) : descriptor.env, stdio: ['pipe','pipe','ignore'] });
  process.once('exit', () => child.kill());
  let seq = 0; const pending = new Map();
  createInterface({input: child.stdout}).on('line', line => { const m = JSON.parse(line); pending.get(m.id)(m.result); pending.delete(m.id); });
  const call = (method, params) => new Promise(resolve => { const id = ++seq; pending.set(id, resolve); child.stdin.write(JSON.stringify({ jsonrpc:'2.0', id, method, params })+'\n'); });
  const init = await call('initialize', { protocolVersion:'2025-06-18', capabilities:{}, clientInfo:{name:'fixture',version:'1'} });
  if (!init.capabilities.tools) throw Error();
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const { tools } = await call('tools/list', {});
  const invoke = async ({name, args}) => {
    if (!tools.some(t => t.name === name)) throw Error('Unregistered tool');
    const result = await call('tools/call', {name, arguments:args}); return result.content[0].text;
  };
  return Object.assign(invoke, { names: tools.map(t => t.name) });
};
