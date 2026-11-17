import { PLAYER_COLORS } from '@neon-arena/shared';
import type { ReactNode } from 'react';
import { TankBadge } from './Bits';

/** Log in and sign up share one frame: the form, and a line-up of tanks waiting for a driver. */
export function AuthFrame({ title, lead, children }: { title: string; lead: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto grid max-w-5xl items-center gap-10 py-4 lg:grid-cols-[1fr_minmax(0,440px)] lg:py-10">
      <div className="max-lg:hidden">
        <p className="stencil text-7xl leading-[0.9] text-ink/90">
          Your tank
          <span className="block text-ion">is fuelled.</span>
        </p>
        <div aria-hidden="true" className="mt-10 flex flex-wrap gap-3">
          {PLAYER_COLORS.map((color, index) => (
            <TankBadge key={color} color={color} size={48} className={index === 0 ? '' : 'opacity-60'} />
          ))}
        </div>
        <p className="mt-6 max-w-[40ch] text-mute">
          An account keeps your score, your colour and your match history, and lets you host rooms for friends.
        </p>
      </div>
      <div>
        <h1 className="text-4xl sm:text-5xl">{title}</h1>
        <p className="mt-2 text-mute">{lead}</p>
        {children}
      </div>
    </div>
  );
}
