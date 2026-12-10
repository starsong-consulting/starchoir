import React from 'react';
import type { DeliveryModeValue as Mode } from './delivery-mode.ts';
import { harnessLabel, supportsNativeSteer, type NativeHarness } from '../../../packages/protocol/src/native-harness.ts';
import { Select } from './CommandControls.tsx';
const labels = { prompt: 'Prompt', steer: 'Steer', follow_up: 'Follow-up' };
const icons = { prompt: 'delivery-prompt', steer: 'delivery-steer', follow_up: 'delivery-follow-up' } as const;
export function DeliveryMode({ value, disabled, promptOnly, native, onChange }: { value: Mode; disabled: boolean; promptOnly?: boolean; native?: NativeHarness; onChange: (value: Mode) => void }) {
  const steer = !promptOnly && (!native || supportsNativeSteer(native));
  const description = promptOnly ? 'This harness accepts prompts only when idle.' : native
    ? `Prompt and Follow-up queue a new turn when busy. ${steer ? `Steer adds input to the active ${harnessLabel(native)} turn.` : `${harnessLabel(native)} does not support in-flight steering.`}`
    : `Current mode: ${labels[value]}. Prompt starts a turn; Steer redirects active work; Follow-up waits for the turn to finish.`;
  const options = [
    { value: 'prompt', label: 'Prompt', short: '', hint: 'new turn' },
    ...(steer || value === 'steer' ? [{ value: 'steer', label: 'Steer', short: '', hint: 'redirect active turn', disabled: !steer }] : []),
    ...(!promptOnly || value === 'follow_up' ? [{ value: 'follow_up', label: 'Follow-up', short: '', hint: native ? 'next turn' : 'after this turn', disabled: promptOnly }] : []),
  ];
  return <span className="setting-select" data-mode={value}>
    <Select variant="ghost" icon={icons[value]} id="delivery-mode" aria-label="Delivery mode" aria-description={description} title={description} value={value} options={options}
      disabled={disabled || (promptOnly && value === 'prompt')} onChange={event => onChange(event.target.value as Mode)} />
  </span>;
}
