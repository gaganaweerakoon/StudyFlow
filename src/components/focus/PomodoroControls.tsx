import React from 'react';
import './pomodoro.css';

const presets = [[25, 5], [50, 10], [90, 15]] as const;

function Duration({label, minutes, min, max, save}: {
  label: string; minutes: number; min: number; max: number; save: (minutes: number) => void;
}) {
  return <label>{label}
    <input key={minutes} type="number" min={min} max={max} step={1} inputMode="numeric"
      aria-label={label + ' minutes'} defaultValue={minutes}
      onFocus={event => event.currentTarget.select()}
      onKeyDown={event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
      onBlur={event => {
        const input = event.currentTarget;
        const next = Number.isFinite(input.valueAsNumber)
          ? Math.max(min, Math.min(max, Math.round(input.valueAsNumber))) : minutes;
        input.value = String(next);
        if (next !== minutes) save(next);
      }}/>
    <span>min</span>
  </label>;
}

export function PomodoroControls({study, rest, longBreak, round, enabled, automatic, change, setAutomatic}: {
  study: number; rest: number; longBreak: number; round: number;
  enabled: boolean; automatic: boolean;
  change: (study: number, rest: number) => void; setAutomatic: (value: boolean) => void;
}) {
  return <div className="pomodoro-controls">
    <div role="group" aria-label="Pomodoro presets">
      {presets.map(([work, pause]) => <button type="button" key={work}
        aria-label={`${work} minutes study, ${pause} minutes break`}
        aria-pressed={study === work && rest === pause}
        onClick={() => change(work, pause)}>{work} / {pause}</button>)}
    </div>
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
