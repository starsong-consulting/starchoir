// Stop inside the same fence twice, including while disconnected. No wall-clock race
// with the consumer: the test releases each stage only after reading its whole prefix.
const { existsSync } = require('node:fs');
const start = '# Native stream\n\n```text\n';
const code = '語🚀\\"\tλ'.repeat(93_000);
const more = '\nsecond code line: 🪐';
const paragraph = 'unbroken🌲'.repeat(3000);
const prose = '\n```\n\n' + paragraph;
const end = '\n\n**finished**';
const full = start + code + more + prose + end;
exports.message = { start, code, more, paragraph, full };
exports.stream = (delta, finish) => {
  // Native packet boundaries need not align with surrogate pairs.
  const first = start + code;
  for (let i = 0; i < first.length; i += 7003) delta(first.slice(i, i + 7003));
  let continued = false, proseSent = false;
  const timer = setInterval(() => {
    if (!continued && existsSync('continue-body')) { continued = true; delta(more); }
    if (continued && !proseSent && existsSync('prose-body')) { proseSent = true; delta(prose); }
    if (proseSent && existsSync('finish-body')) { clearInterval(timer); delta(end); finish(full); }
  }, 20);
};
