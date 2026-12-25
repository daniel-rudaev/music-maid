import React from 'react';
import { motion } from 'framer-motion';

// Until the app is finished the count never reads as none left or complete: it is as old as the last read.
export default function ProgressBar({ reviewed, remaining, finished, failed }) {
  const share = Math.min(99, Math.floor(reviewed / (reviewed + remaining || 1) * 100));
  const percentage = finished ? 100 : share;
  const unknown = failed ? 'There may be more songs' : 'Checking for more songs';

  return (
    <div className="space-y-2">
      <div className="flex justify-between items-center text-sm">
        <span className="text-zinc-400">
          {finished || remaining > 0 ? `${remaining} remaining` : unknown}
        </span>
        <span className="text-zinc-400">
          {reviewed} reviewed
        </span>
      </div>

      <div className="h-2 bg-zinc-800 rounded-full overflow-hidden">
        <motion.div
        className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400"
        initial={{ width: 0 }}
        animate={{ width: `${percentage}%` }}
        transition={{ duration: 0.5, ease: 'easeOut' }} />

      </div>

      <div className="text-center">
        <span className="text-2xl font-bold text-white">{percentage}%</span>
        <span className="text-sm text-zinc-500 ml-2">complete</span>
      </div>
    </div>);

}