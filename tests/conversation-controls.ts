// Drives the conversation toolbar and composer controls the way a pointer user does.
// Import after the test has installed its JSDOM globals.
const testing = () => import('@testing-library/react');

/** Opens a Select (combobox button) and clicks the option carrying `value`. */
export async function chooseOption(control: HTMLElement, value: string) {
  const { fireEvent } = await testing();
  if (control.getAttribute('aria-expanded') !== 'true') fireEvent.click(control);
  const option = control.ownerDocument.getElementById(control.getAttribute('aria-controls') ?? '')?.querySelector<HTMLElement>(`[role=option][data-value="${value}"]`);
  if (!option) throw new Error(`Select ${control.getAttribute('aria-label')} has no option ${value}`);
  fireEvent.click(option);
}

/** Option values and texts of a closed Select; leaves it closed. */
export async function optionsOf(control: HTMLElement) {
  const { fireEvent } = await testing();
  fireEvent.click(control);
  const options = [...control.ownerDocument.getElementById(control.getAttribute('aria-controls') ?? '')?.querySelectorAll<HTMLElement>('[role=option]') ?? []]
    .map(option => ({ value: option.dataset.value!, text: option.textContent ?? '', disabled: option.getAttribute('aria-disabled') === 'true' }));
  fireEvent.click(control);
  return options;
}

/** Opens the conversation View menu and activates the entry whose name matches. */
export async function chooseView(root: HTMLElement, name: string | RegExp) {
  const { fireEvent, within } = await testing();
  const view = within(root).getByRole('button', { name: 'View' });
  fireEvent.click(view);
  fireEvent.click(within(root).getByRole('menuitemcheckbox', { name }));
  return view;
}

/** Reads the View menu entries without changing anything. */
export async function viewEntries(root: HTMLElement) {
  const { fireEvent, within } = await testing();
  const view = within(root).getByRole('button', { name: 'View' });
  fireEvent.click(view);
  const entries = within(root).getAllByRole('menuitemcheckbox').map(item => ({ name: item.textContent ?? '', checked: item.getAttribute('aria-checked') === 'true' }));
  fireEvent.click(view);
  return entries;
}
