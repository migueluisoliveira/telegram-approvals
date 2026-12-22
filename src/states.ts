export type State = 'waiting' | 'changing' | 'scheduled' | 'publishing' | 'published' | 'rejected';

/** Every step, where it's allowed from, and where it leads. What isn't in here isn't allowed (ADR 002). */
export const STEPS = {
  approve: { waiting: 'scheduled' },
  reject: { waiting: 'rejected' },
  undo: { scheduled: 'waiting', rejected: 'waiting' },
  change: { waiting: 'changing' },
  changed: { changing: 'waiting' },
  failed: { changing: 'waiting' },
  publish: { scheduled: 'publishing' },
  out: { publishing: 'published' },
  notOut: { publishing: 'waiting' },
} satisfies Record<string, Partial<Record<State, State>>>;

export type Step = keyof typeof STEPS;
export const next = (step: Step, from: State): State | undefined => (STEPS[step] as Partial<Record<State, State>>)[from];

/** What a card offers in each state. "edit" only asks for the change. The change itself is the reply. */
export const BUTTONS: Record<State, Partial<Record<Button, string>>> = {
  waiting: { approve: 'Approve', edit: 'Edit', reject: 'Reject' },
  changing: {},
  scheduled: { undo: 'Undo' },
  publishing: { out: "It's out", notOut: "It isn't out" },
  published: {},
  rejected: { undo: 'Undo' },
};
export type Button = 'edit' | 'approve' | 'reject' | 'undo' | 'out' | 'notOut';
export const isButton = (x: string): x is Button => Object.values(BUTTONS).some(b => Object.hasOwn(b, x));

/** For "#3 ...". */
export const IS: Record<State, string> = {
  waiting: 'is waiting for a decision',
  changing: 'is being changed right now',
  scheduled: 'is already approved',
  publishing: 'is being published',
  published: 'is already published',
  rejected: 'is already rejected',
};
