// Earlier versions named these variables PI_REMOTE_*, PIRC_* and CONNING_*. They still apply while the new name is unset; the newest old name wins.
// Entry points import this module first, so module-level reads see the new names.
for (const [key, value] of Object.entries(process.env)) {
  const name = /^(?:PI_REMOTE|PIRC)_(.+)$/.exec(key)?.[1];
  if (name && process.env[`CONNING_${name}`] === undefined) process.env[`CONNING_${name}`] = value;
}
for (const [key, value] of Object.entries(process.env)) {
  const name = /^CONNING_(.+)$/.exec(key)?.[1];
  if (name && process.env[`STARCHOIR_${name}`] === undefined) process.env[`STARCHOIR_${name}`] = value;
}
