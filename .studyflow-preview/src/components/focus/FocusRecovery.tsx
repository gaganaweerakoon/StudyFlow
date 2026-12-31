import { useState } from 'react';
import { Dialog } from 'radix-ui';
import { Clock3, CalendarClock, Play } from 'lucide-react';
import { createFocusRecovery } from '../../../../src/components/focus/createFocusRecovery';

export const FocusRecovery = createFocusRecovery({useState, Dialog, Clock3, CalendarClock, Play});
