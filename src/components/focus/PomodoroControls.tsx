import React from 'react';
import './pomodoro.css';

export function MinuteField({minutes, save, ...props}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  minutes: number; save: (minutes: number) => void;
}) {
  return <input key={minutes} type="number" step={1} inputMode="numeric" defaultValue={minutes} {...props}
    onFocus={event => event.currentTarget.select()}
    onKeyDown={event => {
      if (event.key === 'Escape') event.currentTarget.value = String(minutes);
      if (event.key === 'Enter') {
        event.preventDefault();
        event.currentTarget.blur();
      }
    }}
    onBlur={event => {
      const input = event.currentTarget;
      const next = input.validity.valid && Number.isInteger(input.valueAsNumber) ? input.valueAsNumber : minutes;
      input.value = String(next);
      if (next !== minutes) save(next);
    }}/>;
}

function Duration({label, minutes, min, max, save}: {
  label: string; minutes: number; min: number; max: number; save: (minutes: number) => void;
}) {
  return <label>{label}
    <MinuteField aria-label={label + ' minutes'} min={min} max={max} minutes={minutes} save={save}/>
    <span>min</span>
  </label>;
}

export function PomodoroControls({study, rest, longBreak, round, enabled, automatic, change, setAutomatic}: {
  study: number; rest: number; longBreak: number; round: number;
  enabled: boolean; automatic: boolean;
  change: (study: number, rest: number) => void; setAutomatic: (value: boolean) => void;
}) {
  return <div className="pomodoro-controls">
    <div className="pomodoro-durations">
      <Duration label="Study" min={5} max={180} minutes={study} save={n => change(n, rest)}/>
      <Duration label="Break" min={1} max={60} minutes={rest} save={n => change(study, n)}/>
    </div>
    <div className="pomodoro-cycle">
      <span>Round {round} of 4</span>
      {enabled && <span>{longBreak} min break after round 4</span>}
      <label title="Save completed study rounds without a rating and start the break automatically">
        <input type="checkbox" checked={enabled && automatic}
          onChange={event => setAutomatic(event.currentTarget.checked)}/>
        Auto-start breaks
      </label>
      {!enabled && <span>Breaks off in Timer settings</span>}
    </div>
  </div>;
}
