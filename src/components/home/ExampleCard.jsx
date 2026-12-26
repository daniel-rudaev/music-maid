import { Heart, X } from 'lucide-react';

const ROUND = 'flex h-12 w-12 items-center justify-center rounded-full border-2';

// What a card looks like, before the sign-in: plain shapes, to look at only. It names no song, and nothing in it can be pressed.
export default function ExampleCard() {
  return (
    <figure className="space-y-3">
      <div inert="" className="space-y-4 rounded-3xl bg-maid-card p-5">
        <div className="flex h-36 items-center justify-center rounded-2xl bg-maid-page">
          <div className="flex h-24 w-24 items-center justify-center rounded-full bg-maid-green">
            <div className="h-8 w-8 rounded-full bg-maid-page" />
          </div>
        </div>
        <div className="space-y-2">
          <div className="h-4 w-2/3 rounded-full bg-maid-page" />
          <div className="h-3 w-1/3 rounded-full bg-maid-page" />
        </div>
        <div className="flex justify-around text-label font-semibold">
          <div className="flex flex-col items-center gap-1 text-maid-muted"><span className={`${ROUND} border-maid-muted`}><X size={22} /></span>Remove</div>
          <div className="flex flex-col items-center gap-1 text-maid-green"><span className={`${ROUND} border-maid-green`}><Heart size={22} /></span>Keep</div>
        </div>
      </div>
      <figcaption>An example of a card: your liked songs come up one at a time, and you keep each song or remove it.</figcaption>
    </figure>
  );
}
