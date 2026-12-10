export function requiresUserInput(kind: 'select' | 'confirm' | 'input' | 'editor' | 'custom') {
  // Custom UI includes progress loaders; it does not establish that an answer is needed.
  return kind !== 'custom';
}
