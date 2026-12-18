import React, { useState } from 'react';
import { formatTimerSeconds } from '../../utils/studyLogic';
import './floatingReadout.css';

interface ReadoutProps {
  status: string;
  value: string;
  elapsedSeconds: number;
  secondsLeft: number;
  totalSeconds: number;
  rest: boolean;
  stopwatch: boolean;
  dotColor?: string;
  native?: boolean;
}

// This choice belongs to the display only. Switching it never sends a timer command.
export function FloatingReadout({status, value, elapsedSeconds, secondsLeft, totalSeconds,
  rest, stopwatch, dotColor, native}: ReadoutProps) {
  const [elapsed, setElapsed] = useState(false);
  // During a break the clock keeps the earned Focus time frozen.
  const phaseSeconds = rest ? totalSeconds - secondsLeft : elapsedSeconds;
  const digits = elapsed ? formatTimerSeconds(phaseSeconds) : value;
  const countdown = value.startsWith('+') ? 'overtime' : 'time remaining';
  const action = elapsed ? 'Show ' + countdown : 'Show elapsed time';
  const mode = elapsed || stopwatch ? 'Elapsed time' : countdown;
  return (
    <div className="floating-readout">
      <div className="readout-state" role="status" data-tauri-drag-region={native || undefined}>
        <i aria-hidden="true" style={{backgroundColor:dotColor}}/>
        <span>{status}</span>
        {elapsed && <span>· Elapsed</span>}
      </div>
      <div role="timer" aria-label={mode + ', ' + digits} className="readout-time">
        {stopwatch ? digits : (
          <button type="button" aria-label={action} title={action} onClick={() => setElapsed(show => !show)}>
            {digits}
          </button>
        )}
      </div>
    </div>
  );
}
