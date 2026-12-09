import React from 'react';

interface CurvedScreenProps {
  roomName?: string;
  screenType?: string;
}

export const CurvedScreen: React.FC<CurvedScreenProps> = ({
  roomName = 'Phòng chiếu trung tâm',
  screenType = '2D Digital',
}) => {
  return (
    <div className="w-full flex flex-col items-center mb-6 select-none">
      <div className="w-full max-w-2xl h-9 sm:h-11 flex items-center justify-center">
        <svg viewBox="0 0 700 40" className="w-full h-full" aria-hidden="true">
          <path
            d="M 28 30 Q 350 6 672 30"
            fill="none"
            stroke="#64748B"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="text-center -mt-1 space-y-0.5">
        <p className="font-semibold text-sm text-white">
          {roomName} • <span className="text-slate-300">{screenType}</span>
        </p>
        <p className="text-[11px] uppercase tracking-[0.22em] text-slate-400 font-medium">
          Màn hình
        </p>
      </div>
    </div>
  );
};
